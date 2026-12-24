import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { getPublishedEventBySlug, listPublishedEvents } from "@/features/events/service";
import { getFeedbackIntroSettings, submitFeedback } from "@/features/feedback/service";
import { submitHarassmentReport } from "@/features/harassment/service";
import {
  filterPreloadedNavigationForVisitor,
  getPublishedNewsBySlug,
  getStaticPageBySlug,
  listActiveAdBanners,
  listPublishedNews,
  loadNavigationItemsForVisitor,
} from "@/features/pages/service";
import type { PlatformEnv } from "@/platform/env";
import { FeatureDisabledError } from "@/platform/features";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("association feature flags at runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("returns 404 from feature-owned public APIs when disabled", async () => {
    const features = ASSOCIATIONS.date.features;
    const previous = {
      news: features.news,
      events: features.events,
      publications: features.publications,
    };
    try {
      features.news = false;
      features.events = false;
      features.publications = false;
      expect((await SELF.fetch("http://example.com/api/v1/news")).status).toBe(404);
      expect((await SELF.fetch("http://example.com/api/v1/news/feed.xml")).status).toBe(404);
      expect((await SELF.fetch("http://example.com/api/v1/events")).status).toBe(404);
      expect((await SELF.fetch("http://example.com/api/v1/events/feed.ics")).status).toBe(404);
      expect(
        (await SELF.fetch("http://example.com/api/v1/publications/demo/issue/file")).status,
      ).toBe(404);
    } finally {
      Object.assign(features, previous);
    }
  });

  it("returns empty public service results and blocks public submissions when disabled", async () => {
    const features = ASSOCIATIONS.date.features;
    const previous = {
      news: features.news,
      events: features.events,
      pages: features.pages,
      navigation: features.navigation,
      ads: features.ads,
      feedback: features.feedback,
      harassment: features.harassment,
    };
    try {
      features.news = false;
      features.events = false;
      features.pages = false;
      features.navigation = false;
      features.ads = false;
      features.feedback = false;
      features.harassment = false;

      expect(await listPublishedEvents(testEnv)).toEqual([]);
      expect(await getPublishedEventBySlug(testEnv, "any-event")).toBeNull();
      expect(await listPublishedNews(testEnv)).toEqual([]);
      expect(await getPublishedNewsBySlug(testEnv, "any-post")).toBeNull();
      expect(await getStaticPageBySlug(testEnv, "any-page")).toBeNull();
      expect(
        filterPreloadedNavigationForVisitor(
          testEnv,
          await loadNavigationItemsForVisitor(testEnv),
          false,
        ),
      ).toEqual([]);
      expect(await listActiveAdBanners(testEnv)).toEqual([]);
      expect((await getFeedbackIntroSettings(testEnv)).id).toBe("default");

      await expect(
        submitFeedback(testEnv, { message: "Test feedback", consent: true } as never),
      ).rejects.toBeInstanceOf(FeatureDisabledError);
      await expect(
        submitHarassmentReport(testEnv, { message: "Test report", consent: true } as never),
      ).rejects.toBeInstanceOf(FeatureDisabledError);
    } finally {
      Object.assign(features, previous);
    }
  });
});
