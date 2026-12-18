import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { adBanners } from "@/features/pages/schema";
import { getAdBannerAdmin, listAdBannersAdminPage } from "@/features/pages/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Sponsor banner admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(adBanners).values([
      {
        id: "banner_alpha",
        name: "Alpha Sponsor",
        targetUrl: "https://alpha.example",
        imageUrl: "https://cdn.example/alpha.png",
        isActive: true,
        sortOrder: 1,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "banner_beta",
        name: "Beta Sponsor",
        targetUrl: "https://beta.example",
        imageUrl: "https://cdn.example/beta.png",
        isActive: false,
        sortOrder: 2,
        createdAt: new Date(now - 4 * day),
      },
      {
        id: "banner_gamma",
        name: "Gamma Partner",
        targetUrl: "https://gamma.example",
        imageUrl: "",
        isActive: true,
        sortOrder: 3,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "banner_delta",
        name: "Delta Partner",
        targetUrl: "https://delta.example",
        imageUrl: "",
        isActive: true,
        sortOrder: 0,
        createdAt: new Date(now - day),
      },
    ]);
  });

  it("pages, searches, and filters sponsor banners", async () => {
    const page = await listAdBannersAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["banner_delta", "banner_alpha"]);

    const secondPage = await listAdBannersAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["banner_beta", "banner_gamma"]);

    const byName = await listAdBannersAdminPage(testEnv, { query: "DELTA partner" });
    expect(byName.items.map((item) => item.id)).toEqual(["banner_delta"]);

    const byTarget = await listAdBannersAdminPage(testEnv, { query: "beta.example" });
    expect(byTarget.items.map((item) => item.id)).toEqual(["banner_beta"]);

    const active = await listAdBannersAdminPage(testEnv, { active: "active" });
    expect(active.items.map((item) => item.id)).toEqual([
      "banner_delta",
      "banner_alpha",
      "banner_gamma",
    ]);

    const hidden = await listAdBannersAdminPage(testEnv, { active: "hidden" });
    expect(hidden.items.map((item) => item.id)).toEqual(["banner_beta"]);

    const clamped = await listAdBannersAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const banner = await getAdBannerAdmin(testEnv, "banner_alpha");
    expect(banner?.name).toBe("Alpha Sponsor");
    expect(banner?.targetUrl).toBe("https://alpha.example");
    expect(await getAdBannerAdmin(testEnv, "missing-banner")).toBeNull();
  });
});
