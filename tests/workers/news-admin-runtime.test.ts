import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { newsCategories, newsPosts } from "@/features/pages/schema";
import {
  getNewsCategoryAdmin,
  getNewsPostAdmin,
  listNewsAdminPage,
  listNewsCategoriesAdminPage,
} from "@/features/pages/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("News admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const nowMs = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('news_admin_test', 'News Admin', 'news-admin@example.invalid', 1, 1, 1, ?, ?)`,
      ).bind(nowMs, nowMs),
    ]);

    const db = createDb(testEnv.DB);
    const day = 86_400_000;
    await db.insert(newsCategories).values([
      {
        id: "news_cat_events",
        slug: "events",
        nameSv: "Evenemang",
        nameEn: "Events",
        nameFi: "Tapahtumat",
      },
      { id: "news_cat_board", slug: "board", nameSv: "Styrelsen", nameEn: "Board", nameFi: null },
    ]);
    await db.insert(newsPosts).values([
      {
        id: "news_pub_old",
        slug: "alpha-published",
        categoryId: "news_cat_events",
        titleSv: "Publicerad nyhet",
        titleEn: "Published story",
        bodySv: "<p>Old</p>",
        authorId: "news_admin_test",
        publishedAt: new Date(nowMs - 10 * day),
        createdAt: new Date(nowMs - 12 * day),
        updatedAt: new Date(nowMs - 10 * day),
      },
      {
        id: "news_scheduled",
        slug: "beta-scheduled",
        categoryId: "news_cat_board",
        titleSv: "Schemalagd nyhet",
        bodySv: "<p>Future</p>",
        authorId: "news_admin_test",
        publishedAt: new Date(nowMs + 5 * day),
        createdAt: new Date(nowMs - 2 * day),
        updatedAt: new Date(nowMs - 1 * day),
      },
      {
        id: "news_draft",
        slug: "gamma-draft",
        categoryId: null,
        titleSv: "Utkast",
        bodySv: "<p>Draft</p>",
        authorId: "news_admin_test",
        publishedAt: null,
        createdAt: new Date(nowMs - 3 * day),
        updatedAt: new Date(nowMs - 3 * day),
      },
    ]);
  });

  it("pages, searches, and filters news posts on the server", async () => {
    const page = await listNewsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.slug)).toEqual(["beta-scheduled", "gamma-draft"]);

    const secondPage = await listNewsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.slug).toBe("alpha-published");
    expect(secondPage.items[0]?.categoryName).toBe("Evenemang");

    const bySlug = await listNewsAdminPage(testEnv, { query: "ALPHA" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe("news_pub_old");

    const byEnglishTitle = await listNewsAdminPage(testEnv, { query: "published story" });
    expect(byEnglishTitle.totalCount).toBe(1);
    expect(byEnglishTitle.items[0]?.id).toBe("news_pub_old");

    const published = await listNewsAdminPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["news_pub_old"]);

    const scheduled = await listNewsAdminPage(testEnv, { status: "scheduled" });
    expect(scheduled.items.map((item) => item.id)).toEqual(["news_scheduled"]);

    const drafts = await listNewsAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.id)).toEqual(["news_draft"]);

    const byCategory = await listNewsAdminPage(testEnv, { categoryId: "news_cat_board" });
    expect(byCategory.totalCount).toBe(1);
    expect(byCategory.items[0]?.id).toBe("news_scheduled");

    const byDate = await listNewsAdminPage(testEnv, {
      publishedFrom: new Date(Date.now() - 11 * 86_400_000).toISOString(),
      publishedTo: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    });
    expect(byDate.totalCount).toBe(1);
    expect(byDate.items[0]?.id).toBe("news_pub_old");

    const clamped = await listNewsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one post with its category name and pages categories with post counts", async () => {
    const detail = await getNewsPostAdmin(testEnv, "news_pub_old");
    expect(detail?.slug).toBe("alpha-published");
    expect(detail?.categoryName).toBe("Evenemang");
    expect(detail?.bodySv).toBe("<p>Old</p>");

    const uncategorized = await getNewsPostAdmin(testEnv, "news_draft");
    expect(uncategorized?.categoryName).toBeNull();

    expect(await getNewsPostAdmin(testEnv, "missing-news")).toBeNull();

    const categories = await listNewsCategoriesAdminPage(testEnv);
    expect(categories.totalCount).toBe(2);
    expect(categories.items.map((item) => item.slug)).toEqual(["events", "board"]);
    expect(categories.items.find((item) => item.id === "news_cat_events")?.postCount).toBe(1);
    expect(categories.items.find((item) => item.id === "news_cat_board")?.postCount).toBe(1);

    const searched = await listNewsCategoriesAdminPage(testEnv, { query: "tapahtumat" });
    expect(searched.totalCount).toBe(1);
    expect(searched.items[0]?.id).toBe("news_cat_events");

    const paged = await listNewsCategoriesAdminPage(testEnv, { pageSize: 1, page: 2 });
    expect(paged.totalPages).toBe(2);
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0]?.slug).toBe("board");

    const categoryDetail = await getNewsCategoryAdmin(testEnv, "news_cat_events");
    expect(categoryDetail?.nameSv).toBe("Evenemang");
    expect(categoryDetail?.postCount).toBe(1);

    expect(await getNewsCategoryAdmin(testEnv, "missing-category")).toBeNull();
  });
});
