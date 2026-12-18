import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  addCtfFlag,
  createCtfEvent,
  getCtfEventAdmin,
  listCtfEventsAdminPage,
  upsertCtfPostMortem,
} from "@/features/ctf/service";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("CTF admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("pages, searches, filters, and counts flags for the admin list", async () => {
    const now = Date.now();
    const older = await createCtfEvent(testEnv, {
      slug: "winter-ctf",
      titleSv: "Vinter CTF",
      contentSv: "<p>Older</p>",
      startDate: new Date(now - 7 * 86_400_000),
      endDate: new Date(now - 6 * 86_400_000),
      publishImmediately: true,
    });
    await createCtfEvent(testEnv, {
      slug: "spring-ctf",
      titleSv: "Vår CTF",
      contentSv: "<p>Newer</p>",
      startDate: new Date(now + 86_400_000),
      endDate: new Date(now + 2 * 86_400_000),
      publishImmediately: true,
    });
    const draft = await createCtfEvent(testEnv, {
      slug: "autumn-draft",
      titleSv: "Höst CTF",
      contentSv: "<p>Draft</p>",
      startDate: new Date(now + 3 * 86_400_000),
      endDate: new Date(now + 4 * 86_400_000),
      publishImmediately: false,
    });

    await addCtfFlag(testEnv, {
      ctfId: older.id,
      slug: "first",
      title: "First flag",
      flagValue: "DATE{one}",
      clues: "<p>Clue</p>",
      solution: "<p>Solution</p>",
    });
    await addCtfFlag(testEnv, {
      ctfId: older.id,
      slug: "second",
      title: "Second flag",
      flagValue: "DATE{two}",
      clues: "",
      solution: "",
    });

    const page = await listCtfEventsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.slug)).toEqual(["autumn-draft", "spring-ctf"]);

    const secondPage = await listCtfEventsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.slug).toBe("winter-ctf");
    expect(secondPage.items[0]?.flagCount).toBe(2);

    const byTitle = await listCtfEventsAdminPage(testEnv, { query: "vinter" });
    expect(byTitle.totalCount).toBe(1);
    expect(byTitle.items[0]?.slug).toBe("winter-ctf");

    const bySlug = await listCtfEventsAdminPage(testEnv, { query: "AUTUMN" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe(draft.id);

    const drafts = await listCtfEventsAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.slug)).toEqual(["autumn-draft"]);

    const published = await listCtfEventsAdminPage(testEnv, { status: "published" });
    expect(published.totalCount).toBe(2);
    expect(published.items.every((item) => item.publishedAt !== null)).toBe(true);

    const clamped = await listCtfEventsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one CTF with permission-scoped child data instead of the whole table", async () => {
    const created = await createCtfEvent(testEnv, {
      slug: "detail-ctf",
      titleSv: "Detail CTF",
      contentSv: "<p>Body</p>",
      startDate: new Date(Date.now() + 5 * 86_400_000),
      endDate: new Date(Date.now() + 6 * 86_400_000),
      publishImmediately: false,
    });
    await addCtfFlag(testEnv, {
      ctfId: created.id,
      slug: "hidden",
      title: "Hidden flag",
      flagValue: "DATE{hidden}",
      clues: "<p>Clue</p>",
      solution: "<p>Solution</p>",
    });
    await upsertCtfPostMortem(testEnv, created.id, {
      overview: "<p>Write-up</p>",
      published: true,
    });

    const full = await getCtfEventAdmin(testEnv, created.id, {
      includeEvent: true,
      includeFlags: true,
      includePostMortem: true,
    });
    expect(full).not.toBeNull();
    expect(full?.event.slug).toBe("detail-ctf");
    expect(full?.event.contentSv).toBe("<p>Body</p>");
    expect(full?.flags).toHaveLength(1);
    expect(full?.flags[0]?.flagValue).toBe("DATE{hidden}");
    expect(full?.postMortem?.overview).toBe("<p>Write-up</p>");

    const postMortemOnly = await getCtfEventAdmin(testEnv, created.id, {
      includeEvent: false,
      includeFlags: false,
      includePostMortem: true,
    });
    expect(postMortemOnly?.event.contentSv).toBe("");
    expect(postMortemOnly?.flags).toEqual([]);
    expect(postMortemOnly?.postMortem?.publishedAt).not.toBeNull();

    const flagsOnly = await getCtfEventAdmin(testEnv, created.id, {
      includeEvent: true,
      includeFlags: true,
      includePostMortem: false,
    });
    expect(flagsOnly?.postMortem).toBeNull();
    expect(flagsOnly?.flags).toHaveLength(1);

    expect(await getCtfEventAdmin(testEnv, "missing-ctf")).toBeNull();
  });
});
