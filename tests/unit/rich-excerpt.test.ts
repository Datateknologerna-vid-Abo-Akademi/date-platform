import { describe, expect, it } from "vitest";
import { buildRichHtmlExcerpt } from "@/platform/security/rich-excerpt";

describe("buildRichHtmlExcerpt", () => {
  it("keeps links and decodes spacing entities", () => {
    const excerpt = buildRichHtmlExcerpt(
      '<p>Hello &nbsp; <a href="https://example.com">world</a> &lt;3</p>',
      10,
    );
    expect(excerpt.html).toContain('<a href="https://example.com">world</a>');
    expect(excerpt.html).toContain("&lt;3");
    expect(excerpt.html).not.toContain("&nbsp;");
    expect(excerpt.truncated).toBe(false);
  });

  it("truncates at a word boundary, closes open tags, and reports truncation", () => {
    expect(buildRichHtmlExcerpt("<p>one two three four five</p>", 3)).toEqual({
      html: "<p>one two three...</p>",
      truncated: true,
    });
    expect(buildRichHtmlExcerpt("<p>one <strong>two three</strong> four</p>", 2)).toEqual({
      html: "<p>one <strong>two...</strong></p>",
      truncated: true,
    });
    expect(buildRichHtmlExcerpt("<p>one <strong>two</strong> three</p>", 3)).toEqual({
      html: "<p>one <strong>two</strong> three</p>",
      truncated: false,
    });
  });

  it("strips scripts before truncating", () => {
    const excerpt = buildRichHtmlExcerpt('<p>hello</p><script>alert("x")</script><p>world</p>', 10);
    expect(excerpt).toEqual({
      html: "<p>hello</p><p>world</p>",
      truncated: false,
    });
  });

  it("wraps plain text, skips images, and handles empty input", () => {
    expect(buildRichHtmlExcerpt("hello world", 10)).toEqual({
      html: "<p>hello world</p>",
      truncated: false,
    });
    expect(
      buildRichHtmlExcerpt(
        '<p>before <img src="https://example.com/a.png" alt="x" /> after</p>',
        10,
      ),
    ).toEqual({
      html: "<p>before  after</p>",
      truncated: false,
    });
    expect(buildRichHtmlExcerpt("", 10)).toEqual({
      html: "",
      truncated: false,
    });
  });
});
