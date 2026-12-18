import { describe, expect, it } from "vitest";
import { detectSeasonalTheme } from "@/components/events/SeasonalEventShell";
import { isSafeOauthRedirectUri } from "@/features/agentaccess/policy";
import { renderMarkdownToHtml } from "@/platform/security/render-markdown";

describe("renderMarkdownToHtml", () => {
  it("renders headings, paragraphs, lists, links, and escapes raw HTML", () => {
    const md = [
      "# Jämlikhetsplan",
      "",
      "Detta är **viktigt** och *aktuellt* med `kod` och <script>alert(1)</script>.",
      "",
      "- Punkt 1",
      "- [GitHub](https://github.com/Datateknologerna-vid-Abo-Akademi/styrdocs)",
      "",
      "> Citat här",
    ].join("\n");

    const html = renderMarkdownToHtml(md);
    expect(html).toContain("<h1>Jämlikhetsplan</h1>");
    expect(html).toContain("<strong>viktigt</strong>");
    expect(html).toContain("<em>aktuellt</em>");
    expect(html).toContain("<code>kod</code>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain(
      '<ul><li>Punkt 1</li><li><a href="https://github.com/Datateknologerna-vid-Abo-Akademi/styrdocs"',
    );
    expect(html).toContain("<blockquote><p>Citat här</p></blockquote>");
  });

  it("renders inline code inside markdown links and resists literal placeholder collisions", () => {
    const html = renderMarkdownToHtml(
      "Use [`code` and **bold**](https://example.com/docs) with literal @@MDTOKEN:0@@.",
    );
    expect(html).toContain(
      '<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer"><code>code</code> and <strong>bold</strong></a>',
    );
    expect(html).toContain("@@MDTOKEN:0@@");
  });
});

describe("detectSeasonalTheme", () => {
  it("prefers explicit theme query, then event template, then tight title/slug fallback", () => {
    expect(detectSeasonalTheme("random-slug", undefined, "events/arsfest.html", "Gala")).toBe(
      "arsfest",
    );
    expect(detectSeasonalTheme("random-slug", undefined, "events/baal_detail.html", "Ball")).toBe(
      "baal",
    );
    expect(detectSeasonalTheme("random-slug", undefined, "events/kk100_detail.html", "KK")).toBe(
      "kk100",
    );
    expect(detectSeasonalTheme("random-slug", undefined, "events/tomtejakt.html", "Hunt")).toBe(
      "tomtejakt",
    );
    expect(detectSeasonalTheme("random-slug", undefined, "events/wappmiddag.html", "Dinner")).toBe(
      "wappmiddag",
    );
    expect(detectSeasonalTheme("regular-event", undefined, null, "Årsfest 2027")).toBe("arsfest");
    expect(detectSeasonalTheme("regular-event", "tomtejakt", "events/arsfest.html")).toBe(
      "tomtejakt",
    );
    expect(
      detectSeasonalTheme("arsfest-2027", undefined, "events/wappmiddag.html", "Årsfest"),
    ).toBe("wappmiddag");
    expect(detectSeasonalTheme("infor-arsfesten", undefined, null, "Inför årsfesten")).toBe(
      "default",
    );
    expect(detectSeasonalTheme("random-baal", undefined, null, "Snack om baal")).toBe("default");
    expect(detectSeasonalTheme("regular-event", undefined, null, "Weekly Coffee")).toBe("default");
  });
});

describe("isSafeOauthRedirectUri", () => {
  it("allows https and localhost loopback URIs while rejecting unsafe schemes and fragments", () => {
    expect(isSafeOauthRedirectUri("https://client.example.org/callback")).toBe(true);
    expect(isSafeOauthRedirectUri("http://localhost:8788/callback")).toBe(true);
    expect(isSafeOauthRedirectUri("http://127.0.0.1:8788/callback")).toBe(true);
    expect(isSafeOauthRedirectUri("http://evil.example.org/callback")).toBe(false);
    expect(isSafeOauthRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isSafeOauthRedirectUri("https://client.example.org/callback#frag")).toBe(false);
  });
});
