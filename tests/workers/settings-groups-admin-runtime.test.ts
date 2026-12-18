import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { permissions, staffGroupPermissions, staffGroups } from "@/platform/permissions/schema";
import { listStaffGroupsPage } from "@/platform/permissions/service";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();

describe("Staff groups admin list data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db
      .insert(permissions)
      .values({
        key: "events.event.view",
        area: "events",
        resource: "event",
        action: "view",
        label: "View events",
        description: "View events in the admin workbench.",
        kind: "action",
        createdAt: new Date(now),
        updatedAt: new Date(now),
      })
      .onConflictDoNothing();
    await db.insert(staffGroups).values([
      {
        id: "grp_board",
        name: "Board",
        description: "Board members",
        isSystem: true,
        createdAt: new Date(now - 4),
        updatedAt: new Date(now - 4),
      },
      {
        id: "grp_crew",
        name: "Event crew",
        description: "Event helpers",
        isSystem: false,
        createdAt: new Date(now - 3),
        updatedAt: new Date(now - 3),
      },
      {
        id: "grp_treasurers",
        name: "Treasurers",
        description: "Money team",
        isSystem: true,
        createdAt: new Date(now - 2),
        updatedAt: new Date(now - 2),
      },
      {
        id: "grp_web",
        name: "Webmasters",
        description: "Website team",
        isSystem: false,
        createdAt: new Date(now - 1),
        updatedAt: new Date(now - 1),
      },
    ]);
    await db.insert(staffGroupPermissions).values({
      groupId: "grp_board",
      permissionKey: "events.event.view",
    });
  });

  it("pages, searches, and filters staff groups", async () => {
    const page = await listStaffGroupsPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((group) => group.id)).toEqual(["grp_board", "grp_crew"]);
    expect(page.items[0]?.permissionCount).toBe(1);
    expect(page.items[0]?.memberCount).toBe(0);

    const secondPage = await listStaffGroupsPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((group) => group.id)).toEqual(["grp_treasurers", "grp_web"]);

    const byName = await listStaffGroupsPage(testEnv, { query: "WEB" });
    expect(byName.items.map((group) => group.id)).toEqual(["grp_web"]);

    const byDescription = await listStaffGroupsPage(testEnv, { query: "money" });
    expect(byDescription.items.map((group) => group.id)).toEqual(["grp_treasurers"]);

    const system = await listStaffGroupsPage(testEnv, { kind: "system" });
    expect(system.items.map((group) => group.id)).toEqual(["grp_board", "grp_treasurers"]);

    const custom = await listStaffGroupsPage(testEnv, { kind: "custom" });
    expect(custom.items.map((group) => group.id)).toEqual(["grp_crew", "grp_web"]);

    const clamped = await listStaffGroupsPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });
});
