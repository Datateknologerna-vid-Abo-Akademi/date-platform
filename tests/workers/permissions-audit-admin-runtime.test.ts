import { defaultAssociationConfig } from "@associations/index";
import { beforeAll, describe, expect, it } from "vitest";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { searchAdminMembers } from "@/features/members/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { AuthActor, PermissionKey } from "@/platform/permissions";
import {
  adminAuditLog,
  permissions,
  staffGroupPermissions,
  staffGroups,
} from "@/platform/permissions/schema";
import {
  listAdminAuditLogPage,
  listPermissionCataloguePage,
  searchGroupCandidateMembers,
} from "@/platform/permissions/service";
import { testEnv } from "./setup";

const now = Date.now();

function makeActor(overrides: {
  id?: string;
  isActive?: boolean;
  isSuperuser?: boolean;
  permissions?: PermissionKey[];
}): AuthActor {
  return {
    id: overrides.id ?? "perm_actor_test",
    isActive: overrides.isActive ?? true,
    isSuperuser: overrides.isSuperuser ?? false,
    staffGroups: [],
    permissions: new Set<PermissionKey>(overrides.permissions ?? []),
    permissionProfile: "ordinary",
    hasActiveSubscription: true,
    archiveAccessEligible: true,
    twoFactorVerified: true,
  };
}

describe("Permission catalogue and audit log admin data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(user).values([
      {
        id: "perm_admin",
        name: "Admin Actor",
        email: "admin@example.invalid",
        username: "admin",
        createdAt: new Date(now - 5000),
        updatedAt: new Date(now - 5000),
      },
      {
        id: "perm_other",
        name: "Other Actor",
        email: "other@example.invalid",
        username: "other",
        createdAt: new Date(now - 5000),
        updatedAt: new Date(now - 5000),
      },
    ]);
    await db.insert(permissions).values([
      {
        key: "events.event.view",
        area: "events",
        resource: "event",
        action: "view",
        label: "View events",
        description: "View events in the admin workbench.",
        kind: "action",
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        key: "members.member.manage_lifetime",
        area: "members",
        resource: "member",
        action: "manage_lifetime",
        label: "Manage lifetime members only",
        description: "Narrows member management to lifetime members.",
        kind: "scope",
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    ]);
    await db.insert(staffGroups).values([
      {
        id: "perm_group_board",
        name: "Board",
        description: "Board members",
        isSystem: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "perm_group_web",
        name: "Web",
        description: "Web team",
        isSystem: false,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    ]);
    await db.insert(staffGroupPermissions).values([
      { groupId: "perm_group_board", permissionKey: "events.event.view" },
      { groupId: "perm_group_board", permissionKey: "members.member.manage_lifetime" },
      { groupId: "perm_group_web", permissionKey: "events.event.view" },
    ]);
    await db.insert(adminAuditLog).values([
      {
        id: "audit_a1",
        actorUserId: "perm_admin",
        action: "group.create",
        targetType: "staff_group",
        targetId: "grp_1",
        summary: "Created group Board",
        createdAt: new Date(now - 1000),
      },
      {
        id: "audit_a2",
        actorUserId: "perm_admin",
        action: "group.permission.add",
        targetType: "staff_group",
        targetId: "grp_1",
        summary: "Granted events.event.view",
        createdAt: new Date(now - 2000),
      },
      {
        id: "audit_a3",
        actorUserId: "perm_other",
        action: "member.password.reset",
        targetType: "member",
        targetId: "u_1",
        summary: "Reset password for Alice",
        createdAt: new Date(now - 3000),
      },
      {
        id: "audit_a4",
        actorUserId: null,
        action: "group.delete",
        targetType: "staff_group",
        targetId: "grp_2",
        summary: "Deleted group Temporary",
        createdAt: new Date(now - 4000),
      },
    ]);
  });

  it("pages, searches, and filters the permission catalogue", async () => {
    const page = await listPermissionCataloguePage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBeGreaterThan(100);
    expect(page.totalPages).toBeGreaterThan(1);
    expect(page.items).toHaveLength(2);
    expect(page.areas).toEqual(expect.arrayContaining(["events", "news"]));

    const lifetimeScope = await listPermissionCataloguePage(testEnv, {
      query: "LIFETIME",
    });
    expect(lifetimeScope.items.map((entry) => entry.key)).toEqual([
      "members.member.manage_lifetime",
    ]);
    expect(lifetimeScope.items[0]?.groups.map((group) => group.name)).toEqual(["Board"]);

    const eventsView = await listPermissionCataloguePage(testEnv, {
      query: "view events",
      area: "events",
      kind: "action",
    });
    expect(eventsView.items.map((entry) => entry.key)).toEqual(["events.event.view"]);
    expect(eventsView.items[0]?.groups.map((group) => group.name)).toEqual(["Board", "Web"]);

    const scopeOnly = await listPermissionCataloguePage(testEnv, { kind: "scope" });
    expect(scopeOnly.items.map((entry) => entry.key)).toEqual(["members.member.manage_lifetime"]);

    const clamped = await listPermissionCataloguePage(testEnv, { page: 999, pageSize: 2 });
    expect(clamped.page).toBe(page.totalPages);
  });

  it("pages, searches, and filters the admin audit log", async () => {
    const page = await listAdminAuditLogPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((entry) => entry.id)).toEqual(["audit_a1", "audit_a2"]);
    expect(page.items[0]?.actorName).toBe("Admin Actor");

    const secondPage = await listAdminAuditLogPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((entry) => entry.id)).toEqual(["audit_a3", "audit_a4"]);

    const bySummary = await listAdminAuditLogPage(testEnv, { query: "reset password" });
    expect(bySummary.items.map((entry) => entry.id)).toEqual(["audit_a3"]);

    const byActionSearch = await listAdminAuditLogPage(testEnv, { query: "group.delete" });
    expect(byActionSearch.items.map((entry) => entry.id)).toEqual(["audit_a4"]);

    const byActor = await listAdminAuditLogPage(testEnv, { query: "other actor" });
    expect(byActor.items.map((entry) => entry.id)).toEqual(["audit_a3"]);

    const byAction = await listAdminAuditLogPage(testEnv, { action: "group.create" });
    expect(byAction.items.map((entry) => entry.id)).toEqual(["audit_a1"]);

    const byTarget = await listAdminAuditLogPage(testEnv, { targetType: "member" });
    expect(byTarget.items.map((entry) => entry.id)).toEqual(["audit_a3"]);

    const clamped = await listAdminAuditLogPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    expect(page.actions).toEqual([
      "group.create",
      "group.delete",
      "group.permission.add",
      "member.password.reset",
    ]);
    expect(page.targetTypes).toEqual(["member", "staff_group"]);
  });

  it("applies association-configured restrictedMembershipTypeName across D1 queries and catalogue copy", async () => {
    const db = createDb(testEnv.DB);
    await db.insert(membershipTypes).values([
      {
        id: "perm_mt_evig_sf",
        name: "Evig SF:are",
        permissionProfile: "ordinary",
        createdAt: new Date(now),
      },
      {
        id: "perm_mt_evig_hf",
        name: "Evig HF:are",
        permissionProfile: "ordinary",
        createdAt: new Date(now),
      },
    ]);
    await db.insert(memberProfiles).values([
      {
        userId: "perm_admin",
        firstName: "SF",
        lastName: "Lifetime",
        membershipTypeId: "perm_mt_evig_sf",
        updatedAt: new Date(now),
      },
      {
        userId: "perm_other",
        firstName: "HF",
        lastName: "Lifetime",
        membershipTypeId: "perm_mt_evig_hf",
        updatedAt: new Date(now),
      },
    ]);

    const customEnv = {
      ...testEnv,
      ASSOCIATION_ID: "hf" as const,
      ASSOCIATION_CONFIG: JSON.stringify({
        ...defaultAssociationConfig,
        id: "hf",
        restrictedMembershipTypeName: "Evig HF:are",
      }),
    };

    const catalogue = await listPermissionCataloguePage(customEnv, { kind: "scope" });
    expect(catalogue.items[0]?.description).toContain("Evig HF:are");

    const members = await searchAdminMembers(customEnv, { lifetimeOnly: true });
    expect(members.items.map((row) => row.id)).toEqual(["perm_other"]);

    const candidates = await searchGroupCandidateMembers(customEnv, "perm_group_board", "", 10, {
      lifetimeOnly: true,
    });
    expect(candidates.map((row) => row.id)).toEqual(["perm_other"]);
  });

  it("scopes admin audit log entries and facets by actor permissions and lifetime member scope", async () => {
    const db = createDb(testEnv.DB);
    await db.insert(membershipTypes).values([
      {
        id: "scope_mt_ordinary",
        name: "Ordinarie medlem",
        permissionProfile: "ordinary",
        createdAt: new Date(now),
      },
    ]);
    await db.insert(user).values([
      {
        id: "scope_member_sf_lifetime",
        name: "SF Lifetime Member",
        email: "sf-lifetime@example.invalid",
        username: "sflife",
        createdAt: new Date(now - 5000),
        updatedAt: new Date(now - 5000),
      },
      {
        id: "scope_member_hf_lifetime",
        name: "HF Lifetime Member",
        email: "hf-lifetime@example.invalid",
        username: "hflife",
        createdAt: new Date(now - 5000),
        updatedAt: new Date(now - 5000),
      },
      {
        id: "scope_member_ordinary",
        name: "Ordinary SecretName",
        email: "ordinary-secret@example.invalid",
        username: "ordsecret",
        createdAt: new Date(now - 5000),
        updatedAt: new Date(now - 5000),
      },
      {
        id: "scope_member_no_profile",
        name: "Orphan Member",
        email: "orphan@example.invalid",
        username: "orphan",
        createdAt: new Date(now - 5000),
        updatedAt: new Date(now - 5000),
      },
    ]);
    await db.insert(memberProfiles).values([
      {
        userId: "scope_member_sf_lifetime",
        firstName: "SF",
        lastName: "Lifetime",
        membershipTypeId: "perm_mt_evig_sf",
        updatedAt: new Date(now),
      },
      {
        userId: "scope_member_hf_lifetime",
        firstName: "HF",
        lastName: "Lifetime",
        membershipTypeId: "perm_mt_evig_hf",
        updatedAt: new Date(now),
      },
      {
        userId: "scope_member_ordinary",
        firstName: "Ordinary",
        lastName: "SecretName",
        membershipTypeId: "scope_mt_ordinary",
        updatedAt: new Date(now),
      },
    ]);
    await db.insert(adminAuditLog).values([
      {
        id: "scope_audit_member_sf",
        actorUserId: "perm_admin",
        action: "member.group.add",
        targetType: "member",
        targetId: "scope_member_sf_lifetime",
        summary: "Added SF Lifetime Member to Inauta",
        createdAt: new Date(now + 1000),
      },
      {
        id: "scope_audit_member_hf",
        actorUserId: "perm_admin",
        action: "member.group.remove",
        targetType: "member",
        targetId: "scope_member_hf_lifetime",
        summary: "Removed HF Lifetime Member from group",
        createdAt: new Date(now + 2000),
      },
      {
        id: "scope_audit_member_ord",
        actorUserId: "perm_other",
        action: "member.2fa.disable",
        targetType: "member",
        targetId: "scope_member_ordinary",
        summary: "Disabled 2FA for Ordinary SecretName",
        createdAt: new Date(now + 3000),
      },
      {
        id: "scope_audit_member_orphan",
        actorUserId: "perm_other",
        action: "member.gdpr.export",
        targetType: "member",
        targetId: "scope_member_no_profile",
        summary: "Exported GDPR data for Orphan Member",
        createdAt: new Date(now + 4000),
      },
      {
        id: "scope_audit_gdpr_email",
        actorUserId: "perm_admin",
        action: "member.gdpr.export_by_email",
        targetType: "gdpr_email",
        targetId: "email-lookup",
        summary: "Generated GDPR data export by email lookup",
        createdAt: new Date(now + 5000),
      },
      {
        id: "scope_audit_group_bulk",
        actorUserId: "perm_admin",
        action: "member.groups.bulk_add",
        targetType: "group",
        targetId: "perm_group_board",
        summary: 'Added 3 member(s) to group "Board"',
        createdAt: new Date(now + 6000),
      },
      {
        id: "scope_audit_event",
        actorUserId: "perm_admin",
        action: "event.delete",
        targetType: "event",
        targetId: "evt_1",
        summary: "Deleted event Gala",
        createdAt: new Date(now + 7000),
      },
      {
        id: "scope_audit_event_attendee",
        actorUserId: "perm_admin",
        action: "event.attendee.add",
        targetType: "event_attendee",
        targetId: "att_1",
        summary: "Added attendee #1 to event gala",
        createdAt: new Date(now + 8000),
      },
      {
        id: "scope_audit_expense_claim",
        actorUserId: "perm_admin",
        action: "expenses.claim.approved",
        targetType: "expense_claim",
        targetId: "claim_1",
        summary: "Approved claim for Secret Expense",
        createdAt: new Date(now + 9000),
      },
      {
        id: "scope_audit_expense_sig",
        actorUserId: "perm_admin",
        action: "expenses.signature.created",
        targetType: "expense_signature",
        targetId: "sig_1",
        summary: "Treasurer signature created: Alice",
        createdAt: new Date(now + 10000),
      },
      {
        id: "scope_audit_unknown",
        actorUserId: "perm_admin",
        action: "future.secret.action",
        targetType: "future_secret_type",
        targetId: "sec_1",
        summary: "Confidential unknown target",
        createdAt: new Date(now + 11000),
      },
    ]);

    // 1. Superuser sees all entries across all target types and member types
    const superuser = makeActor({
      isSuperuser: true,
      permissions: ["members.member.manage_lifetime"],
    });
    const superuserPage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, superuser);
    expect(superuserPage.totalCount).toBe(15);
    expect(superuserPage.targetTypes).toEqual([
      "event",
      "event_attendee",
      "expense_claim",
      "expense_signature",
      "future_secret_type",
      "gdpr_email",
      "group",
      "member",
      "staff_group",
    ]);

    // 2. Non-superuser with system.audit.view + members.member.view (unrestricted member scope)
    const memberViewer = makeActor({
      permissions: ["system.audit.view", "members.member.view"],
    });
    const memberViewerPage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, memberViewer);
    expect(memberViewerPage.totalCount).toBe(7);
    expect(memberViewerPage.items.map((row) => row.id)).toEqual([
      "scope_audit_group_bulk",
      "scope_audit_gdpr_email",
      "scope_audit_member_orphan",
      "scope_audit_member_ord",
      "scope_audit_member_hf",
      "scope_audit_member_sf",
      "audit_a3",
    ]);
    expect(memberViewerPage.targetTypes).toEqual(["gdpr_email", "group", "member"]);
    expect(memberViewerPage.actions).toEqual([
      "member.2fa.disable",
      "member.gdpr.export",
      "member.gdpr.export_by_email",
      "member.group.add",
      "member.group.remove",
      "member.groups.bulk_add",
      "member.password.reset",
    ]);
    const hiddenExpenseProbe = await listAdminAuditLogPage(
      testEnv,
      { targetType: "expense_claim", query: "Secret Expense" },
      memberViewer,
    );
    expect(hiddenExpenseProbe.totalCount).toBe(0);
    expect(hiddenExpenseProbe.items).toEqual([]);

    // 3. Lifetime-scoped actor (SF Inauta) on default Evig SF:are env
    const inauta = makeActor({
      permissions: ["system.audit.view", "members.member.view", "members.member.manage_lifetime"],
    });
    const inautaPage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, inauta);
    expect(inautaPage.totalCount).toBe(1);
    expect(inautaPage.items.map((row) => row.id)).toEqual(["scope_audit_member_sf"]);
    expect(inautaPage.actions).toEqual(["member.group.add"]);
    expect(inautaPage.targetTypes).toEqual(["member"]);

    // Adversarial probes cannot leak hidden members or hidden target types
    const queryHiddenSummary = await listAdminAuditLogPage(
      testEnv,
      { query: "SecretName" },
      inauta,
    );
    expect(queryHiddenSummary.totalCount).toBe(0);
    expect(queryHiddenSummary.items).toEqual([]);

    const queryHiddenTargetId = await listAdminAuditLogPage(
      testEnv,
      { query: "scope_member_ordinary" },
      inauta,
    );
    expect(queryHiddenTargetId.totalCount).toBe(0);
    expect(queryHiddenTargetId.items).toEqual([]);

    const filterMemberOnly = await listAdminAuditLogPage(testEnv, { targetType: "member" }, inauta);
    expect(filterMemberOnly.totalCount).toBe(1);
    expect(filterMemberOnly.items.map((row) => row.id)).toEqual(["scope_audit_member_sf"]);

    const filterHiddenGdpr = await listAdminAuditLogPage(
      testEnv,
      { targetType: "gdpr_email" },
      inauta,
    );
    expect(filterHiddenGdpr.totalCount).toBe(0);
    expect(filterHiddenGdpr.items).toEqual([]);

    const filterHiddenGroup = await listAdminAuditLogPage(testEnv, { targetType: "group" }, inauta);
    expect(filterHiddenGroup.totalCount).toBe(0);
    expect(filterHiddenGroup.items).toEqual([]);

    // 4. Custom association restrictedMembershipTypeName ("Evig HF:are")
    const hfCustomEnv = {
      ...testEnv,
      ASSOCIATION_ID: "hf" as const,
      ASSOCIATION_CONFIG: JSON.stringify({
        ...defaultAssociationConfig,
        id: "hf",
        restrictedMembershipTypeName: "Evig HF:are",
      }),
    };
    const hfInautaPage = await listAdminAuditLogPage(hfCustomEnv, { pageSize: 50 }, inauta);
    expect(hfInautaPage.totalCount).toBe(1);
    expect(hfInautaPage.items.map((row) => row.id)).toEqual(["scope_audit_member_hf"]);
    expect(hfInautaPage.actions).toEqual(["member.group.remove"]);
    expect(hfInautaPage.targetTypes).toEqual(["member"]);

    // 5. Lifetime-scoped actor combined with staff_group view verifies OR + AND predicate grouping
    const inautaWithGroups = makeActor({
      permissions: [
        "system.audit.view",
        "system.group.view",
        "members.member.view",
        "members.member.manage_lifetime",
      ],
    });
    const combinedPage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, inautaWithGroups);
    expect(combinedPage.totalCount).toBe(4);
    expect(combinedPage.items.map((row) => row.id)).toEqual([
      "scope_audit_member_sf",
      "audit_a1",
      "audit_a2",
      "audit_a4",
    ]);
    expect(combinedPage.targetTypes).toEqual(["member", "staff_group"]);

    const combinedHiddenProbe = await listAdminAuditLogPage(
      testEnv,
      { targetType: "member", query: "SecretName" },
      inautaWithGroups,
    );
    expect(combinedHiddenProbe.totalCount).toBe(0);
    expect(combinedHiddenProbe.items).toEqual([]);

    const combinedMemberFilter = await listAdminAuditLogPage(
      testEnv,
      { targetType: "member" },
      inautaWithGroups,
    );
    expect(combinedMemberFilter.totalCount).toBe(1);
    expect(combinedMemberFilter.items.map((row) => row.id)).toEqual(["scope_audit_member_sf"]);

    // 6. Event and expense domain permissions map cleanly to their target types
    const eventViewer = makeActor({
      permissions: ["system.audit.view", "events.event.view"],
    });
    const eventViewerPage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, eventViewer);
    expect(eventViewerPage.items.map((row) => row.id)).toEqual(["scope_audit_event"]);
    expect(eventViewerPage.targetTypes).toEqual(["event"]);

    const registrationViewer = makeActor({
      permissions: ["system.audit.view", "events.registration.view"],
    });
    const regViewerPage = await listAdminAuditLogPage(
      testEnv,
      { pageSize: 50 },
      registrationViewer,
    );
    expect(regViewerPage.items.map((row) => row.id)).toEqual(["scope_audit_event_attendee"]);
    expect(regViewerPage.targetTypes).toEqual(["event_attendee"]);

    const expenseClaimViewer = makeActor({
      permissions: ["system.audit.view", "expenses.claim.view"],
    });
    const claimViewerPage = await listAdminAuditLogPage(
      testEnv,
      { pageSize: 50 },
      expenseClaimViewer,
    );
    expect(claimViewerPage.items.map((row) => row.id)).toEqual(["scope_audit_expense_claim"]);
    expect(claimViewerPage.targetTypes).toEqual(["expense_claim"]);

    const expenseSigViewer = makeActor({
      permissions: ["system.audit.view", "expenses.signature.view"],
    });
    const sigViewerPage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, expenseSigViewer);
    expect(sigViewerPage.items.map((row) => row.id)).toEqual(["scope_audit_expense_sig"]);
    expect(sigViewerPage.targetTypes).toEqual(["expense_signature"]);

    // 7. Non-superuser with ONLY system.audit.view sees empty results cleanly
    const auditOnlyActor = makeActor({
      permissions: ["system.audit.view"],
    });
    const auditOnlyPage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, auditOnlyActor);
    expect(auditOnlyPage).toEqual({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 50,
      totalPages: 1,
      actions: [],
      targetTypes: [],
    });

    // Inactive superuser also sees empty results cleanly
    const inactiveSuperuser = makeActor({ isActive: false, isSuperuser: true });
    const inactivePage = await listAdminAuditLogPage(testEnv, { pageSize: 50 }, inactiveSuperuser);
    expect(inactivePage.totalCount).toBe(0);
    expect(inactivePage.items).toEqual([]);
    expect(inactivePage.actions).toEqual([]);
    expect(inactivePage.targetTypes).toEqual([]);
  });
});
