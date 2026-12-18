import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { navigationItems, staticPages } from "@/features/pages/schema";
import {
  getStaticPageAdmin,
  listStaticPageSummariesAdmin,
  listStaticPagesAdminPage,
  upsertStaticPage,
} from "@/features/pages/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Static pages admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
    await db.insert(staticPages).values([
      {
        id: "page_about",
        slug: "about",
        titleSv: "Om oss",
        titleEn: "About us",
        bodySv: "<p>About</p>",
        membersOnly: false,
        published: true,
        backgroundImageKey: "pages/about.jpg",
        updatedAt: new Date(now - 86_400_000),
      },
      {
        id: "page_draft",
        slug: "draft",
        titleSv: "Utkast",
        bodySv: "<p>Draft</p>",
        membersOnly: true,
        published: false,
        updatedAt: new Date(now - 2 * 86_400_000),
      },
      {
        id: "page_members",
        slug: "members-info",
        titleSv: "Medlemsinfo",
        bodySv: "<p>Members</p>",
        membersOnly: true,
        published: true,
        updatedAt: new Date(now - 3 * 86_400_000),
      },
    ]);
    await db.insert(navigationItems).values([
      {
        id: "nav_about",
        parentKey: null,
        labelSv: "Om oss",
        href: "/pages/about/",
        sortOrder: 10,
        membersOnly: false,
      },
    ]);
  });

  it("pages, searches, and filters static pages on the server", async () => {
    const page = await listStaticPagesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.slug)).toEqual(["about", "draft"]);

    const secondPage = await listStaticPagesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.slug)).toEqual(["members-info"]);

    const byTitle = await listStaticPagesAdminPage(testEnv, { query: "om oss" });
    expect(byTitle.totalCount).toBe(1);
    expect(byTitle.items[0]?.id).toBe("page_about");

    const byEnglish = await listStaticPagesAdminPage(testEnv, { query: "ABOUT US" });
    expect(byEnglish.totalCount).toBe(1);
    expect(byEnglish.items[0]?.id).toBe("page_about");

    const bySlug = await listStaticPagesAdminPage(testEnv, { query: "MEMBERS-INFO" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe("page_members");

    const published = await listStaticPagesAdminPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["page_about", "page_members"]);

    const drafts = await listStaticPagesAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.id)).toEqual(["page_draft"]);

    const membersOnly = await listStaticPagesAdminPage(testEnv, { audience: "members_only" });
    expect(membersOnly.items.map((item) => item.id)).toEqual(["page_draft", "page_members"]);

    const publicPages = await listStaticPagesAdminPage(testEnv, { audience: "public" });
    expect(publicPages.items.map((item) => item.id)).toEqual(["page_about"]);

    const clamped = await listStaticPagesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const inMenu = await listStaticPagesAdminPage(testEnv, { menu: "in_menu" });
    expect(inMenu.totalCount).toBe(1);
    expect(inMenu.items.map((item) => item.slug)).toEqual(["about"]);

    const standalone = await listStaticPagesAdminPage(testEnv, { menu: "standalone" });
    expect(standalone.totalCount).toBe(2);
    expect(standalone.items.map((item) => item.slug)).toEqual(["draft", "members-info"]);

    const summaries = await listStaticPageSummariesAdmin(testEnv);
    expect(summaries.map((item) => ({ slug: item.slug, published: item.published }))).toEqual([
      { slug: "about", published: true },
      { slug: "draft", published: false },
      { slug: "members-info", published: true },
    ]);
  });

  it("loads one page and returns an id when creating or updating a page", async () => {
    const detail = await getStaticPageAdmin(testEnv, "page_about");
    expect(detail?.slug).toBe("about");
    expect(detail?.bodySv).toBe("<p>About</p>");
    expect(await getStaticPageAdmin(testEnv, "missing-page")).toBeNull();

    const created = await upsertStaticPage(testEnv, {
      slug: "created-page",
      titleSv: "Skapad sida",
      bodySv: "<p>Created</p>",
      membersOnly: false,
      published: false,
    });
    expect(created.id).toBeTruthy();
    expect(created.slug).toBe("created-page");
    const saved = await getStaticPageAdmin(testEnv, created.id);
    expect(saved?.titleSv).toBe("Skapad sida");

    const updated = await upsertStaticPage(testEnv, {
      id: created.id,
      slug: "created-page",
      titleSv: "Uppdaterad sida",
      bodySv: "<p>Updated</p>",
      membersOnly: true,
      published: true,
    });
    expect(updated.id).toBe(created.id);
    const reloaded = await getStaticPageAdmin(testEnv, created.id);
    expect(reloaded?.titleSv).toBe("Uppdaterad sida");
    expect(reloaded?.published).toBe(true);
    expect(reloaded?.membersOnly).toBe(true);
  });
});
