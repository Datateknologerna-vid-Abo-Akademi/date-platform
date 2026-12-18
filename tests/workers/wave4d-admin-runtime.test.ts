import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  addCtfFlag,
  createCtfEvent,
  getCtfEventAdmin,
  getPublishedCtfBySlug,
  getVisiblePostMortem,
  listCtfEventsAdminPage,
  listCtfGuessesAdminPage,
  submitCtfFlagGuess,
  updateCtfEvent,
  upsertCtfPostMortem,
} from "@/features/ctf/service";
import { feedbackSubmissions } from "@/features/feedback/schema";
import {
  deleteFeedbackSubmissionAdmin,
  getFeedbackSubmissionByIdAdmin,
} from "@/features/feedback/service";
import { harassmentReports } from "@/features/harassment/schema";
import {
  deleteHarassmentReportAdmin,
  getHarassmentReportByIdAdmin,
} from "@/features/harassment/service";
import { luciaCandidates } from "@/features/lucia/schema";
import {
  listLuciaCandidatesAdminPage,
  listPublishedLuciaCandidates,
  saveLuciaCandidate,
} from "@/features/lucia/service";
import {
  createNewsPost,
  getAdBannerAdmin,
  getNewsPostAdmin,
  listNewsAdminPage,
  listPublishedNews,
  saveAdBanner,
  updateNewsPost,
} from "@/features/pages/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const luciaEnv = { ...testEnv, ASSOCIATION_ID: "kk" } as unknown as TestEnv;

describe("Wave 4D runtime parity (scheduled publishing, CTF guesses/order, Lucia, ads, deletes)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const nowMs = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('w4d_admin', 'Wave Admin', 'w4dadmin', 'w4d-admin@example.invalid', 1, 1, 1, ?, ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('w4d_player', 'Ada Player', 'adaplayer', 'ada@example.invalid', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
    ]);
  });

  it("supports scheduled publishedAt and 255-char titles on news posts", async () => {
    const future = new Date(Date.now() + 3 * 86_400_000);
    const longTitle = `Nyhet ${"x".repeat(249)}`;
    expect(longTitle.length).toBe(255);

    const created = await createNewsPost(
      testEnv,
      {
        slug: "w4d-scheduled-news",
        titleSv: longTitle,
        bodySv: "<p>Coming soon</p>",
        publishImmediately: true,
        publishedAt: future.toISOString(),
      },
      "w4d_admin",
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const loaded = await getNewsPostAdmin(testEnv, created.id);
    expect(loaded?.titleSv).toBe(longTitle);
    expect(loaded?.publishedAt?.getTime()).toBe(future.getTime());

    const publicNews = await listPublishedNews(testEnv, { includeCategorized: true, limit: 50 });
    expect(publicNews.some((post) => post.id === created.id)).toBe(false);

    const scheduledPage = await listNewsAdminPage(testEnv, { status: "scheduled" });
    expect(scheduledPage.items.some((post) => post.id === created.id)).toBe(true);

    // Clear publishedAt back to draft
    const updated = await updateNewsPost(testEnv, created.id, {
      slug: "w4d-scheduled-news",
      titleSv: longTitle,
      bodySv: "<p>Draft again</p>",
      publishImmediately: false,
      publishedAt: null,
    });
    expect(updated.ok).toBe(true);
    const afterDraft = await getNewsPostAdmin(testEnv, created.id);
    expect(afterDraft?.publishedAt).toBeNull();
  });

  it("supports CTF scheduled publishing, SV/EN/FI translations, creation-order flags, and guess logs", async () => {
    const now = Date.now();
    const futurePublish = new Date(now + 2 * 86_400_000);

    const scheduledEvent = await createCtfEvent(testEnv, {
      slug: "w4d-scheduled-ctf",
      titleSv: "Schemalagd CTF",
      titleEn: "Scheduled CTF",
      titleFi: "Ajastettu CTF",
      contentSv: "<p>SV</p>",
      contentEn: "<p>EN</p>",
      contentFi: "<p>FI</p>",
      startDate: new Date(now + 3 * 86_400_000),
      endDate: new Date(now + 4 * 86_400_000),
      publishImmediately: true,
      publishedAt: futurePublish,
    });

    const scheduledList = await listCtfEventsAdminPage(testEnv, { status: "scheduled" });
    expect(scheduledList.items.map((item) => item.id)).toContain(scheduledEvent.id);

    const enSearch = await listCtfEventsAdminPage(testEnv, { query: "Ajastettu" });
    expect(enSearch.items.map((item) => item.id)).toContain(scheduledEvent.id);

    await updateCtfEvent(testEnv, scheduledEvent.id, {
      titleEn: "Scheduled CTF Updated",
      contentFi: "<p>Updated FI</p>",
    });
    const detail = await getCtfEventAdmin(testEnv, scheduledEvent.id, { includeEvent: true });
    expect(detail?.event.titleEn).toBe("Scheduled CTF Updated");
    expect(detail?.event.contentFi).toBe("<p>Updated FI</p>");
    expect(detail?.event.publishedAt?.getTime()).toBe(futurePublish.getTime());

    // Active CTF for creation-order flags + guess log tests
    const activeEvent = await createCtfEvent(testEnv, {
      slug: "w4d-order-ctf",
      titleSv: "Order CTF",
      contentSv: "<p>Active</p>",
      startDate: new Date(now - 2 * 86_400_000),
      endDate: new Date(now + 86_400_000),
      publishImmediately: true,
      publishedAt: new Date(now - 2 * 86_400_000),
    });

    for (const [slug, title, value] of [
      ["flag-1", "Flag 1", "DATE{1}"],
      ["flag-2", "Flag 2", "DATE{2}"],
      ["flag-10", "Flag 10", "DATE{10}"],
    ] as const) {
      const res = await addCtfFlag(testEnv, {
        ctfId: activeEvent.id,
        slug,
        title,
        flagValue: value,
        clues: "",
        solution: "",
      });
      expect(res).toEqual({ ok: true });
    }

    const adminDetail = await getCtfEventAdmin(testEnv, activeEvent.id, {
      includeEvent: true,
      includeFlags: true,
    });
    expect(adminDetail?.flags.map((f) => f.title)).toEqual(["Flag 1", "Flag 2", "Flag 10"]);

    const publicDetail = await getPublishedCtfBySlug(testEnv, "w4d-order-ctf");
    expect(publicDetail?.flags.map((f) => f.title)).toEqual(["Flag 1", "Flag 2", "Flag 10"]);

    // Submit wrong and correct guesses
    const wrongGuess = await submitCtfFlagGuess(testEnv, {
      ctfSlug: "w4d-order-ctf",
      flagSlug: "flag-2",
      userId: "w4d_player",
      guess: "DATE{nope}",
      now: new Date(now - 10_000),
    });
    expect(wrongGuess).toEqual({ ok: true, correct: false, awardedFirstBlood: false });

    const rightGuess = await submitCtfFlagGuess(testEnv, {
      ctfSlug: "w4d-order-ctf",
      flagSlug: "flag-2",
      userId: "w4d_player",
      guess: "DATE{2}",
      now: new Date(now - 5_000),
    });
    expect(rightGuess).toEqual({ ok: true, correct: true, awardedFirstBlood: true });

    const allGuesses = await listCtfGuessesAdminPage(testEnv, activeEvent.id);
    expect(allGuesses.totalCount).toBe(2);
    expect(allGuesses.items[0]?.guess).toBe("DATE{2}");
    expect(allGuesses.items[0]?.flagTitle).toBe("Flag 2");
    expect(allGuesses.items[0]?.userUsername).toBe("adaplayer");

    const onlyCorrect = await listCtfGuessesAdminPage(testEnv, activeEvent.id, { correct: "yes" });
    expect(onlyCorrect.totalCount).toBe(1);
    expect(onlyCorrect.items[0]?.correct).toBe(true);

    const onlyIncorrect = await listCtfGuessesAdminPage(testEnv, activeEvent.id, { correct: "no" });
    expect(onlyIncorrect.totalCount).toBe(1);
    expect(onlyIncorrect.items[0]?.guess).toBe("DATE{nope}");

    const searchByUser = await listCtfGuessesAdminPage(testEnv, activeEvent.id, {
      query: "adaplayer",
    });
    expect(searchByUser.totalCount).toBe(2);

    // Scheduled post-mortem and creation-order flags in visible post-mortem
    const pmFuture = new Date(now + 5 * 86_400_000);
    await upsertCtfPostMortem(testEnv, activeEvent.id, {
      overview: "<p>Scheduled write-up</p>",
      publishedAt: pmFuture,
    });
    const pmDetail = await getCtfEventAdmin(testEnv, activeEvent.id, {
      includeEvent: true,
      includePostMortem: true,
    });
    expect(pmDetail?.postMortem?.publishedAt?.getTime()).toBe(pmFuture.getTime());

    // End the CTF and publish post-mortem in the past to verify post-mortem flag ordering
    await updateCtfEvent(testEnv, activeEvent.id, { endDate: new Date(now - 1_000) });
    await upsertCtfPostMortem(testEnv, activeEvent.id, {
      overview: "<p>Published write-up</p>",
      publishedAt: new Date(now - 1_000),
    });
    const visiblePm = await getVisiblePostMortem(testEnv, "w4d-order-ctf", true);
    expect(visiblePm?.flags.map((f) => f.title)).toEqual(["Flag 1", "Flag 2", "Flag 10"]);
  });

  it("supports Lucia scheduled publishing and deterministic legacyId/id ordering", async () => {
    const now = Date.now();
    const future = new Date(now + 4 * 86_400_000);

    const scheduled = await saveLuciaCandidate(luciaEnv, {
      slug: "w4d-future-lucia",
      title: "Future Lucia",
      content: "<p>Soon</p>",
      imgUrl: "",
      pollUrl: "",
      published: true,
      publishedAt: future,
    });
    expect(scheduled.ok).toBe(true);

    const scheduledPage = await listLuciaCandidatesAdminPage(luciaEnv, { status: "scheduled" });
    expect(scheduledPage.items.some((c) => c.slug === "w4d-future-lucia")).toBe(true);

    const db = createDb(testEnv.DB);
    const sharedCreatedAt = new Date(now - 50_000);
    await db.insert(luciaCandidates).values([
      {
        id: "lucia_tie_b",
        legacyId: 20,
        slug: "w4d-tie-20",
        title: "Tie 20",
        content: "",
        imgUrl: "",
        pollUrl: "",
        publishedAt: sharedCreatedAt,
        createdAt: sharedCreatedAt,
      },
      {
        id: "lucia_tie_a",
        legacyId: 10,
        slug: "w4d-tie-10",
        title: "Tie 10",
        content: "",
        imgUrl: "",
        pollUrl: "",
        publishedAt: sharedCreatedAt,
        createdAt: sharedCreatedAt,
      },
    ]);

    const published = await listPublishedLuciaCandidates(luciaEnv);
    expect(published?.some((c) => c.slug === "w4d-future-lucia")).toBe(false);
    const tieSlugs = (published ?? [])
      .filter((c) => c.slug.startsWith("w4d-tie-"))
      .map((c) => c.slug);
    expect(tieSlugs).toEqual(["w4d-tie-10", "w4d-tie-20"]);
  });

  it("saves non-linked sponsor banners and deletes feedback submissions and harassment reports", async () => {
    const saved = await saveAdBanner(testEnv, {
      name: "Unlinked Sponsor",
      targetUrl: "",
      imageUrl: "https://cdn.example/unlinked.png",
      isActive: true,
      sortOrder: 5,
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      const loaded = await getAdBannerAdmin(testEnv, saved.id);
      expect(loaded?.targetUrl).toBe("");
    }

    const db = createDb(testEnv.DB);
    await db.insert(feedbackSubmissions).values({
      id: "w4d_fb_del",
      email: "user@example.invalid",
      message: "Delete me",
      createdAt: new Date(),
    });
    expect(await deleteFeedbackSubmissionAdmin(testEnv, "w4d_fb_del")).toBe(true);
    expect(await getFeedbackSubmissionByIdAdmin(testEnv, "w4d_fb_del")).toBeNull();
    expect(await deleteFeedbackSubmissionAdmin(testEnv, "w4d_fb_del")).toBe(false);

    await db.insert(harassmentReports).values({
      id: "w4d_hr_del",
      email: null,
      message: "Delete report",
      isReviewed: false,
      createdAt: new Date(),
    });
    expect(await deleteHarassmentReportAdmin(testEnv, "w4d_hr_del")).toBe(true);
    expect(await getHarassmentReportByIdAdmin(testEnv, "w4d_hr_del")).toBeNull();
    expect(await deleteHarassmentReportAdmin(testEnv, "w4d_hr_del")).toBe(false);
  });
});
