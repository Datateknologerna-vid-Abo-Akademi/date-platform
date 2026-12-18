import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { instagramEmbeds } from "@/features/pages/schema";
import {
  getInstagramEmbedAdmin,
  listInstagramEmbedsAdminPage,
  listRecentInstagramEmbeds,
  saveInstagramEmbed,
} from "@/features/pages/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Instagram embeds admin list data", () => {
  beforeAll(async () => {
    ASSOCIATIONS.date.features.instagram = true;
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(instagramEmbeds).values([
      {
        id: "ig_embed_a",
        embedUrl: "https://www.instagram.com/p/alpha/",
        caption: "Alpha post",
        publishedAt: new Date(now - day),
      },
      {
        id: "ig_embed_b",
        embedUrl: "https://www.instagram.com/p/beta/",
        caption: "Beta post",
        publishedAt: new Date(now - 2 * day),
      },
      {
        id: "ig_embed_c",
        embedUrl: "https://www.instagram.com/p/gamma/",
        caption: "Gamma post",
        publishedAt: new Date(now - 3 * day),
      },
      {
        id: "ig_embed_d",
        embedUrl: "https://www.instagram.com/p/delta/",
        caption: "",
        publishedAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and loads Instagram embeds", async () => {
    const page = await listInstagramEmbedsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["ig_embed_a", "ig_embed_b"]);

    const secondPage = await listInstagramEmbedsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["ig_embed_c", "ig_embed_d"]);

    const byCaption = await listInstagramEmbedsAdminPage(testEnv, { query: "GAMMA" });
    expect(byCaption.items.map((item) => item.id)).toEqual(["ig_embed_c"]);

    const byUrl = await listInstagramEmbedsAdminPage(testEnv, { query: "instagram.com/p/beta" });
    expect(byUrl.items.map((item) => item.id)).toEqual(["ig_embed_b"]);

    const clamped = await listInstagramEmbedsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const embed = await getInstagramEmbedAdmin(testEnv, "ig_embed_a");
    expect(embed?.caption).toBe("Alpha post");
    expect(await getInstagramEmbedAdmin(testEnv, "missing-embed")).toBeNull();
  });

  it("saves and resolves Instagram image storage keys for homepage conveyor display", async () => {
    const saved = await saveInstagramEmbed(testEnv, {
      embedUrl: "https://www.instagram.com/p/conveyor123/",
      imageUrl: "instagram/conveyor-123.jpg",
      caption: "Conveyor photo",
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const detail = await getInstagramEmbedAdmin(testEnv, saved.id);
    expect(detail?.imageUrl).toBe("instagram/conveyor-123.jpg");
    expect(detail?.resolvedImageUrl).toContain("/public/instagram/conveyor-123.jpg");

    const recent = await listRecentInstagramEmbeds(testEnv, 10);
    const match = recent.find((item) => item.id === saved.id);
    expect(match?.imageUrl).toContain("/public/instagram/conveyor-123.jpg");
  });
});
