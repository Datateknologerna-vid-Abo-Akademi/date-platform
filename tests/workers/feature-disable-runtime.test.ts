import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import { handleAgentAccessRootRequest } from "@/api/routes/agentaccess";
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

  it("returns 404 from every feature-owned API route when disabled", async () => {
    const features = ASSOCIATIONS.date.features;
    const previous = {
      news: features.news,
      events: features.events,
      publications: features.publications,
      gallery: features.gallery,
      exambank: features.exambank,
      archive: features.archive,
      pages: features.pages,
      instagram: features.instagram,
      expenses: features.expenses,
    };
    try {
      features.news = false;
      features.events = false;
      features.publications = false;
      features.gallery = false;
      features.exambank = false;
      features.archive = false;
      features.pages = false;
      features.instagram = false;
      features.expenses = false;

      // Events & News & Publications APIs
      expect((await SELF.fetch("http://example.com/api/v1/news")).status).toBe(404);
      expect((await SELF.fetch("http://example.com/api/v1/news/feed.xml")).status).toBe(404);
      expect((await SELF.fetch("http://example.com/api/v1/events")).status).toBe(404);
      expect((await SELF.fetch("http://example.com/api/v1/events/feed.ics")).status).toBe(404);
      expect((await SELF.fetch("http://example.com/api/v1/events/any-slug")).status).toBe(404);
      expect(
        (await SELF.fetch("http://example.com/api/v1/publications/demo/issue/file")).status,
      ).toBe(404);
      expect(
        (
          await SELF.fetch("http://example.com/api/v1/publications/demo/issue/file", {
            method: "HEAD",
          })
        ).status,
      ).toBe(404);

      // Upload scope feature gates
      const disabledScopes = [
        "gallery",
        "exambank",
        "archive",
        "archive_public",
        "staticpages",
        "instagram",
        "publications",
        "expenses",
        "expense_signatures",
      ] as const;
      for (const scope of disabledScopes) {
        const res = await SELF.fetch("http://example.com/api/v1/uploads/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scope,
            relativeKey: `${scope}/demo.png`,
            contentType: "image/png",
            sizeBytes: 128,
          }),
        });
        expect(res.status, `upload presign scope=${scope}`).toBe(404);
      }
    } finally {
      Object.assign(features, previous);
    }

    // OAuth & MCP kill-switch (MCP_ENABLED="false")
    const mcpDisabledEnv: PlatformEnv = { ...testEnv, MCP_ENABLED: "false" };
    expect(
      (
        await apiApp.fetch(
          new Request("https://datateknologerna.org/api/v1/oauth/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: "grant_type=authorization_code",
          }),
          mcpDisabledEnv,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await apiApp.fetch(
          new Request("https://datateknologerna.org/api/v1/oauth/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: "token=abc",
          }),
          mcpDisabledEnv,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await apiApp.fetch(
          new Request("https://datateknologerna.org/api/v1/oauth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              client_name: "Disabled Test",
              redirect_uris: ["http://127.0.0.1:4321/cb"],
            }),
          }),
          mcpDisabledEnv,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await apiApp.fetch(
          new Request("https://datateknologerna.org/api/v1/oauth/register/dcr_disabled", {
            method: "GET",
          }),
          mcpDisabledEnv,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await apiApp.fetch(
          new Request("https://datateknologerna.org/api/v1/oauth/register/dcr_disabled", {
            method: "DELETE",
          }),
          mcpDisabledEnv,
        )
      ).status,
    ).toBe(404);

    for (const rootPath of [
      "/mcp",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server",
    ]) {
      const res = await handleAgentAccessRootRequest(
        new Request(`https://datateknologerna.org${rootPath}`, {
          method: rootPath === "/mcp" ? "POST" : "GET",
        }),
        mcpDisabledEnv,
      );
      expect(res?.status, rootPath).toBe(404);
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
