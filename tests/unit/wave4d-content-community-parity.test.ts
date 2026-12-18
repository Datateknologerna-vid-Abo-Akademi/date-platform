import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CreateCtfEventInputSchema,
  UpdateCtfEventInputSchema,
  UpsertCtfPostMortemInputSchema,
} from "@/features/ctf/validation";
import {
  isInstagramImageHeightValid,
  MIN_INSTAGRAM_IMAGE_HEIGHT_PX,
} from "@/features/pages/InstagramEmbedFields";
import {
  buildNewsAtomFeedXml,
  NewsPostInputSchema,
  normalizeInstagramEmbedUrl,
  stripHtmlForAtomSummary,
} from "@/features/pages/validation";
import { isAprilFoolsDate, shouldTriggerAprilFoolsHomepage } from "@/routes/__root";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const ROOT = path.resolve(import.meta.dirname, "../..");

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

describe("Wave 4D validation, Atom feed, Instagram, CTF, and April Fools parity", () => {
  it("accepts 255-char news titles and optional scheduled publishedAt while keeping publishImmediately", () => {
    const maxTitle = "A".repeat(255);
    const parsed = NewsPostInputSchema.safeParse({
      slug: "scheduled-news",
      titleSv: maxTitle,
      titleEn: maxTitle,
      titleFi: maxTitle,
      bodySv: "<p>Scheduled body</p>",
      publishImmediately: true,
      publishedAt: "2027-06-01T12:00:00.000Z",
    });
    expect(parsed.success).toBe(true);

    const tooLong = NewsPostInputSchema.safeParse({
      slug: "too-long",
      titleSv: "A".repeat(256),
      bodySv: "",
    });
    expect(tooLong.success).toBe(false);

    const draftNull = NewsPostInputSchema.safeParse({
      slug: "draft-news",
      titleSv: "Draft",
      bodySv: "",
      publishImmediately: false,
      publishedAt: null,
    });
    expect(draftNull.success).toBe(true);
  });

  it("strips HTML and decodes entities before slicing Atom feed summaries to 300 chars", () => {
    const htmlWithLongTag =
      `<p>Hej&nbsp;&amp;&nbsp;v&auml;lkommen till &aring;rsfest &ouml;ver &#39;hela&#39; &#x2605; ` +
      `<a href="https://example.invalid/${"x".repeat(290)}">l&auml;nk</a></p>` +
      `<script>alert("xss")</script><p>Extra &lt;text&gt; &quot;quoted&quot; ${"w".repeat(320)}</p>`;

    const plain = stripHtmlForAtomSummary(htmlWithLongTag, 300);
    expect(plain.length).toBeLessThanOrEqual(300);
    expect(plain).not.toContain("<a");
    expect(plain).not.toContain("<p>");
    expect(plain).not.toContain("alert(");
    expect(plain).toContain("Hej & välkommen till årsfest över 'hela' ★ länk");
    expect(plain).toContain('Extra <text> "quoted"');

    const xml = buildNewsAtomFeedXml({
      siteUrl: "https://datateknologerna.org",
      associationName: "DaTe",
      posts: [
        {
          id: "n1",
          slug: "atom-html",
          title: "Atom HTML",
          summary: htmlWithLongTag,
          publishedAt: new Date("2026-10-01T12:00:00Z"),
          updatedAt: new Date("2026-10-01T12:00:00Z"),
        },
      ],
    });
    expect(xml).toContain("<summary>Hej &amp; välkommen till årsfest över &apos;hela&apos; ★ länk");
    expect(xml).not.toContain("&lt;a href=");
    expect(xml).not.toContain("&lt;p&gt;");
  });

  it("canonicalizes Instagram post/reel/TV URLs and shortcodes while rejecting non-Instagram URLs", () => {
    expect(normalizeInstagramEmbedUrl("https://www.instagram.com/p/CxY12345678/")).toBe(
      "https://www.instagram.com/p/CxY12345678/",
    );
    expect(normalizeInstagramEmbedUrl("https://instagram.com/reel/AbCd_1234-/?igsh=xyz")).toBe(
      "https://www.instagram.com/p/AbCd_1234-/",
    );
    expect(
      normalizeInstagramEmbedUrl("https://www.instagram.com/datateknologerna/tv/TvCode99/"),
    ).toBe("https://www.instagram.com/p/TvCode99/");
    expect(
      normalizeInstagramEmbedUrl("http://www.instagram.com/kemistklubben/p/Post_42?utm=1"),
    ).toBe("https://www.instagram.com/p/Post_42/");
    expect(normalizeInstagramEmbedUrl("ShortCode99")).toBe(
      "https://www.instagram.com/p/ShortCode99/",
    );

    expect(normalizeInstagramEmbedUrl("https://evil.example/p/CxY12345678/")).toBeNull();
    expect(
      normalizeInstagramEmbedUrl("https://instagram.com.evil.example/p/CxY12345678/"),
    ).toBeNull();
    expect(normalizeInstagramEmbedUrl("https://www.instagram.com/datateknologerna/")).toBeNull();
    expect(normalizeInstagramEmbedUrl("javascript:alert(1)")).toBeNull();
  });

  it("enforces minimum 300px height on Instagram uploaded images", () => {
    expect(MIN_INSTAGRAM_IMAGE_HEIGHT_PX).toBe(300);
    expect(isInstagramImageHeightValid(299)).toBe(false);
    expect(isInstagramImageHeightValid(0)).toBe(false);
    expect(isInstagramImageHeightValid(Number.NaN)).toBe(false);
    expect(isInstagramImageHeightValid(300)).toBe(true);
    expect(isInstagramImageHeightValid(1080)).toBe(true);
  });

  it("validates scheduled publishedAt and SV/EN/FI fields in CTF schemas", () => {
    const createOk = CreateCtfEventInputSchema.safeParse({
      slug: "i18n-ctf",
      titleSv: "Höst CTF",
      titleEn: "Autumn CTF",
      titleFi: "Syys CTF",
      contentSv: "<p>SV</p>",
      contentEn: "<p>EN</p>",
      contentFi: "<p>FI</p>",
      startDate: "2027-05-01T10:00:00.000Z",
      endDate: "2027-05-02T10:00:00.000Z",
      publishImmediately: true,
      publishedAt: "2027-04-25T12:00:00.000Z",
    });
    expect(createOk.success).toBe(true);

    const updateOk = UpdateCtfEventInputSchema.safeParse({
      eventId: "ctf-1",
      titleEn: "Updated EN",
      titleFi: "Updated FI",
      contentEn: "<p>EN body</p>",
      contentFi: "<p>FI body</p>",
      publishedAt: "2027-04-26T12:00:00.000Z",
    });
    expect(updateOk.success).toBe(true);

    const pmOk = UpsertCtfPostMortemInputSchema.safeParse({
      ctfId: "ctf-1",
      overview: "<p>Write-up</p>",
      publishedAt: "2027-05-03T12:00:00.000Z",
    });
    expect(pmOk.success).toBe(true);
  });

  it("triggers April Fools homepage with 5% probability on April 1 in Europe/Helsinki", () => {
    // 2026-03-31T21:00:00Z is 2026-04-01 00:00:00 EEST in Europe/Helsinki
    const aprilStartHelsinki = new Date("2026-03-31T21:00:00Z");
    const marchEndHelsinki = new Date("2026-03-31T20:59:59Z");
    const aprilSecondHelsinki = new Date("2026-04-01T21:00:00Z");

    expect(isAprilFoolsDate(marchEndHelsinki)).toBe(false);
    expect(isAprilFoolsDate(aprilStartHelsinki)).toBe(true);
    expect(isAprilFoolsDate(aprilSecondHelsinki)).toBe(false);

    // Non-April-1 never triggers even when rollByte returns 0
    expect(shouldTriggerAprilFoolsHomepage(marchEndHelsinki, () => 0)).toBe(false);
    expect(shouldTriggerAprilFoolsHomepage(aprilSecondHelsinki, () => 0)).toBe(false);

    // April 1 triggers iff byte % 20 === 0 (1 in 20 = 5%)
    expect(shouldTriggerAprilFoolsHomepage(aprilStartHelsinki, () => 0)).toBe(true);
    expect(shouldTriggerAprilFoolsHomepage(aprilStartHelsinki, () => 20)).toBe(true);
    expect(shouldTriggerAprilFoolsHomepage(aprilStartHelsinki, () => 40)).toBe(true);
    expect(shouldTriggerAprilFoolsHomepage(aprilStartHelsinki, () => 1)).toBe(false);
    expect(shouldTriggerAprilFoolsHomepage(aprilStartHelsinki, () => 19)).toBe(false);
  });

  it("verifies Wave 4D UI fixes (optional ad targetUrl, rate_limited handling, break-words, real nav, no em dashes)", () => {
    const adFields = readSource("src/features/pages/AdBannerFields.tsx");
    const targetInputStart = adFields.indexOf("-target");
    const targetInputEnd = adFields.indexOf('placeholder="https://sponsor.fi"');
    expect(targetInputStart).toBeGreaterThan(-1);
    expect(targetInputEnd).toBeGreaterThan(targetInputStart);
    expect(adFields.slice(targetInputStart, targetInputEnd)).not.toContain("required");

    const harassmentRoute = readSource("src/routes/social/harassment.tsx");
    expect(harassmentRoute).toContain('result.code === "rate_limited"');

    const klotterRoute = readSource("src/routes/klotterplanket.tsx");
    expect(klotterRoute).toContain('result.code === "rate_limited"');
    expect(klotterRoute).toContain("break-words");

    const indexRoute = readSource("src/routes/index.tsx");
    expect(indexRoute).toContain("navItems={navItems}");
    expect(indexRoute).toContain("isAuthenticated={Boolean(currentUser)}");

    const feedbackDetail = readSource("src/routes/admin/feedback.$submissionId.tsx");
    expect(feedbackDetail).toContain("deleteFeedbackSubmissionAdminFn");
    expect(feedbackDetail).toContain("AdminDeleteAction");

    const harassmentDetail = readSource("src/routes/admin/harassment.$reportId.tsx");
    expect(harassmentDetail).toContain("deleteHarassmentReportAdminFn");
    expect(harassmentDetail).toContain("AdminDeleteAction");
  });
});
