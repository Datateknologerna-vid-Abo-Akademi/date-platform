import { describe, expect, it } from "vitest";
import { buildPaginationTokens } from "@/components/ui/pagination";
import { sanitizeRichHtml } from "@/platform/security/sanitize-html";

describe("CKEditor rich HTML sanitization", () => {
  it("preserves safe CKEditor classes, inline alignments, resized figures, and colgroups", () => {
    const html = `
      <p style="text-align:center;">Centered text with <span class="text-big" style="color:#d4af37;">gold</span></p>
      <figure class="image image_resized image-style-side" style="width:45%;">
        <img src="https://media.example.org/pic.jpg" alt="Photo" style="aspect-ratio:16/9;" />
        <figcaption>Caption</figcaption>
      </figure>
      <figure class="table" style="width:80%;">
        <table class="ck-table-resized">
          <colgroup><col style="width:40%;" /><col style="width:60%;" /></colgroup>
          <tbody><tr><td>A</td><td>B</td></tr></tbody>
        </table>
      </figure>
    `;
    const out = sanitizeRichHtml(html);
    expect(out).toContain('style="text-align: center;"');
    expect(out).toContain('class="text-big"');
    expect(out).toContain('style="color: #d4af37;"');
    expect(out).toContain('class="image image_resized image-style-side"');
    expect(out).toContain('style="width: 45%;"');
    expect(out).toContain('style="aspect-ratio: 16/9;"');
    expect(out).toContain("<colgroup>");
    expect(out).toContain('class="ck-table-resized"');
  });

  it("strips unsafe CSS expressions, url() payloads, arbitrary classes, and event handlers", () => {
    const html = `
      <p class="evil-class text-small" style="background:url(javascript:alert(1)); text-align:center;" onclick="alert(1)">Hello</p>
      <div style="width:expression(alert(1)); position:fixed; top:0;">Bad</div>
      <span style="color:red; background-image:url('https://evil.test/x');">Styled</span>
    `;
    const out = sanitizeRichHtml(html);
    expect(out).not.toContain("evil-class");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("expression(");
    expect(out).not.toContain("position:");
    expect(out).not.toContain("background-image");
    expect(out).not.toContain("onclick");
    expect(out).toContain('class="text-small"');
    expect(out).toContain('style="color: red;"');
  });
});

describe("buildPaginationTokens", () => {
  it("returns empty array for single page", () => {
    expect(buildPaginationTokens(1, 1)).toEqual([]);
  });

  it("lists all pages when total pages is small", () => {
    expect(buildPaginationTokens(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it("inserts ellipses cleanly for large page counts", () => {
    expect(buildPaginationTokens(1, 10)).toEqual([1, 2, 3, "ellipsis-right", 10]);
    expect(buildPaginationTokens(5, 10)).toEqual([
      1,
      "ellipsis-left",
      3,
      4,
      5,
      6,
      7,
      "ellipsis-right",
      10,
    ]);
    expect(buildPaginationTokens(10, 10)).toEqual([1, "ellipsis-left", 8, 9, 10]);
  });
});
