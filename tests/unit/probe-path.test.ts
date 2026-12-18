import { describe, expect, it } from "vitest";
import { isObviousProbePath } from "@/platform/routing/probes";

describe("obvious scanner probe paths", () => {
  it("detects dotfiles, scanner prefixes, and missing static files", () => {
    expect(isObviousProbePath("/.env")).toBe(true);
    expect(isObviousProbePath("/admin/.env")).toBe(true);
    expect(isObviousProbePath("/.git/config")).toBe(true);
    expect(isObviousProbePath("/xmlrpc.php")).toBe(true);
    expect(isObviousProbePath("/wp-login.php")).toBe(true);
    expect(isObviousProbePath("/phpmyadmin/index.php")).toBe(true);
    expect(isObviousProbePath("/secrets.json")).toBe(true);
    expect(isObviousProbePath("/%2eenv")).toBe(true);
  });

  it("lets legitimate public root static files reach normal static handling", () => {
    expect(isObviousProbePath("/robots.txt")).toBe(false);
    expect(isObviousProbePath("/favicon.ico")).toBe(false);
    expect(isObviousProbePath("/sitemap.xml")).toBe(false);
    expect(isObviousProbePath("/site.webmanifest")).toBe(false);
    expect(isObviousProbePath("/apple-touch-icon.png")).toBe(false);
    expect(isObviousProbePath("/associations/date/favicon.ico")).toBe(false);
    expect(isObviousProbePath("/associations/albins-angels.webp")).toBe(false);
    expect(isObviousProbePath("/.well-known/security.txt")).toBe(true);
  });

  it("keeps real application routes on the normal render path", () => {
    expect(isObviousProbePath("/")).toBe(false);
    expect(isObviousProbePath("/events")).toBe(false);
    expect(isObviousProbePath("/events/annual-ball")).toBe(false);
    expect(isObviousProbePath("/events/foo.bar")).toBe(false);
    expect(isObviousProbePath("/news/hello")).toBe(false);
    expect(isObviousProbePath("/pages/about")).toBe(false);
    expect(isObviousProbePath("/members/functionaries")).toBe(false);
    expect(isObviousProbePath("/api/v1/news")).toBe(false);
  });
});
