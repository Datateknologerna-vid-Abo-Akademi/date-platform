import { describe, expect, it } from "vitest";
import {
  EVENT_INDEXING_GRACE_PERIOD_MS,
  isEventPastIndexingGracePeriod,
  shouldExcludeEventFromIndexing,
} from "@/features/events/display";
import { buildEventExcerpt, normalizeSafeEventRedirectLink } from "@/features/events/validation";
import { buildOgMetaTags } from "@/platform/seo/og-meta";

describe("event list helpers", () => {
  it("strips HTML tags, script/style blocks, decodes entities, and truncates to 20 words", () => {
    const html =
      "<style>.x{color:red}</style><p>V&auml;lkommen p&aring; <strong>&Aring;rsfest</strong> &amp; sitz! " +
      "Ett tv&aring; tre fyra fem sex sju &aring;tta nio tio elva tolv tretton fjorton femton sexton sjutton arton nitton tjugo.</p>" +
      "<script>alert('xss')</script>";
    const excerpt = buildEventExcerpt(html, 20);
    expect(excerpt).not.toContain("<");
    expect(excerpt).not.toContain("alert");
    expect(excerpt).not.toContain("color:red");
    expect(excerpt).toContain("Välkommen på Årsfest & sitz!");
    expect(excerpt.endsWith("...")).toBe(true);
    expect(excerpt.replace(/\.\.\.$/, "").split(/\s+/)).toHaveLength(20);
  });

  it("returns empty string for empty or nullish input", () => {
    expect(buildEventExcerpt(null)).toBe("");
    expect(buildEventExcerpt(undefined)).toBe("");
    expect(buildEventExcerpt("<p>   </p>")).toBe("");
  });

  it("allows http(s) and root-relative redirect links and rejects unsafe schemes", () => {
    expect(normalizeSafeEventRedirectLink("https://datateknologerna.org/arsfest")).toBe(
      "https://datateknologerna.org/arsfest",
    );
    expect(normalizeSafeEventRedirectLink("/pages/arsfest")).toBe("/pages/arsfest");
    expect(normalizeSafeEventRedirectLink("javascript:alert(1)")).toBeNull();
    expect(normalizeSafeEventRedirectLink("//evil.example/phish")).toBeNull();
    expect(normalizeSafeEventRedirectLink("   ")).toBeNull();
  });
});

describe("archived event noindex helpers", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const MINUTE_MS = 60 * 1000;
  const now = new Date("2026-10-15T12:00:00Z");

  it("keeps future events and events inside the 7-day grace period indexable", () => {
    const futureEnd = new Date(now.getTime() + 3 * DAY_MS);
    const recentEnd = new Date(now.getTime() - 6 * DAY_MS);
    const justInsideBoundary = new Date(now.getTime() - EVENT_INDEXING_GRACE_PERIOD_MS + MINUTE_MS);
    const exactBoundary = new Date(now.getTime() - EVENT_INDEXING_GRACE_PERIOD_MS);

    expect(isEventPastIndexingGracePeriod(futureEnd, now)).toBe(false);
    expect(isEventPastIndexingGracePeriod(recentEnd, now)).toBe(false);
    expect(isEventPastIndexingGracePeriod(justInsideBoundary, now)).toBe(false);
    expect(isEventPastIndexingGracePeriod(exactBoundary, now)).toBe(false);

    expect(shouldExcludeEventFromIndexing(futureEnd, { inPastEventList: false, now })).toBe(false);
    expect(shouldExcludeEventFromIndexing(recentEnd, { inPastEventList: false, now })).toBe(false);
    expect(
      shouldExcludeEventFromIndexing(justInsideBoundary, { inPastEventList: false, now }),
    ).toBe(false);
    expect(shouldExcludeEventFromIndexing(exactBoundary, { inPastEventList: false, now })).toBe(
      false,
    );
  });

  it("marks events ended more than 7 days ago as noindex unless they are in the past-events list", () => {
    const justOutsideBoundary = new Date(
      now.getTime() - EVENT_INDEXING_GRACE_PERIOD_MS - MINUTE_MS,
    );
    const oldEnd = new Date(now.getTime() - 30 * DAY_MS);

    expect(isEventPastIndexingGracePeriod(justOutsideBoundary, now)).toBe(true);
    expect(isEventPastIndexingGracePeriod(oldEnd.toISOString(), now)).toBe(true);
    expect(isEventPastIndexingGracePeriod("not-a-date", now)).toBe(false);

    expect(
      shouldExcludeEventFromIndexing(justOutsideBoundary, { inPastEventList: false, now }),
    ).toBe(true);
    expect(shouldExcludeEventFromIndexing(oldEnd, { inPastEventList: false, now })).toBe(true);
    expect(shouldExcludeEventFromIndexing(oldEnd, { inPastEventList: true, now })).toBe(false);
  });

  it("emits robots noindex meta tag only when requested in buildOgMetaTags", () => {
    const indexedTags = buildOgMetaTags({
      title: "Upcoming Sitz",
      siteName: "DaTe",
      type: "article",
    });
    expect(indexedTags.find((tag) => "name" in tag && tag.name === "robots")).toBeUndefined();

    const noindexTags = buildOgMetaTags({
      title: "Archived Sitz",
      siteName: "DaTe",
      type: "article",
      robots: "noindex",
    });
    expect(noindexTags).toContainEqual({ name: "robots", content: "noindex" });
  });
});
