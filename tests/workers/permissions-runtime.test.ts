import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { getAdminOverviewSummary } from "@/features/admin-overview/service";
import {
  createAttendanceEventAdmin,
  deleteAttendanceEventAdmin,
  listAttendanceEventsAdmin,
  updateAttendanceEventAdmin,
} from "@/features/attendance/service";
import {
  deleteEventBillingConfigAdmin,
  listBillingAdmin,
  upsertEventBillingConfigAdmin,
} from "@/features/billing/service";
import { roomBookings } from "@/features/booking/schema";
import {
  adminSetBookingStatus,
  createBookableRoom,
  listRoomBookingsAdmin,
  rotateRoomBookingCodeAdmin,
} from "@/features/booking/service";
import { events } from "@/features/events/schema";
import {
  addFunctionaryAssignmentAdmin,
  createFunctionaryRoleAdmin,
  deleteFunctionaryAssignmentAdmin,
  deleteFunctionaryRoleAdmin,
  listFunctionariesAdmin,
  listMemberFunctionaryHistory,
  updateFunctionaryRoleAdmin,
} from "@/features/functionaries/service";
import {
  createMembershipTypeAdmin,
  createSubscriptionAdmin,
  createSubscriptionPaymentAdmin,
  deleteMembershipTypeAdmin,
  deleteSubscriptionAdmin,
  deleteSubscriptionPaymentAdmin,
  listMembershipTypesAdmin,
  listSubscriptionPaymentsAdmin,
  listSubscriptionsAdmin,
  updateMembershipTypeAdmin,
} from "@/features/members/products-service";
import { memberProfiles } from "@/features/members/schema";
import {
  buildMemberSignupAdminNotificationEmail,
  bulkDisableMembersTwoFactorAdmin,
  bulkSetMemberStaffGroup,
  bulkSetMembersActive,
  disableMemberTwoFactorAdmin,
  eraseMemberGdprAdmin,
  exportMemberGdprAdmin,
  getMemberTwoFactorSummaryAdmin,
} from "@/features/members/service";
import {
  addPublicationAdmin,
  createPublicationCollectionAdmin,
  deletePublicationAdmin,
  deletePublicationCollectionAdmin,
  getPublicationCollectionDetail,
  verifyPublicationCollectionPassword,
} from "@/features/publications/service";
import {
  authBackupCodes,
  passkey,
  passkeyCredentials,
  twoFactor,
  user,
} from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor, PermissionKey } from "@/platform/permissions";
import { permissions, staffGroupPermissions } from "@/platform/permissions/schema";
import { buildPermissionSyncSql, syncAssociationPermissions } from "@/platform/permissions/seed";
import {
  addMemberToGroup,
  assertNotLastSuperuser,
  createStaffGroup,
  deleteStaffGroup,
  getMemberEffectivePermissions,
  grantDirectPermission,
  listAdminAuditLog,
  listStaffGroups,
  loadEffectivePermissions,
  PermissionGuardError,
  removeMemberFromGroup,
  revokeDirectPermission,
  syncPermissionCatalogue,
  updateStaffGroup,
} from "@/platform/permissions/service";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function insertUser(params: {
  id: string;
  email: string;
  name: string;
  isActive?: boolean;
  isSuperuser?: boolean;
}) {
  const db = createDb(testEnv.DB);
  const now = new Date();
  await db.insert(user).values({
    id: params.id,
    email: params.email,
    name: params.name,
    emailVerified: true,
    isActive: params.isActive ?? true,
    isSuperuser: params.isSuperuser ?? false,
    createdAt: now,
    updatedAt: now,
  });
}

describe("Database-backed permissions and groups runtime (D1)", () => {
  const superuserActor: AuthActor = {
    id: "perm-super-1",
    isActive: true,
    isSuperuser: true,
    staffGroups: [],
    hasActiveSubscription: true,
    archiveAccessEligible: true,
    twoFactorVerified: true,
  };

  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    await syncPermissionCatalogue(testEnv);
    await insertUser({
      id: "perm-super-1",
      email: "super1@date.test",
      name: "Super One",
      isSuperuser: true,
    });
    await insertUser({
      id: "perm-member-1",
      email: "member1@date.test",
      name: "Member One",
    });
    await insertUser({
      id: "perm-manager-1",
      email: "manager1@date.test",
      name: "Group Manager",
    });
  });

  it("creates groups, unions multiple groups + direct grants, revokes immediately, and writes atomic audit rows", async () => {
    const eventsGroup = await createStaffGroup(testEnv, superuserActor, {
      name: "Event Team",
      description: "Manages events",
      permissionKeys: ["events.event.view", "events.event.change"],
    });
    const newsGroup = await createStaffGroup(testEnv, superuserActor, {
      name: "News Team",
      description: "Manages news",
      permissionKeys: ["events.event.view", "news.post.view", "news.post.publish"],
    });

    await addMemberToGroup(testEnv, superuserActor, "perm-member-1", eventsGroup.id);
    await addMemberToGroup(testEnv, superuserActor, "perm-member-1", newsGroup.id);
    await grantDirectPermission(testEnv, superuserActor, "perm-member-1", "harassment.report.view");

    // Effective set is the union of both groups and the direct grant
    const initialSet = await loadEffectivePermissions(testEnv.DB, "perm-member-1");
    expect([...initialSet].sort()).toEqual([
      "events.event.change",
      "events.event.view",
      "harassment.report.view",
      "news.post.publish",
      "news.post.view",
    ]);

    // Source breakdown distinguishes group grants from Direct grants
    const breakdown = await getMemberEffectivePermissions(testEnv, "perm-member-1");
    expect(breakdown.directPermissionKeys).toEqual(["harassment.report.view"]);
    const directRow = breakdown.effective.find((entry) => entry.key === "harassment.report.view");
    expect(directRow?.sources).toEqual(["Direct"]);
    const sharedRow = breakdown.effective.find((entry) => entry.key === "events.event.view");
    expect(sharedRow?.sources).toEqual(["Event Team", "News Team"]);

    // Revoking events.event.change takes effect immediately on the next query
    await updateStaffGroup(testEnv, superuserActor, eventsGroup.id, {
      permissionKeys: ["events.event.view"],
    });
    const afterRevoke = await loadEffectivePermissions(testEnv.DB, "perm-member-1");
    expect(afterRevoke.has("events.event.change")).toBe(false);
    expect(afterRevoke.has("events.event.view")).toBe(true);

    // Revoking direct grant removes it immediately
    await revokeDirectPermission(
      testEnv,
      superuserActor,
      "perm-member-1",
      "harassment.report.view",
    );
    const afterDirectRevoke = await loadEffectivePermissions(testEnv.DB, "perm-member-1");
    expect(afterDirectRevoke.has("harassment.report.view")).toBe(false);

    // Deleting a non-system group cascades its rows and can move members to another group
    await deleteStaffGroup(testEnv, superuserActor, newsGroup.id, {
      moveMembersToGroupId: eventsGroup.id,
    });
    const afterDelete = await loadEffectivePermissions(testEnv.DB, "perm-member-1");
    expect(afterDelete.has("news.post.publish")).toBe(false);
    expect(afterDelete.has("events.event.view")).toBe(true);

    const audit = await listAdminAuditLog(testEnv, { limit: 50 });
    const actions = audit.entries.map((entry) => entry.action);
    expect(actions).toContain("group.create");
    expect(actions).toContain("member.group.add");
    expect(actions).toContain("member.permission.grant");
    expect(actions).toContain("group.permission.remove");
    expect(actions).toContain("member.permission.revoke");
    expect(actions).toContain("group.delete");
  });

  it("enforces system group protection, non-escalation, last-group-manager, and last-superuser guards", async () => {
    const systemGroup = await createStaffGroup(testEnv, superuserActor, {
      name: "System Managers",
      isSystem: true,
      permissionKeys: ["system.group.view", "system.group.manage", "events.event.view"],
    });
    await addMemberToGroup(testEnv, superuserActor, "perm-manager-1", systemGroup.id);

    // System groups cannot be deleted
    await expect(deleteStaffGroup(testEnv, superuserActor, systemGroup.id)).rejects.toMatchObject({
      code: "system_group",
    });

    const managerPerms = await loadEffectivePermissions(testEnv.DB, "perm-manager-1");
    const managerActor: AuthActor = {
      id: "perm-manager-1",
      isActive: true,
      isSuperuser: false,
      staffGroups: [],
      permissions: managerPerms as ReadonlySet<PermissionKey>,
      hasActiveSubscription: true,
      archiveAccessEligible: false,
      twoFactorVerified: true,
    };

    // Group manager cannot grant system.group.manage
    await expect(
      createStaffGroup(testEnv, managerActor, {
        name: "Escalation Group",
        permissionKeys: ["system.group.manage"],
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Group manager cannot grant a permission they do not hold
    await expect(
      createStaffGroup(testEnv, managerActor, {
        name: "Unheld Perm Group",
        permissionKeys: ["members.member.change"],
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Group manager cannot remove their own last system.group.manage via group edit or membership removal
    await expect(
      updateStaffGroup(testEnv, managerActor, systemGroup.id, {
        permissionKeys: ["system.group.view"],
      }),
    ).rejects.toMatchObject({ code: "last_group_manager" });

    await expect(
      removeMemberFromGroup(testEnv, managerActor, "perm-manager-1", systemGroup.id),
    ).rejects.toMatchObject({ code: "last_group_manager" });

    // Last active superuser cannot be demoted
    await expect(assertNotLastSuperuser(testEnv, "perm-super-1")).rejects.toBeInstanceOf(
      PermissionGuardError,
    );

    await insertUser({
      id: "perm-super-2",
      email: "super2@date.test",
      name: "Super Two",
      isSuperuser: true,
    });
    await expect(assertNotLastSuperuser(testEnv, "perm-super-1")).resolves.toBeUndefined();

    const groups = await listStaffGroups(testEnv);
    expect(groups.some((group) => group.name === "System Managers" && group.isSystem)).toBe(true);
  });

  it("seeds association groups once without overwriting edits and supports resetGroups and safe prune", async () => {
    // 1. Seed SF association groups
    const firstSync = await syncAssociationPermissions(testEnv, "sf");
    expect(firstSync.alreadySeeded).toBe(false);
    expect(firstSync.groupsCreated).toEqual(
      expect.arrayContaining(["styrelse", "skattis", "sekre", "Inauta", "webbansvarig", "admin"]),
    );

    // Edit a seeded group, then run sync again: edits must be preserved
    const allGroups = await listStaffGroups(testEnv);
    const inautaGroup = allGroups.find((g) => g.name === "Inauta");
    expect(inautaGroup).toBeDefined();
    if (!inautaGroup) throw new Error("Expected Inauta group");

    await updateStaffGroup(testEnv, superuserActor, inautaGroup.id, {
      description: "Custom edited Inauta description",
    });

    const secondSync = await syncAssociationPermissions(testEnv, "sf");
    expect(secondSync.alreadySeeded).toBe(true);
    expect(secondSync.groupsCreated).toEqual([]);
    expect(secondSync.groupsReset).toEqual([]);

    const afterSecondGroups = await listStaffGroups(testEnv);
    expect(afterSecondGroups.find((g) => g.id === inautaGroup.id)?.description).toBe(
      "Custom edited Inauta description",
    );

    // resetGroups explicitly restores seeded permissions and descriptions
    const resetSync = await syncAssociationPermissions(testEnv, "sf", { resetGroups: true });
    expect(resetSync.groupsReset).toContain("Inauta");

    // Stale permission key protection: referenced stale key is reported, unreferenced is pruned only with prune:true
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db.batch([
      db.insert(permissions).values({
        key: "legacy.referenced.perm",
        area: "legacy",
        resource: "referenced",
        action: "perm",
        label: "Legacy referenced",
        description: "",
        kind: "action",
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(permissions).values({
        key: "legacy.unreferenced.perm",
        area: "legacy",
        resource: "unreferenced",
        action: "perm",
        label: "Legacy unreferenced",
        description: "",
        kind: "action",
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(staffGroupPermissions).values({
        groupId: inautaGroup.id,
        permissionKey: "legacy.referenced.perm",
      }),
    ]);

    const pruneSync = await syncAssociationPermissions(testEnv, "sf", { prune: true });
    expect(pruneSync.staleKeysReferenced).toEqual([
      { permissionKey: "legacy.referenced.perm", groupNames: ["Inauta"] },
    ]);
    expect(pruneSync.staleKeysPruned).toEqual(["legacy.unreferenced.perm"]);

    // SQL generator builds deterministic seed SQL for CLI usage
    const sqlPlan = buildPermissionSyncSql("date");
    expect(sqlPlan.groupNames).toEqual(["admin", "styrelse", "fotograf", "rösträknare"]);
    expect(sqlPlan.statements.some((s) => s.includes("permission_seed_state"))).toBe(true);
  });

  it("loads admin overview counts in a single bounded aggregate batch and respects section visibility", async () => {
    const full = await getAdminOverviewSummary(testEnv, {
      events: true,
      news: true,
      pages: true,
      gallery: true,
      archive: true,
      exambank: true,
      polls: true,
      booking: true,
      ctf: true,
      alumni: true,
      members: true,
      expenses: true,
    });
    expect(full.counts.membersTotal).toBeGreaterThanOrEqual(4);
    expect(full.counts.membersActive).toBeGreaterThanOrEqual(4);
    expect(full.featuredEvents.length).toBeLessThanOrEqual(4);

    // When members is hidden, members counts stay 0 and no full member rows are loaded
    const hiddenMembers = await getAdminOverviewSummary(testEnv, {
      events: false,
      news: false,
      pages: false,
      gallery: false,
      archive: false,
      exambank: false,
      polls: false,
      booking: false,
      ctf: false,
      alumni: false,
      members: false,
      expenses: false,
    });
    expect(hiddenMembers.counts.membersTotal).toBe(0);
    expect(hiddenMembers.counts.membersActive).toBe(0);
    expect(hiddenMembers.featuredEvents).toEqual([]);
  });

  it("imports a real-shape Django dump into D1 and resolves distinct effective permission sets per user", async () => {
    const dump: DjangoDumpObject[] = [
      { model: "contenttypes.contenttype", pk: 1, fields: { app_label: "events", model: "event" } },
      { model: "contenttypes.contenttype", pk: 2, fields: { app_label: "news", model: "post" } },
      {
        model: "contenttypes.contenttype",
        pk: 3,
        fields: { app_label: "social", model: "harassment" },
      },
      { model: "auth.permission", pk: 11, fields: { content_type: 1, codename: "change_event" } },
      { model: "auth.permission", pk: 12, fields: { content_type: 2, codename: "change_post" } },
      {
        model: "auth.permission",
        pk: 13,
        fields: { content_type: 3, codename: "view_harassment" },
      },
      { model: "auth.group", pk: 901, fields: { name: "styrelse_legacy", permissions: [11] } },
      { model: "auth.group", pk: 902, fields: { name: "fotograf_legacy", permissions: [12] } },
      {
        model: "members.membershiptype",
        pk: 901,
        fields: { name: "Senior Legacy", permission_profile: 4 },
      },
      {
        model: "members.subscription",
        pk: 901,
        fields: { name: "Yearly Plan", price: "12.50", does_expire: true },
      },
      {
        model: "members.member",
        pk: 901,
        fields: {
          username: "imp_user_a",
          email: "imp-a@date.test",
          first_name: "Imp",
          last_name: "Alpha",
          is_active: true,
          is_superuser: false,
          groups: [901],
          user_permissions: [13],
          membership_type: 901,
        },
      },
      {
        model: "members.member",
        pk: 902,
        fields: {
          username: "imp_user_b",
          email: "imp-b@date.test",
          first_name: "Imp",
          last_name: "Beta",
          is_active: true,
          is_superuser: false,
          groups: [902],
          user_permissions: [],
          membership_type: 901,
        },
      },
      {
        model: "members.subscriptionpayment",
        pk: 901,
        fields: {
          member: 901,
          subscription: 901,
          date_paid: "2026-09-01T10:00:00Z",
          date_expires: "2027-09-01T10:00:00Z",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(dump, "date", 1_760_000_000_000);
    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));

    const permsA = await loadEffectivePermissions(testEnv.DB, "legacy_user_901");
    const permsB = await loadEffectivePermissions(testEnv.DB, "legacy_user_902");

    expect([...permsA].sort()).toEqual(["events.event.change", "harassment.report.view"]);
    expect([...permsB].sort()).toEqual(["news.post.change"]);

    const mtRow = await testEnv.DB.prepare(
      "SELECT permission_profile FROM membership_types WHERE id = ?",
    )
      .bind("legacy_mt_901")
      .first<{ permission_profile: string }>();
    expect(mtRow?.permission_profile).toBe("senior");

    const subRow = await testEnv.DB.prepare(
      "SELECT name, price_cents FROM subscriptions WHERE id = ?",
    )
      .bind("legacy_sub_901")
      .first<{ name: string; price_cents: number }>();
    expect(subRow).toEqual({ name: "Yearly Plan", price_cents: 1250 });
  });

  it("manages membership types (with in-use delete protection), subscriptions, and payments", async () => {
    const mt = await createMembershipTypeAdmin(testEnv, {
      name: "Test Senior Type",
      permissionProfile: "senior",
    });
    expect(mt.ok).toBe(true);
    if (!mt.ok) return;

    await updateMembershipTypeAdmin(testEnv, mt.id, {
      name: "Test Senior Renamed",
      permissionProfile: "non_voting",
    });

    const db = createDb(testEnv.DB);
    await db
      .insert(memberProfiles)
      .values({ userId: "perm-member-1", membershipTypeId: mt.id, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: memberProfiles.userId,
        set: { membershipTypeId: mt.id, updatedAt: new Date() },
      });

    const blockedDelete = await deleteMembershipTypeAdmin(testEnv, mt.id);
    expect(blockedDelete).toEqual({ ok: false, code: "in_use", memberCount: 1 });

    const sub = await createSubscriptionAdmin(testEnv, {
      name: "Admin Test Fee",
      priceCents: 2000,
      doesExpire: true,
      renewalScale: "year",
      renewalPeriod: 1,
    });
    const pay = await createSubscriptionPaymentAdmin(testEnv, {
      userId: "perm-member-1",
      subscriptionId: sub.id,
      datePaid: new Date("2026-09-01T12:00:00Z"),
      dateExpires: new Date("2027-09-01T12:00:00Z"),
      amountPaidCents: null,
    });

    const blockedSubDelete = await deleteSubscriptionAdmin(testEnv, sub.id);
    expect(blockedSubDelete).toEqual({ ok: false, code: "in_use", paymentCount: 1 });

    const typesList = await listMembershipTypesAdmin(testEnv);
    expect(typesList.some((row) => row.id === mt.id && row.memberCount === 1)).toBe(true);
    const subsList = await listSubscriptionsAdmin(testEnv);
    expect(subsList.some((row) => row.id === sub.id && row.paymentCount === 1)).toBe(true);
    const paymentsList = await listSubscriptionPaymentsAdmin(testEnv);
    expect(paymentsList.some((row) => row.id === pay.id)).toBe(true);

    await deleteSubscriptionPaymentAdmin(testEnv, pay.id);
    expect(await deleteSubscriptionAdmin(testEnv, sub.id)).toEqual({ ok: true });
  });

  it("audits admin 2FA disable, GDPR export, and GDPR erasure without logging personal data", async () => {
    await insertUser({
      id: "gdpr-target-1",
      email: "gdpr.target@date.test",
      name: "GDPR Target",
    });
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db.batch([
      db
        .update(user)
        .set({ twoFactorEnabled: true, updatedAt: now })
        .where(eq(user.id, "gdpr-target-1")),
      db.insert(twoFactor).values({
        id: "tf-1",
        userId: "gdpr-target-1",
        secret: "SUPER_SECRET_TOTP_VALUE",
        backupCodes: "[]",
        verified: true,
      }),
      db.insert(authBackupCodes).values({
        id: "bc-1",
        userId: "gdpr-target-1",
        codeHash: "hash-value",
        createdAt: now,
      }),
      db.insert(passkey).values({
        id: "pk-plugin-1",
        userId: "gdpr-target-1",
        name: "YubiKey 5",
        publicKey: "pub-key-1",
        credentialID: "cred-plugin-1",
        counter: 0,
        createdAt: now,
      }),
      db.insert(passkeyCredentials).values({
        id: "pk-legacy-1",
        userId: "gdpr-target-1",
        credentialId: "cred-legacy-1",
        publicKeySpki: "spki-1",
        name: "Legacy Security Key",
        createdAt: now,
      }),
    ]);

    const summaryBefore = await getMemberTwoFactorSummaryAdmin(testEnv, "gdpr-target-1");
    expect(summaryBefore.totpDevices.length).toBe(1);
    expect(summaryBefore.activeBackupCodeCount).toBe(1);
    expect(summaryBefore.passkeys.length).toBe(1);
    expect(summaryBefore.legacyPasskeyCount).toBe(1);

    await disableMemberTwoFactorAdmin(testEnv, "perm-super-1", "gdpr-target-1");
    const summaryAfter = await getMemberTwoFactorSummaryAdmin(testEnv, "gdpr-target-1");
    expect(summaryAfter.totpDevices.length).toBe(0);
    expect(summaryAfter.activeBackupCodeCount).toBe(0);
    expect(summaryAfter.passkeys.length).toBe(0);
    expect(summaryAfter.legacyPasskeyCount).toBe(0);
    const targetAfter = await db
      .select({ twoFactorEnabled: user.twoFactorEnabled })
      .from(user)
      .where(eq(user.id, "gdpr-target-1"))
      .limit(1);
    expect(targetAfter[0]?.twoFactorEnabled).toBe(false);

    const exported = await exportMemberGdprAdmin(testEnv, "perm-super-1", "gdpr-target-1");
    expect(exported?.email).toBe("gdpr.target@date.test");

    const erased = await eraseMemberGdprAdmin(testEnv, "perm-super-1", "gdpr-target-1");
    expect(erased.ok).toBe(true);

    const audit = await listAdminAuditLog(testEnv, { targetType: "member", limit: 50 });
    const targetActions = audit.entries
      .filter((e) => e.targetId === "gdpr-target-1")
      .map((e) => e.action);
    expect(targetActions).toContain("member.2fa.disable");
    expect(targetActions).toContain("member.gdpr.export");
    expect(targetActions).toContain("member.gdpr.erase");

    // Ensure secrets/PII are never written into audit rows
    const serializedAudit = JSON.stringify(
      audit.entries.filter((e) => e.targetId === "gdpr-target-1"),
    );
    expect(serializedAudit).not.toContain("SUPER_SECRET_TOTP_VALUE");
    expect(serializedAudit).not.toContain("gdpr.target@date.test");
  });

  it("manages password-protected publication collections, unlock verification, and issues", async () => {
    const col = await createPublicationCollectionAdmin(testEnv, {
      slug: "secret-magazine",
      titleSv: "Hemlig Tidning",
      accessMode: "password",
      password: "correct-horse-battery",
    });
    expect(col.ok).toBe(true);
    if (!col.ok) throw new Error("publication collection create failed");

    const item = await addPublicationAdmin(testEnv, {
      collectionId: col.id,
      slug: "secret-issue-1",
      titleSv: "Nummer 1",
      storageKey: "publications/secret-1.pdf",
    });
    expect(item.ok).toBe(true);
    if (!item.ok) throw new Error("publication issue create failed");

    // Without password grant, public viewer gets password_required
    const locked = await getPublicationCollectionDetail(testEnv, "secret-magazine", null, null);
    expect(locked.status).toBe("password_required");

    // Wrong password rejected; right password returns passwordHash grant
    const wrong = await verifyPublicationCollectionPassword(
      testEnv,
      "secret-magazine",
      "wrong-pw",
      "127.0.0.1",
    );
    expect(wrong).toEqual({ ok: false, code: "invalid_password" });

    const right = await verifyPublicationCollectionPassword(
      testEnv,
      "secret-magazine",
      "correct-horse-battery",
      "127.0.0.1",
    );
    expect(right.ok).toBe(true);
    if (!right.ok) return;

    const unlocked = await getPublicationCollectionDetail(
      testEnv,
      "secret-magazine",
      null,
      right.passwordHash,
    );
    expect(unlocked.status).toBe("ok");
    expect(unlocked.items).toHaveLength(1);

    await deletePublicationAdmin(testEnv, item.id);
    await deletePublicationCollectionAdmin(testEnv, col.id);
  });

  it("manages attendance events and admin room bookings/code rotation", async () => {
    const att = await createAttendanceEventAdmin(testEnv, {
      slug: "spring-meeting-2026",
      title: "Vårmöte 2026",
      startAt: new Date("2026-04-10T16:00:00Z"),
      allowNonMembers: false,
    });
    await updateAttendanceEventAdmin(testEnv, att.id, { allowNonMembers: true });
    const attList = await listAttendanceEventsAdmin(testEnv);
    expect(attList.some((e) => e.id === att.id && e.allowNonMembers)).toBe(true);
    await deleteAttendanceEventAdmin(testEnv, att.id);

    const room = await createBookableRoom(testEnv, {
      slug: "admin-booking-room",
      nameSv: "Styrelserummet",
    });
    const rotated = await rotateRoomBookingCodeAdmin(testEnv, room.id);
    expect(rotated).toEqual(
      expect.objectContaining({
        ok: true,
        codeGeneration: 2,
        newCode: expect.stringMatching(/^\d{6}$/),
      }),
    );

    const db = createDb(testEnv.DB);
    const bookingId = crypto.randomUUID();
    await db.insert(roomBookings).values({
      id: bookingId,
      roomId: room.id,
      title: "Board sync",
      bookerName: "Ada",
      bookerEmail: "ada@date.test",
      purpose: "Sync",
      startsAt: new Date("2026-05-01T14:00:00Z"),
      endsAt: new Date("2026-05-01T15:00:00Z"),
      status: "confirmed",
      createdAt: new Date(),
    });
    await adminSetBookingStatus(testEnv, bookingId, "cancelled");
    const bookings = await listRoomBookingsAdmin(testEnv);
    expect(bookings.find((b) => b.id === bookingId)?.status).toBe("cancelled");

    // Booking B takes the cancelled slot; restoring A MUST be refused with overlap_conflict.
    const competingBookingId = crypto.randomUUID();
    await db.insert(roomBookings).values({
      id: competingBookingId,
      roomId: room.id,
      title: "Competing booking",
      bookerName: "Grace",
      bookerEmail: "grace@date.test",
      purpose: "Workshop",
      startsAt: new Date("2026-05-01T14:30:00Z"),
      endsAt: new Date("2026-05-01T15:30:00Z"),
      status: "confirmed",
      createdAt: new Date(),
    });
    const blockedRestore = await adminSetBookingStatus(testEnv, bookingId, "confirmed");
    expect(blockedRestore).toEqual({ ok: false, code: "overlap_conflict" });

    // Once B is cancelled, A can be restored cleanly.
    await adminSetBookingStatus(testEnv, competingBookingId, "cancelled");
    const restored = await adminSetBookingStatus(testEnv, bookingId, "confirmed");
    expect(restored).toEqual({ ok: true });
  });

  it("manages functionary roles, assignments, member history, and event billing config", async () => {
    const role = await createFunctionaryRoleAdmin(testEnv, {
      titleSv: "Ordförande",
      titleEn: "Chair",
      isBoard: true,
      isTutor: false,
      sortOrder: 1,
    });
    await updateFunctionaryRoleAdmin(testEnv, role.id, { titleFi: "Puheenjohtaja" });

    const assign = await addFunctionaryAssignmentAdmin(testEnv, {
      roleId: role.id,
      userId: "perm-member-1",
      displayName: "Member One",
      year: 2026,
    });
    if (!assign.ok) throw new Error("Expected the functionary assignment to be created.");

    const adminData = await listFunctionariesAdmin(testEnv);
    expect(adminData.roles.some((r) => r.id === role.id && r.titleFi === "Puheenjohtaja")).toBe(
      true,
    );
    expect(adminData.assignments.some((a) => a.id === assign.id)).toBe(true);

    // Role-only reader receives neither assignments nor the member directory
    const roleOnlyData = await listFunctionariesAdmin(testEnv, {
      includeRoles: true,
      includeAssignments: false,
      includeMembers: false,
    });
    expect(roleOnlyData.roles.some((r) => r.id === role.id)).toBe(true);
    expect(roleOnlyData.assignments).toEqual([]);
    expect(roleOnlyData.members).toEqual([]);

    // Assignment reader without members.member.view receives assignments without member emails or member directory
    const assignmentOnlyData = await listFunctionariesAdmin(testEnv, {
      includeRoles: false,
      includeAssignments: true,
      includeMembers: false,
    });
    expect(assignmentOnlyData.roles).toEqual([]);
    expect(assignmentOnlyData.members).toEqual([]);
    expect(assignmentOnlyData.assignments.find((a) => a.id === assign.id)?.memberEmail).toBeNull();

    const history = await listMemberFunctionaryHistory(testEnv, "perm-member-1");
    expect(history.some((h) => h.id === assign.id && h.year === 2026)).toBe(true);

    await deleteFunctionaryAssignmentAdmin(testEnv, assign.id);
    await deleteFunctionaryRoleAdmin(testEnv, role.id);

    const db = createDb(testEnv.DB);
    const eventId = crypto.randomUUID();
    const now = new Date();
    await db.insert(events).values({
      id: eventId,
      slug: "billing-admin-test-event",
      titleSv: "Sits 2026",
      eventDateStart: new Date("2026-10-01T18:00:00Z"),
      eventDateEnd: new Date("2026-10-01T23:00:00Z"),
      signUpEnabled: true,
      signUpOpenOthers: new Date("2026-09-01T12:00:00Z"),
      signUpOpenMembers: new Date("2026-09-01T12:00:00Z"),
      signUpDeadline: new Date("2026-09-25T12:00:00Z"),
      signUpCancellingDeadline: new Date("2026-09-25T12:00:00Z"),
      signUpMaxParticipants: 80,
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    await upsertEventBillingConfigAdmin(testEnv, {
      eventId,
      integrationType: "invoice",
      dueDate: new Date("2026-10-15T23:59:59Z"),
      basePriceCents: 2500,
      currency: "EUR",
    });

    const billing = await listBillingAdmin(testEnv);
    expect(billing.configs.some((c) => c.eventId === eventId && c.basePriceCents === 2500)).toBe(
      true,
    );

    // Scoped billing reads keep configs and invoices strictly isolated
    const configOnly = await listBillingAdmin(testEnv, {
      includeConfigs: true,
      includeInvoices: false,
    });
    expect(configOnly.configs.some((c) => c.eventId === eventId)).toBe(true);
    expect(configOnly.invoices).toEqual([]);

    const invoiceOnly = await listBillingAdmin(testEnv, {
      includeConfigs: false,
      includeInvoices: true,
    });
    expect(invoiceOnly.configs).toEqual([]);

    const deleted = await deleteEventBillingConfigAdmin(testEnv, eventId);
    expect(deleted).toEqual({ ok: true });
  });

  it("enforces atomic bulk last-superuser protection, superuser 2FA target guard, and DB-backed bulk group updates", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const activeSupers = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.isSuperuser, true));
    const suIds = activeSupers.map((row) => row.id);
    expect(suIds.length).toBeGreaterThanOrEqual(1);

    // Selecting all active superusers in one bulk deactivation MUST fail without deactivating any of them.
    await expect(bulkSetMembersActive(testEnv, suIds, false)).rejects.toThrow(PermissionGuardError);
    const afterAttempt = await db
      .select({ id: user.id, isActive: user.isActive })
      .from(user)
      .where(eq(user.isSuperuser, true));
    expect(afterAttempt.filter((row) => row.isActive).length).toBeGreaterThanOrEqual(1);

    // Non-superuser staff member cannot disable 2FA for a superuser (single or bulk).
    await expect(
      disableMemberTwoFactorAdmin(testEnv, "perm-member-1", "perm-super-1"),
    ).rejects.toThrow(PermissionGuardError);

    // Seed > 50 members (60) with TOTP + passkeys + backup codes to exercise chunking <= 50.
    const bulk2faIds: string[] = [];
    for (let i = 0; i < 60; i++) {
      bulk2faIds.push(`bulk-2fa-member-${i}`);
    }
    for (let i = 0; i < bulk2faIds.length; i += 10) {
      const chunk = bulk2faIds.slice(i, i + 10);
      await db.insert(user).values(
        chunk.map((uid) => ({
          id: uid,
          name: `Bulk 2FA ${uid}`,
          email: `${uid}@example.test`,
          emailVerified: true,
          isActive: true,
          isSuperuser: false,
          twoFactorEnabled: true,
          createdAt: now,
          updatedAt: now,
        })),
      );
      await db.batch([
        db.insert(twoFactor).values(
          chunk.map((uid) => ({
            id: `tf-${uid}`,
            userId: uid,
            secret: "SECRET",
            backupCodes: "[]",
            verified: true,
          })),
        ),
        db.insert(authBackupCodes).values(
          chunk.map((uid) => ({
            id: `bc-${uid}`,
            userId: uid,
            codeHash: "hash",
            createdAt: now,
          })),
        ),
        db.insert(passkey).values(
          chunk.map((uid) => ({
            id: `pk-${uid}`,
            userId: uid,
            name: "Passkey",
            publicKey: "pub",
            credentialID: `cred-${uid}`,
            counter: 0,
            createdAt: now,
          })),
        ),
        db.insert(passkeyCredentials).values(
          chunk.map((uid) => ({
            id: `pkl-${uid}`,
            userId: uid,
            credentialId: `credl-${uid}`,
            publicKeySpki: "spki",
            name: "Legacy",
            createdAt: now,
          })),
        ),
      ]);
    }

    const firstBulkId = bulk2faIds[0];
    const lastBulkId = bulk2faIds[59];
    expect(firstBulkId && lastBulkId).toBeTruthy();
    if (!firstBulkId || !lastBulkId) return;

    // Non-superuser attempting bulk 2FA disable including a superuser fails before mutating any member.
    await expect(
      bulkDisableMembersTwoFactorAdmin(testEnv, { id: "perm-member-1", isSuperuser: false }, [
        ...bulk2faIds,
        "perm-super-1",
      ]),
    ).rejects.toThrow(PermissionGuardError);
    const intactSummary = await getMemberTwoFactorSummaryAdmin(testEnv, firstBulkId);
    expect(intactSummary.totpDevices.length).toBe(1);
    expect(intactSummary.passkeys.length).toBe(1);
    expect(intactSummary.legacyPasskeyCount).toBe(1);

    // Superuser bulk-disables 2FA across all 60 members in chunks of <= 50.
    const bulkDisableRes = await bulkDisableMembersTwoFactorAdmin(
      testEnv,
      { id: "perm-super-1", isSuperuser: true },
      bulk2faIds,
    );
    expect(bulkDisableRes).toEqual({ ok: true, updated: 60 });
    const clearedFirst = await getMemberTwoFactorSummaryAdmin(testEnv, firstBulkId);
    const clearedLast = await getMemberTwoFactorSummaryAdmin(testEnv, lastBulkId);
    expect(clearedFirst.totpDevices.length).toBe(0);
    expect(clearedFirst.activeBackupCodeCount).toBe(0);
    expect(clearedFirst.passkeys.length).toBe(0);
    expect(clearedFirst.legacyPasskeyCount).toBe(0);
    expect(clearedLast.totpDevices.length).toBe(0);
    expect(clearedLast.passkeys.length).toBe(0);
    expect(clearedLast.legacyPasskeyCount).toBe(0);

    // Localized member signup admin notification email (sv / fi)
    const svEmail = buildMemberSignupAdminNotificationEmail(
      {
        shortName: "DaTe",
        email: "date@abo.fi",
        siteUrl: "https://datateknologerna.org",
        defaultLocale: "sv",
      },
      {
        userId: "u-123",
        username: "ada",
        fullName: "Ada Lovelace",
        email: "ada@abo.fi",
        membershipTypeName: "Ordinarie medlem",
      },
    );
    expect(svEmail.subject).toBe("[DaTe] Ny medlemsansökan: Ada Lovelace");
    expect(svEmail.textBody).toContain("Namn: Ada Lovelace");
    expect(svEmail.textBody).toContain("E-post: ada@abo.fi");
    expect(svEmail.textBody).toContain("Medlemstyp: Ordinarie medlem");
    expect(svEmail.textBody).toContain("https://datateknologerna.org/admin/members/u-123");

    const fiEmail = buildMemberSignupAdminNotificationEmail(
      {
        shortName: "Pulterit",
        email: "pulterit@example.org",
        siteUrl: "https://pulterit.fi/",
        defaultLocale: "fi",
      },
      {
        userId: "u-456",
        username: "matti",
        fullName: "Matti Meikäläinen",
        email: "matti@example.org",
        membershipTypeName: "Varsinainen jäsen",
      },
    );
    expect(fiEmail.subject).toBe("[Pulterit] Uusi jäsenhakemus: Matti Meikäläinen");
    expect(fiEmail.textBody).toContain("Jäsenyystyyppi: Varsinainen jäsen");
    expect(fiEmail.textBody).toContain("https://pulterit.fi/admin/members/u-456");

    // Bulk group grant writes into staff_group_members so effective permissions update immediately.
    const bulkTargetId = "bulk-group-member-1";
    await db.insert(user).values({
      id: bulkTargetId,
      name: "Bulk Group Target",
      email: "bulk-group-target@example.test",
      emailVerified: true,
      isActive: true,
      isSuperuser: false,
      createdAt: now,
      updatedAt: now,
    });

    const addRes = await bulkSetMemberStaffGroup(
      testEnv,
      [bulkTargetId],
      "styrelse",
      true,
      "perm-super-1",
    );
    expect(addRes.updated).toBe(1);
    const loadedAfterAdd = await loadEffectivePermissions(testEnv.DB, bulkTargetId);
    expect(loadedAfterAdd.has("events.event.view")).toBe(true);
    const detailAfterAdd = await getMemberEffectivePermissions(testEnv, bulkTargetId);
    expect(detailAfterAdd.groups.some((g) => g.name === "styrelse")).toBe(true);

    const removeRes = await bulkSetMemberStaffGroup(
      testEnv,
      [bulkTargetId],
      "styrelse",
      false,
      "perm-super-1",
    );
    expect(removeRes.updated).toBe(1);
    const loadedAfterRemove = await loadEffectivePermissions(testEnv.DB, bulkTargetId);
    expect(loadedAfterRemove.has("events.event.view")).toBe(false);
    const detailAfterRemove = await getMemberEffectivePermissions(testEnv, bulkTargetId);
    expect(detailAfterRemove.groups.some((g) => g.name === "styrelse")).toBe(false);
  });
});
