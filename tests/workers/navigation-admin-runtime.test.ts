import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { navigationItems } from "@/features/pages/schema";
import { getNavigationItemAdmin, listNavigationAdminPage } from "@/features/pages/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Navigation admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(navigationItems).values([
      {
        id: "nav_home",
        parentKey: null,
        labelSv: "Home",
        labelEn: "Home EN",
        href: "/",
        sortOrder: 10,
        membersOnly: false,
      },
      {
        id: "nav_group",
        parentKey: null,
        labelSv: "Members",
        href: "",
        sortOrder: 20,
        membersOnly: false,
      },
      {
        id: "nav_child",
        parentKey: "nav_group",
        labelSv: "Member area",
        href: "/members",
        sortOrder: 30,
        membersOnly: true,
      },
      {
        id: "nav_about",
        parentKey: null,
        labelSv: "About",
        labelEn: "About EN",
        href: "/pages/about",
        sortOrder: 40,
        membersOnly: false,
      },
    ]);
  });

  it("pages, searches, and filters navigation items with parent labels", async () => {
    const page = await listNavigationAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["nav_home", "nav_group"]);

    const secondPage = await listNavigationAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["nav_child", "nav_about"]);
    expect(secondPage.items[0]?.parentLabelSv).toBe("Members");

    const byLabel = await listNavigationAdminPage(testEnv, { query: "ABOUT" });
    expect(byLabel.items.map((item) => item.id)).toEqual(["nav_about"]);

    const byEnglish = await listNavigationAdminPage(testEnv, { query: "home en" });
    expect(byEnglish.items.map((item) => item.id)).toEqual(["nav_home"]);

    const byHref = await listNavigationAdminPage(testEnv, { query: "/members" });
    expect(byHref.items.map((item) => item.id)).toEqual(["nav_child"]);

    const memberSearch = await listNavigationAdminPage(testEnv, { query: "member" });
    expect(memberSearch.items.map((item) => item.id)).toEqual(["nav_group", "nav_child"]);
    expect(memberSearch.items[1]?.parentLabelSv).toBe("Members");

    const signedIn = await listNavigationAdminPage(testEnv, { audience: "signed_in" });
    expect(signedIn.items.map((item) => item.id)).toEqual(["nav_child"]);

    const everyone = await listNavigationAdminPage(testEnv, { audience: "everyone" });
    expect(everyone.items.map((item) => item.id)).toEqual(["nav_home", "nav_group", "nav_about"]);

    const clamped = await listNavigationAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const item = await getNavigationItemAdmin(testEnv, "nav_child");
    expect(item?.labelSv).toBe("Member area");
    expect(item?.parentKey).toBe("nav_group");
    expect(await getNavigationItemAdmin(testEnv, "missing-item")).toBeNull();
  });
});
