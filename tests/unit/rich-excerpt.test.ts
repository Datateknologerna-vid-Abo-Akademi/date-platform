import { describe, expect, it } from "vitest";
import { buildRichHtmlExcerpt, countRichHtmlWords } from "@/platform/security/rich-excerpt";

describe("buildRichHtmlExcerpt", () => {
  it("keeps links and decodes spacing entities", () => {
    const excerpt = buildRichHtmlExcerpt(
      '<p>Hello &nbsp; <a href="https://example.com">world</a> &lt;3</p>',
      10,
    );
    expect(excerpt).toContain('<a href="https://example.com">world</a>');
    expect(excerpt).toContain("&lt;3");
    expect(excerpt).not.toContain("&nbsp;");
  });

  it("truncates at a word boundary and closes open tags", () => {
    expect(buildRichHtmlExcerpt("<p>one two three four five</p>", 3)).toBe(
      "<p>one two three...</p>",
    );
    expect(buildRichHtmlExcerpt("<p>one <strong>two three</strong> four</p>", 2)).toBe(
      "<p>one <strong>two...</strong></p>",
    );
  });

  it("strips scripts before truncating", () => {
    const excerpt = buildRichHtmlExcerpt('<p>hello</p><script>alert("x")</script><p>world</p>', 10);
    expect(excerpt).toBe("<p>hello</p><p>world</p>");
  });

  it("wraps plain text and skips images", () => {
    expect(buildRichHtmlExcerpt("hello world", 10)).toBe("<p>hello world</p>");
    expect(
      buildRichHtmlExcerpt(
        '<p>before <img src="https://example.com/a.png" alt="x" /> after</p>',
        10,
      ),
    ).toBe("<p>before  after</p>");
  });

  it("counts words in rendered text without counting markup", () => {
    expect(countRichHtmlWords("<p>one <strong>two</strong> three</p>")).toBe(3);
    expect(countRichHtmlWords("<p>Hello&nbsp;world</p><script>alert('x')</script>")).toBe(2);
    expect(countRichHtmlWords("")).toBe(0);
  });
});
