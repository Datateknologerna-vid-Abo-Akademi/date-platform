import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  adminAuditLog,
  permissions,
  staffGroupPermissions,
  staffGroups,
} from "@/platform/permissions/schema";
import { listAdminAuditLogPage, listPermissionCataloguePage } from "@/platform/permissions/service";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();

describe("Permission catalogue and audit log admin data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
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
});
