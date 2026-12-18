import { resolveAssociationConfig } from "@associations/index";
import { AssociationConfigSchema, resolveHomepageVisibility } from "@associations/schema";
import { describe, expect, it } from "vitest";
import {
  isValidInstagramImageUrl,
  normalizeInstagramEmbedUrl,
  resolveInstagramImageUrl,
} from "@/features/pages/validation";
import { validateDirectUploadRequest } from "@/platform/storage/uploads";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";

const storageConfig = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "kk-public",
  B2_PRIVATE_BUCKET: "kk-private",
  B2_PUBLIC_PREFIX: "public",
  B2_PRIVATE_PREFIX: "media",
  B2_PUBLIC_CUSTOM_DOMAIN: "",
  B2_PRIVATE_CUSTOM_DOMAIN: "",
};

describe("Modular homepage Instagram validation, uploads, and Django import", () => {
  it("normalizes Instagram post URLs and bare shortcodes while rejecting unsafe schemes", () => {
    expect(normalizeInstagramEmbedUrl("https://www.instagram.com/p/CxY12345678/")).toBe(
      "https://www.instagram.com/p/CxY12345678/",
    );
    expect(normalizeInstagramEmbedUrl("CxY12345678")).toBe(
      "https://www.instagram.com/p/CxY12345678/",
    );
    expect(normalizeInstagramEmbedUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeInstagramEmbedUrl("//evil.example/p/123")).toBeNull();
    expect(normalizeInstagramEmbedUrl("a")).toBeNull();
  });

  it("validates and resolves Instagram image URLs and B2 storage keys safely", () => {
    expect(isValidInstagramImageUrl("")).toBe(true);
    expect(isValidInstagramImageUrl("instagram/post-1.jpg")).toBe(true);
    expect(isValidInstagramImageUrl("editor/post-2.webp")).toBe(true);
    expect(isValidInstagramImageUrl("https://cdn.example/photo.jpg")).toBe(true);
    expect(isValidInstagramImageUrl("/associations/kk/sample.png")).toBe(true);

    expect(isValidInstagramImageUrl("javascript:alert(1)")).toBe(false);
    expect(isValidInstagramImageUrl("//evil.example/img.jpg")).toBe(false);
    expect(isValidInstagramImageUrl("instagram/../secret.png")).toBe(false);
    expect(isValidInstagramImageUrl("gallery/private.jpg")).toBe(false);

    expect(resolveInstagramImageUrl(storageConfig, "instagram/post-1.jpg")).toBe(
      "https://s3.eu-central-003.backblazeb2.com/kk-public/public/instagram/post-1.jpg",
    );
    expect(resolveInstagramImageUrl(storageConfig, "https://cdn.example/photo.jpg")).toBe(
      "https://cdn.example/photo.jpg",
    );
    expect(resolveInstagramImageUrl(storageConfig, "javascript:alert(1)")).toBe("");
  });

  it("enforces the public instagram upload scope policy", () => {
    const ok = validateDirectUploadRequest({
      scope: "instagram",
      relativeKey: "instagram/post-123.jpg",
      contentType: "image/jpeg",
      sizeBytes: 512_000,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.policy.visibility).toBe("public");
    }

    const wrongPrefix = validateDirectUploadRequest({
      scope: "instagram",
      relativeKey: "gallery/post-123.jpg",
      contentType: "image/jpeg",
      sizeBytes: 512_000,
    });
    expect(wrongPrefix).toEqual({ ok: false, code: "prefix_mismatch" });

    const wrongMime = validateDirectUploadRequest({
      scope: "instagram",
      relativeKey: "instagram/post-123.svg",
      contentType: "image/svg+xml",
      sizeBytes: 1024,
    });
    expect(wrongMime).toEqual({ ok: false, code: "unsupported_content_type" });
  });

  it("maps legacy Django instagram.igurl image URL and shortcode into embed_url and image_url", () => {
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "instagram.igurl",
          pk: 41,
          fields: {
            url: "https://scontent.cdninstagram.com/v/t51.2885-15/41.jpg",
            image: "",
            shortcode: "CxY12345678",
          },
        },
        {
          model: "instagram.igurl",
          pk: 42,
          fields: {
            url: "",
            image: "instagram/uploaded-42.jpg",
            shortcode: "DzA98765432",
          },
        },
      ],
      "impuls",
      1_760_000_000_000,
    );
    const sqls = report.statements
      .filter((statement) => statement.table === "instagram_embeds")
      .map((statement) => statement.sql);
    expect(sqls).toHaveLength(2);
    expect(sqls[0]).toContain("'https://www.instagram.com/p/CxY12345678/'");
    expect(sqls[0]).toContain("'https://scontent.cdninstagram.com/v/t51.2885-15/41.jpg'");
    expect(sqls[1]).toContain("'https://www.instagram.com/p/DzA98765432/'");
    expect(sqls[1]).toContain("'instagram/uploaded-42.jpg'");
  });

  it("toggles hero, about, news, sidebar, events, calendar, and bookings independently", () => {
    const baseDate = resolveAssociationConfig("date");

    // Default DaTe config keeps everything active
    const defaultVis = resolveHomepageVisibility(baseDate);
    expect(defaultVis).toMatchObject({
      showHero: true,
      showAbout: true,
      showNews: true,
      showSidebar: true,
      showEvents: true,
      showCalendar: true,
      showBookings: true,
      partnersPlacement: "bottom",
      instagramPlacement: "none",
      lunchPlacement: "sidebar",
      extrasPlacement: "sidebar",
    });

    // Turning off sidebar hides sidebar widgets while preserving bottom partners and news
    const noSidebar = AssociationConfigSchema.parse({
      ...baseDate,
      homepage: {
        ...baseDate.homepage,
        sections: {
          ...baseDate.homepage.sections,
          hero: false,
          about: false,
          sidebar: false,
        },
      },
    });
    const noSidebarVis = resolveHomepageVisibility(noSidebar);
    expect(noSidebarVis).toMatchObject({
      showHero: false,
      showAbout: false,
      showNews: true,
      showSidebar: false,
      showEvents: false,
      showCalendar: false,
      showBookings: false,
      partnersPlacement: "bottom",
      lunchPlacement: "none",
      extrasPlacement: "none",
    });

    // Turning off just calendar keeps events list active; turning off news keeps sidebar active
    const noNewsOrCal = AssociationConfigSchema.parse({
      ...baseDate,
      homepage: {
        ...baseDate.homepage,
        sections: {
          ...baseDate.homepage.sections,
          news: false,
          calendar: false,
          bookings: false,
        },
        sidebarOrder: ["lunch", "events", "extras"],
        bottomOrder: ["partners", "instagram"],
      },
    });
    const vis = resolveHomepageVisibility(noNewsOrCal);
    expect(vis.showNews).toBe(false);
    expect(vis.showSidebar).toBe(true);
    expect(vis.showEvents).toBe(true);
    expect(vis.showCalendar).toBe(false);
    expect(vis.showBookings).toBe(false);
    expect(noNewsOrCal.homepage.sidebarOrder).toEqual(["lunch", "events", "extras"]);
    expect(noNewsOrCal.homepage.bottomOrder).toEqual(["partners", "instagram"]);
  });

  it("collapses sidebar automatically when sidebar widgets are all disabled or moved to bottom", () => {
    const baseKk = resolveAssociationConfig("kk");
    const customKk = AssociationConfigSchema.parse({
      ...baseKk,
      homepage: {
        ...baseKk.homepage,
        sections: { ...baseKk.homepage.sections, events: false },
        partners: { placement: "bottom", style: "carousel" },
      },
    });
    const vis = resolveHomepageVisibility(customKk);
    expect(vis.showSidebar).toBe(false);
    expect(vis.partnersPlacement).toBe("bottom");
    expect(vis.instagramPlacement).toBe("bottom");
  });

  it("resolves reusable homepage templates with deep partial overrides", () => {
    const baseHf = resolveAssociationConfig("hf");
    expect(baseHf.homepage.template).toBe("sidebar-partners");
    expect(baseHf.homepage.partners).toEqual({ placement: "sidebar", style: "grid" });

    const minimalFork = AssociationConfigSchema.parse({
      ...baseHf,
      homepage: {
        template: "minimal",
        sections: { hero: false },
      },
    });
    expect(minimalFork.homepage.template).toBe("minimal");
    expect(minimalFork.homepage.sections.hero).toBe(false);
    expect(minimalFork.homepage.sections.news).toBe(true);
    expect(minimalFork.homepage.partners.placement).toBe("none");
    expect(minimalFork.homepage.extrasPlacement).toBe("none");
    expect(minimalFork.homepage.lunchPlacement).toBe("none");
  });
});
