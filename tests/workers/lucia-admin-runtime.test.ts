import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { luciaCandidates } from "@/features/lucia/schema";
import { getLuciaCandidateAdmin, listLuciaCandidatesAdminPage } from "@/features/lucia/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Lucia candidates admin list data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(luciaCandidates).values([
      {
        id: "lucia_c1",
        slug: "alice",
        title: "Alice Candidate",
        content: "<p>Alice text</p>",
        imgUrl: "https://example.invalid/alice.jpg",
        pollUrl: "https://example.invalid/poll/alice",
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "lucia_c2",
        slug: "bob",
        title: "Bob Candidate",
        content: "",
        imgUrl: "",
        pollUrl: "",
        publishedAt: null,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "lucia_c3",
        slug: "carol",
        title: "Carol Candidate",
        content: "<p>Carol text</p>",
        imgUrl: "",
        pollUrl: "",
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "lucia_c4",
        slug: "dave",
        title: "Dave Candidate",
        content: "",
        imgUrl: "",
        pollUrl: "",
        publishedAt: null,
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and filters Lucia candidates", async () => {
    const page = await listLuciaCandidatesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["lucia_c1", "lucia_c2"]);

    const secondPage = await listLuciaCandidatesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["lucia_c3", "lucia_c4"]);

    const byTitle = await listLuciaCandidatesAdminPage(testEnv, { query: "CAROL" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["lucia_c3"]);

    const bySlug = await listLuciaCandidatesAdminPage(testEnv, { query: "dave" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["lucia_c4"]);

    const published = await listLuciaCandidatesAdminPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["lucia_c1", "lucia_c3"]);

    const draft = await listLuciaCandidatesAdminPage(testEnv, { status: "draft" });
    expect(draft.items.map((item) => item.id)).toEqual(["lucia_c2", "lucia_c4"]);

    const clamped = await listLuciaCandidatesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const candidate = await getLuciaCandidateAdmin(testEnv, "lucia_c1");
    expect(candidate?.title).toBe("Alice Candidate");
    expect(await getLuciaCandidateAdmin(testEnv, "missing-candidate")).toBeNull();
  });
});
