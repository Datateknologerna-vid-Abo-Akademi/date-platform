import { describe, expect, it } from "vitest";
import { sanitizeRichHtml } from "@/platform/security/sanitize-html";

describe("sanitizeRichHtml", () => {
  it("preserves safe CKEditor/Django HTML formatting, links, tables, and images", () => {
    const input =
      '<h2>Welcome</h2><p>Hello <strong>members</strong>! Visit <a href="https://datateknologerna.org" target="_blank">DaTe</a>.</p><ul><li>Item 1</li><li>Item 2</li></ul><img src="https://example.org/banner.jpg" alt="Banner">';
    const out = sanitizeRichHtml(input);
    expect(out).toContain("<h2>Welcome</h2>");
    expect(out).toContain("<strong>members</strong>");
    expect(out).toContain('href="https://datateknologerna.org"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain("<ul><li>Item 1</li><li>Item 2</li></ul>");
    expect(out).toContain(
      '<img src="https://example.org/banner.jpg" alt="Banner" loading="lazy" />',
    );
  });

  it("strips scripts, iframes, inline event handlers, and javascript URLs", () => {
    const input =
      '<p onclick="alert(1)">Hi</p><script>alert("xss")</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(1)">Bad</a><a href="java&#x09;script:alert(2)">Obfuscated</a><img src="javascript:alert(3)" onerror="alert(4)">';
    const out = sanitizeRichHtml(input);
    expect(out).not.toContain("script");
    expect(out).not.toContain("iframe");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("javascript:");
    expect(out).toContain("<p>Hi</p>");
    expect(out).toContain("<a>Bad</a>");
    expect(out).toContain("<a>Obfuscated</a>");
  });

  it("converts plain text without HTML tags into safe escaped paragraphs", () => {
    const out = sanitizeRichHtml("Line one\nLine two\n\nSecond <paragraph> & more");
    expect(out).toBe("<p>Line one<br />Line two</p>\n<p>Second &lt;paragraph&gt; &amp; more</p>");
  });

  it("converges idempotently on entities and special characters in HTML attributes", () => {
    const queryLink = sanitizeRichHtml(
      '<p><a href="https://example.org/events?a=1&b=2&c=3">Register</a></p>',
    );
    expect(queryLink).toBe(
      '<p><a href="https://example.org/events?a=1&amp;b=2&amp;c=3">Register</a></p>',
    );
    expect(sanitizeRichHtml(queryLink)).toBe(queryLink);

    const escapedAttrs = sanitizeRichHtml(
      '<p><img src="https://example.org/pic.jpg?w=800&amp;h=600" alt="A &amp; B: 1 &lt; 2 &gt; 0 &quot;ok&quot;"></p>',
    );
    expect(escapedAttrs).toBe(
      '<p><img src="https://example.org/pic.jpg?w=800&amp;h=600" alt="A &amp; B: 1 &lt; 2 &gt; 0 &quot;ok&quot;" loading="lazy" /></p>',
    );
    expect(sanitizeRichHtml(escapedAttrs)).toBe(escapedAttrs);

    const rawLessThanAttr = sanitizeRichHtml(
      '<p><img src="https://example.org/a.jpg" alt="1 < 2"></p>',
    );
    expect(rawLessThanAttr).toBe(
      '<p><img src="https://example.org/a.jpg" alt="1 &lt; 2" loading="lazy" /></p>',
    );
  });

  it("blocks HTML5 named entity scheme smuggling and tag reassembly attacks", () => {
    const attacks = [
      '<p><a href="javascript&colon;alert(1)">Named colon</a></p>',
      '<p><a href="java&tab;script&colon;alert(1)">Named tab</a></p>',
      '<p><a href="java&newline;script&colon;alert(1)">Named newline</a></p>',
      '<p><a href="java&nbsp;script&colon;alert(1)">Named nbsp</a></p>',
      '<p><a href="&sol;&sol;evil.example/x">Protocol relative</a></p>',
      '<p><a href="&sol;&bsol;evil.example/x">Backslash relative</a></p>',
      "<p><img/src=x/onerror=alert(1)></p>",
      "<p><<x>script>alert(1)</<x>script></p>",
    ];
    for (const payload of attacks) {
      const out = sanitizeRichHtml(payload);
      expect(out).not.toContain("href=");
      expect(out).not.toMatch(/\sonerror\s*=/i);
      expect(out).not.toContain("alert(");
      expect(out).not.toContain("<script");
      expect(out).not.toContain("evil.example");
    }
  });
});
