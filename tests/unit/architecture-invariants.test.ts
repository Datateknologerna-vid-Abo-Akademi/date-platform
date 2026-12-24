import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_DIR = path.join(ROOT, "src");

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "paraglide") continue;
      results.push(...walkSourceFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

function relativeToRoot(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

// Static SVG marks are server-owned assets, not user or editor content. Every
// other raw HTML sink must go through sanitizeRichHtml/RichHtmlContent.
const RAW_HTML_SINK_ALLOWLIST = new Set([
  "src/components/content/RichHtmlContent.tsx",
  "src/components/heroes/AssociationHero.tsx",
]);

const ALWAYS_REMOUNT_DYNAMIC_ROUTES = new Set([
  "src/routes/events/$slug/index.tsx",
  "src/routes/events/$slug/change/index.tsx",
  "src/routes/events/$slug/change/$token.tsx",
  "src/routes/booking/$roomId.tsx",
  "src/routes/polls/$pollId.tsx",
  "src/routes/ctf/$slug/$flagSlug.tsx",
  "src/routes/alumni/update/$token.tsx",
  "src/routes/archive/exams/$slug.tsx",
  "src/routes/archive/exams/upload.$slug.tsx",
]);

// Reviewed files where decodeURIComponent is wrapped in try/catch.
const SAFE_DECODE_URI_COMPONENT_FILES = new Set([
  "src/api/app.ts",
  "src/api/routes/agentaccess.ts",
  "src/features/events/room.do.ts",
  "src/features/lucia/service.ts",
  "src/features/pages/validation.ts",
  "src/platform/cache/index.ts",
  "src/platform/routing/legacy-redirects.ts",
  "src/platform/routing/probes.ts",
  "src/platform/security/cookies.ts",
  "src/routes/admin/route.tsx",
  "src/server.ts",
]);

describe("Project architecture invariants", () => {
  const sources = walkSourceFiles(SRC_DIR).map((file) => ({
    file: relativeToRoot(file),
    content: fs.readFileSync(file, "utf8"),
  }));

  it("remounts dynamic detail routes when route params change so form state cannot go stale", () => {
    const dynamicRoutes = sources.filter(({ file, content }) => {
      const isAdminDynamic =
        file.startsWith("src/routes/admin/") && /createFileRoute\("[^"]*\$[^"]*"\)/.test(content);
      return isAdminDynamic || ALWAYS_REMOUNT_DYNAMIC_ROUTES.has(file);
    });

    expect(dynamicRoutes.length).toBeGreaterThanOrEqual(20);
    const violations = dynamicRoutes
      .filter(({ content }) => !content.includes("remountDeps"))
      .map(({ file }) => file);

    expect(violations).toEqual([]);
  });

  it("keeps raw HTML rendering behind the sanitizer or a reviewed static SVG component", () => {
    const sinks = sources
      .filter(({ content }) => content.includes("dangerouslySetInnerHTML"))
      .map(({ file }) => file);

    expect(sinks.filter((file) => !RAW_HTML_SINK_ALLOWLIST.has(file))).toEqual([]);
    expect(sinks).toEqual(expect.arrayContaining([...RAW_HTML_SINK_ALLOWLIST]));

    const domHtmlSinkPattern = /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(|\bsrcDoc\s*=/;
    const domSinks = sources
      .filter(({ content }) => domHtmlSinkPattern.test(content))
      .map(({ file }) => file);
    expect(domSinks).toEqual([]);

    const richHtml = sources.find(
      ({ file }) => file === "src/components/content/RichHtmlContent.tsx",
    );
    expect(richHtml?.content).toContain("sanitizeRichHtml");
    expect(richHtml?.content).toContain("dangerouslySetInnerHTML={{ __html: sanitized }}");
  });

  it("keeps decodeURIComponent inside reviewed try/catch wrappers", () => {
    const decodeFiles = sources
      .filter(({ content }) => /\bdecodeURIComponent\s*\(/.test(content))
      .map(({ file }) => file);

    expect(decodeFiles.filter((file) => !SAFE_DECODE_URI_COMPONENT_FILES.has(file))).toEqual([]);
  });

  it("does not parse Helsinki admin datetime form inputs with browser-local new Date(...).toISOString()", () => {
    const localFormParsePattern =
      /new Date\(\s*(?:draft|form|value|raw|startsAt|endsAt|startDate|endDate|solvedAt|publishedAt)\b[^)]*\)\.toISOString\(\)/;
    const violations = sources
      .filter(
        ({ file, content }) =>
          file !== "src/components/admin/admin-format.ts" &&
          content.includes("toAdminDateTimeInput") &&
          localFormParsePattern.test(content),
      )
      .map(({ file }) => file);

    expect(violations).toEqual([]);
  });

  it("requires an explicit prefix argument for isSafeStorageKey calls in feature server-fns and services", () => {
    const singleArgCallPattern = /\bisSafeStorageKey\(\s*[^,)]+\s*\)/;
    const violations = sources
      .filter(
        ({ file, content }) =>
          file.startsWith("src/features/") &&
          (file.endsWith("server-fns.ts") ||
            file.endsWith("service.ts") ||
            file.includes("/services/")) &&
          singleArgCallPattern.test(content),
      )
      .map(({ file }) => file);

    expect(violations).toEqual([]);
  });

  it("defines per-route head metadata on every public route", () => {
    const publicRoutes = sources.filter(
      ({ file, content }) =>
        file.startsWith("src/routes/") &&
        !file.startsWith("src/routes/admin/") &&
        !file.startsWith("src/routes/api/") &&
        file !== "src/routes/__root.tsx" &&
        content.includes("createFileRoute("),
    );

    expect(publicRoutes.length).toBeGreaterThanOrEqual(50);
    const violations = publicRoutes
      .filter(({ content }) => !/\bhead\s*:/.test(content))
      .map(({ file }) => file);

    expect(violations).toEqual([]);
  });
});
