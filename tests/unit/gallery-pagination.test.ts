import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { m } from "@/paraglide/messages";

const ROOT = path.resolve(import.meta.dirname, "../..");

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

describe("Gallery index infinite-scroll and server slicing invariants", () => {
  it("uses server-side year filtering with page 1 SSR load and client infinite scroll (no ?page= route search)", () => {
    const galleryIndex = readSource("src/routes/gallery/index.tsx");

    expect(galleryIndex).toContain(
      "validateSearch: (search: Record<string, unknown>): { year?: number }",
    );
    expect(galleryIndex).toContain("loaderDeps: ({ search }) => ({ year: search.year })");
    expect(galleryIndex).toContain("data: { year: deps.year, page: 1 }");
    expect(galleryIndex).toContain("new IntersectionObserver(");
    expect(galleryIndex).toContain('rootMargin: "300px"');
    expect(galleryIndex).toContain("m.common_load_more(");
    expect(m.common_load_more({}, { locale: "en" })).toBe("Load more");
    expect(m.common_load_more({}, { locale: "sv" })).toBe("Ladda fler");
    expect(m.common_load_more({}, { locale: "fi" })).toBe("Lataa lisää");
    expect(galleryIndex).toContain('loading="lazy"');
    expect(galleryIndex).toContain('decoding="async"');
    expect(galleryIndex).not.toContain("search.page");
  });

  it("passes request waitUntil into loadAssociationLunchMenu from the homepage loader", () => {
    const eventsServerFns = readSource("src/features/events/server-fns.ts");
    expect(eventsServerFns).toContain("loadAssociationLunchMenu(env, association, locale, {");
    expect(eventsServerFns).toContain("waitUntil: getRequestWaitUntil()");
  });
});
