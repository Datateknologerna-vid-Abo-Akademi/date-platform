import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { klotterPosts } from "@/features/klotterplanket/schema";
import { getKlotterPostAdmin, listKlotterPostsAdminPage } from "@/features/klotterplanket/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Klotterplanket moderation admin list data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(klotterPosts).values([
      {
        id: "klotter_post_a",
        pseudonym: "Alpha",
        content: "First note on the board",
        createdAt: new Date(now - day),
      },
      {
        id: "klotter_post_b",
        pseudonym: "Beta",
        content: "Second note with a question",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "klotter_post_c",
        pseudonym: "Gamma",
        content: "Third note about lunch",
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "klotter_post_d",
        pseudonym: "Delta",
        content: "Fourth note",
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and loads Klotterplanket posts", async () => {
    const page = await listKlotterPostsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["klotter_post_a", "klotter_post_b"]);

    const secondPage = await listKlotterPostsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["klotter_post_c", "klotter_post_d"]);

    const byPseudonym = await listKlotterPostsAdminPage(testEnv, { query: "GAMMA" });
    expect(byPseudonym.items.map((item) => item.id)).toEqual(["klotter_post_c"]);

    const byContent = await listKlotterPostsAdminPage(testEnv, { query: "lunch" });
    expect(byContent.items.map((item) => item.id)).toEqual(["klotter_post_c"]);

    const clamped = await listKlotterPostsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const post = await getKlotterPostAdmin(testEnv, "klotter_post_a");
    expect(post?.pseudonym).toBe("Alpha");
    expect(await getKlotterPostAdmin(testEnv, "missing-post")).toBeNull();
  });
});
