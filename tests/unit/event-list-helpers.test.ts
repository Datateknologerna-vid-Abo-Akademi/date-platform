import { describe, expect, it } from "vitest";
import { buildEventExcerpt, normalizeSafeEventRedirectLink } from "@/features/events/validation";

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
