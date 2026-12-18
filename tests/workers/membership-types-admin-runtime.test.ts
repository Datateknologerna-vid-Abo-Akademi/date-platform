import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  getMembershipTypeAdmin,
  listMembershipTypesAdminPage,
} from "@/features/members/products-service";
import { membershipTypes } from "@/features/members/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();

describe("Membership types admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(membershipTypes).values([
      {
        id: "mt_freshman",
        name: "Freshman",
        permissionProfile: "freshman",
        createdAt: new Date(now - 3),
      },
      {
        id: "mt_ordinary",
        name: "Ordinary",
        permissionProfile: "ordinary",
        createdAt: new Date(now - 2),
      },
      {
        id: "mt_senior",
        name: "Senior",
        permissionProfile: "senior",
        createdAt: new Date(now - 1),
      },
      {
        id: "mt_supporting",
        name: "Supporting",
        permissionProfile: "supporting",
        createdAt: new Date(now),
      },
    ]);
  });

  it("pages, searches, and filters membership types", async () => {
    const page = await listMembershipTypesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["mt_freshman", "mt_ordinary"]);
    expect(page.items[0]?.memberCount).toBe(0);

    const secondPage = await listMembershipTypesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["mt_senior", "mt_supporting"]);

    const byName = await listMembershipTypesAdminPage(testEnv, { query: "SENIOR" });
    expect(byName.items.map((item) => item.id)).toEqual(["mt_senior"]);

    const byProfile = await listMembershipTypesAdminPage(testEnv, { profile: "supporting" });
    expect(byProfile.items.map((item) => item.id)).toEqual(["mt_supporting"]);

    const clamped = await listMembershipTypesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const detail = await getMembershipTypeAdmin(testEnv, "mt_ordinary");
    expect(detail?.name).toBe("Ordinary");
    expect(detail?.permissionProfile).toBe("ordinary");
    expect(detail?.memberCount).toBe(0);
    expect(await getMembershipTypeAdmin(testEnv, "missing-type")).toBeNull();
  });
});
