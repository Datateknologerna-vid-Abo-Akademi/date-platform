import { resolveAssociationConfig } from "@associations/index";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { events } from "@/features/events/schema";
import { createAdminEvent, getPublishedEventBySlug } from "@/features/events/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { buildAssociationSitemapXml } from "@/platform/seo/crawl";
import { testEnv } from "./setup";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

describe("Event indexing parity and legacy redirects runtime", () => {
  const now = new Date();
  const publishedAt = new Date(now.getTime() - 90 * DAY_MS);

  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db
      .insert(user)
      .values({
        id: "indexing_admin",
        name: "Indexing Admin",
        email: "indexing-admin@example.invalid",
        emailVerified: true,
        isActive: true,
        isSuperuser: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  });

  beforeEach(async () => {
    const db = createDb(testEnv.DB);
    await db.delete(events);
  });

  async function seedEvent(
    slug: string,
    options: {
      endedMsAgo: number;
      published?: boolean;
      passcode?: string | null;
      membersOnly?: boolean;
    },
  ) {
    const eventDateEnd = new Date(now.getTime() - options.endedMsAgo);
    const eventDateStart = new Date(eventDateEnd.getTime() - 2 * HOUR_MS);
    const created = await createAdminEvent(testEnv, {
      slug,
      titleSv: slug,
      contentSv: `<p>${slug}</p>`,
      eventDateStart,
      eventDateEnd,
      signUpEnabled: false,
      requireRegistrationTerms: false,
      signUpMembersOnly: options.membersOnly ?? false,
      signUpOpenMembers: null,
      signUpOpenOthers: null,
      signUpDeadline: null,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 0,
      avecAllowed: false,
      passcode: options.passcode ?? null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: options.published === false ? null : publishedAt,
      authorId: "indexing_admin",
    });
    expect(created.ok).toBe(true);
  }

  it("keeps future events and events inside the 7-day grace period indexed even when pushed off the top-5 list", async () => {
    await seedEvent("future-event", { endedMsAgo: -3 * DAY_MS });
    await seedEvent("recent-past-event", { endedMsAgo: 6 * DAY_MS });
    for (let i = 0; i < 5; i++) {
      await seedEvent(`newer-past-${i}`, { endedMsAgo: 6 * DAY_MS - (i + 1) * HOUR_MS });
    }

    const futureDetail = await getPublishedEventBySlug(testEnv, "future-event", { now });
    expect(futureDetail?.status).toBe("ok");
    if (futureDetail?.status === "ok") {
      expect(futureDetail.excludeIndexing).toBe(false);
    }

    const recentDetail = await getPublishedEventBySlug(testEnv, "recent-past-event", { now });
    expect(recentDetail?.status).toBe("ok");
    if (recentDetail?.status === "ok") {
      expect(recentDetail.excludeIndexing).toBe(false);
    }
  });

  it("keeps the 5 newest published past events indexed and marks older ones noindex", async () => {
    // 6 past events all older than the 7-day grace period (ended 8..13 days ago)
    for (let days = 8; days <= 13; days++) {
      await seedEvent(`old-event-${days}`, { endedMsAgo: days * DAY_MS });
    }
    // An unpublished event newer than all of them must not evict the 5th published past event
    await seedEvent("unpublished-recent-past", { endedMsAgo: 1 * DAY_MS, published: false });

    const results: boolean[] = [];
    for (let days = 8; days <= 13; days++) {
      const detail = await getPublishedEventBySlug(testEnv, `old-event-${days}`, { now });
      expect(detail?.status).toBe("ok");
      if (detail?.status === "ok") {
        results.push(detail.excludeIndexing);
      }
    }
    expect(results).toEqual([false, false, false, false, false, true]);

    // Sitemap omits the archived 6th past event while keeping the 5 newest past events
    const xml = await buildAssociationSitemapXml(
      testEnv,
      resolveAssociationConfig("date"),
      "https://datateknologerna.org",
    );
    for (let days = 8; days <= 12; days++) {
      expect(xml).toContain(`https://datateknologerna.org/events/old-event-${days}`);
    }
    expect(xml).not.toContain("old-event-13");
  });

  it("also marks archived passcode-protected events noindex on the passcode gate", async () => {
    await seedEvent("archived-locked-event", { endedMsAgo: 30 * DAY_MS, passcode: "secret" });
    for (let i = 0; i < 5; i++) {
      await seedEvent(`newer-filler-${i}`, { endedMsAgo: (10 + i) * DAY_MS });
    }

    const lockedDetail = await getPublishedEventBySlug(testEnv, "archived-locked-event", { now });
    expect(lockedDetail?.status).toBe("passcode_required");
    if (lockedDetail?.status === "passcode_required") {
      expect(lockedDetail.excludeIndexing).toBe(true);
    }
  });
});
