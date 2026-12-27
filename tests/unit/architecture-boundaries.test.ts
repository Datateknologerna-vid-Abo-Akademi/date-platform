import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ASSOCIATIONS_DIR = path.join(ROOT, "associations");
const PLATFORM_DIR = path.join(ROOT, "src/platform");
const FEATURES_DIR = path.join(ROOT, "src/features");

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

function toPosixRelative(filePath: string): string {
  return path.relative(ROOT, filePath).split(path.sep).join("/");
}

/**
 * Platform files allowed to import feature Drizzle schemas directly.
 * Everything else in `src/platform/` must stay feature-agnostic (or go through
 * feature entrypoints such as `jobs.ts`).
 */
const ALLOWED_PLATFORM_FEATURE_SCHEMA_IMPORTS = new Set([
  "src/platform/database/schema.ts", // Drizzle schema composition root
  "src/platform/auth/session.ts", // Core member profile & subscription state on session
  "src/platform/auth/session-preload.ts", // Single-batch fast-path actor & rate-limit preloads
  "src/platform/permissions/services/audit.ts", // Actor-scoped member audit log filtering
  "src/platform/permissions/services/groups.ts", // Core member group membership & lifetime scope
  "src/platform/permissions/services/guards.ts", // Core member scope checks
  "src/platform/seo/crawl.ts", // Read-only sitemap query hub
  "src/platform/jobs/scheduled.ts", // Scheduled expired token cleanup
]);

/**
 * Cross-cutting read models allowed to import multiple feature schemas for
 * read-only queries (never direct mutations).
 */
const READ_MODEL_FILE_PATTERNS = [
  /^src\/features\/admin-overview\/service\.ts$/,
  /^src\/features\/agentaccess\/services\/mcp\/[^/]+\.ts$/,
  /^src\/features\/agentaccess\/services\/tokens\.ts$/,
];

/**
 * Tightly coupled domain pairs allowed to import each other's Drizzle schemas
 * for foreign-key definitions or read joins.
 */
const ALLOWED_DOMAIN_PAIR_SCHEMA_IMPORTS: Readonly<Record<string, readonly string[]>> = {
  attendance: ["polls"],
  billing: ["events"],
  events: ["attendance", "billing"],
  polls: ["attendance"],
  publications: ["members"],
};

/**
 * Explicit allowlist for atomic D1 batch cleanup across tightly coupled tables
 * where D1 lacks cross-service interactive transactions.
 */
const ALLOWED_FOREIGN_TABLE_MUTATIONS = new Set([
  "src/features/events/services/administration.ts->billing:eventInvoices",
  "src/features/events/services/attendees.ts->billing:eventInvoices",
]);

const FEATURE_SCHEMA_IMPORT_RE =
  /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']@\/features\/([^/]+)\/schema["']/g;

describe("architecture import boundaries", () => {
  it("keeps associations/ free of imports from src/", () => {
    const violations: string[] = [];
    for (const file of walkTsFiles(ASSOCIATIONS_DIR)) {
      const content = fs.readFileSync(file, "utf8");
      if (/from\s+["'](@\/|\.\.\/src\/)/.test(content)) {
        violations.push(toPosixRelative(file));
      }
    }
    expect(violations).toEqual([]);
  });

  it("restricts src/platform/ feature schema imports to reviewed composition roots", () => {
    const violations: string[] = [];
    for (const file of walkTsFiles(PLATFORM_DIR)) {
      const rel = toPosixRelative(file);
      const content = fs.readFileSync(file, "utf8");
      const hasFeatureSchemaImport =
        /(?:import|export)\s+[^;\n]*from\s+["']@\/features\/[^/]+\/schema["']/.test(content);
      if (hasFeatureSchemaImport && !ALLOWED_PLATFORM_FEATURE_SCHEMA_IMPORTS.has(rel)) {
        violations.push(rel);
      }
    }
    expect(violations.sort()).toEqual([]);
  });

  it("enforces reviewed cross-feature schema imports and forbids unapproved foreign table mutations", () => {
    const unapprovedImports: string[] = [];
    const unapprovedMutations: string[] = [];

    for (const file of walkTsFiles(FEATURES_DIR)) {
      const rel = toPosixRelative(file);
      const owner = rel.split("/")[2];
      if (!owner) continue;

      const content = fs.readFileSync(file, "utf8");
      const isReadModel = READ_MODEL_FILE_PATTERNS.some((pattern) => pattern.test(rel));

      for (const match of content.matchAll(FEATURE_SCHEMA_IMPORT_RE)) {
        const rawSpecifiers = match[1] ?? "";
        const target = match[2] ?? "";
        if (!target || target === owner) continue;

        const allowedTargets = ALLOWED_DOMAIN_PAIR_SCHEMA_IMPORTS[owner] ?? [];
        if (!isReadModel && !allowedTargets.includes(target)) {
          unapprovedImports.push(`${rel} -> ${target}`);
        }

        const importedNames = rawSpecifiers
          .split(",")
          .map((part) =>
            part
              .trim()
              .replace(/^type\s+/, "")
              .split(/\s+as\s+/)
              .pop()
              ?.trim(),
          )
          .filter((name): name is string => Boolean(name));

        for (const tableName of importedNames) {
          const mutationRe = new RegExp(`\\.(insert|update|delete)\\(\\s*${tableName}\\b`);
          if (mutationRe.test(content)) {
            const key = `${rel}->${target}:${tableName}`;
            if (!ALLOWED_FOREIGN_TABLE_MUTATIONS.has(key)) {
              unapprovedMutations.push(key);
            }
          }
        }
      }
    }

    expect(unapprovedImports.sort()).toEqual([]);
    expect(unapprovedMutations.sort()).toEqual([]);
  });

  it("keeps feature manifests pure metadata free of schema, service, or UI imports", () => {
    const violations: string[] = [];
    for (const file of walkTsFiles(FEATURES_DIR)) {
      const rel = toPosixRelative(file);
      if (!/^src\/features\/[^/]+\/feature\.ts$/.test(rel)) continue;
      const content = fs.readFileSync(file, "utf8");
      for (const match of content.matchAll(/from\s+["']([^"']+)["']/g)) {
        const spec = match[1] ?? "";
        const allowed =
          spec === "@/features/manifest" ||
          spec === "@associations/schema" ||
          spec === "@/platform/permissions/types";
        if (!allowed) {
          violations.push(`${rel} -> ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
