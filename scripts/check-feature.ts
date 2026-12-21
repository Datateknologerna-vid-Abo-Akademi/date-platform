#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "..");

export type CheckStatus = "pass" | "fail" | "info";

export interface FeatureCheckItem {
  readonly id: string;
  readonly label: string;
  readonly status: CheckStatus;
  readonly detail: string;
  readonly hint?: string;
}

export interface FeatureCheckReport {
  readonly query: string;
  readonly flagKey: string;
  readonly sliceDir: string;
  readonly adminSegment: string;
  readonly checks: readonly FeatureCheckItem[];
  readonly ok: boolean;
}

interface ParsedRegistryEntry {
  readonly key: string;
  readonly kind: "app" | "behavior";
  readonly publicRoutes: readonly string[];
  readonly adminRoutes: readonly string[];
  readonly permissionPrefixes: readonly string[];
}

function toCamelCase(slug: string): string {
  return slug.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

function toKebabCase(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function readFileSafe(filePath: string): string {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
}

function extractStringArray(block: string, field: string): string[] {
  const match = new RegExp(`${field}\\s*:\\s*\\[([\\s\\S]*?)\\]`).exec(block);
  if (!match?.[1]) return [];
  return Array.from(match[1].matchAll(/["']([^"']+)["']/g), (m) => m[1] ?? "").filter(Boolean);
}

export function parseFeatureRegistry(root: string): Map<string, ParsedRegistryEntry> {
  const source = readFileSafe(path.join(root, "src/platform/feature-registry.ts"));
  const entries = new Map<string, ParsedRegistryEntry>();
  const registryStart = source.indexOf("export const FEATURE_REGISTRY");
  if (registryStart === -1) return entries;

  const body = source.slice(registryStart);
  const entryRe = /(\w+)\s*:\s*\{([\s\S]*?)\},/g;
  for (const match of body.matchAll(entryRe)) {
    const key = match[1];
    const block = match[2];
    if (!key || !block?.includes("kind:")) continue;
    const kindMatch = /kind\s*:\s*["'](app|behavior)["']/.exec(block);
    if (!kindMatch?.[1]) continue;
    entries.set(key, {
      key,
      kind: kindMatch[1] as "app" | "behavior",
      publicRoutes: extractStringArray(block, "publicRoutes"),
      adminRoutes: extractStringArray(block, "adminRoutes"),
      permissionPrefixes: extractStringArray(block, "permissionPrefixes"),
    });
  }
  return entries;
}

function parseAssociationFeatureFlags(root: string): Set<string> {
  const source = readFileSafe(path.join(root, "associations/schema.ts"));
  const match = /export const AssociationFeaturesSchema\s*=\s*z\.object\(\{([\s\S]*?)\}\);/.exec(
    source,
  );
  if (!match?.[1]) return new Set();
  const keys = new Set<string>();
  for (const line of match[1].split("\n")) {
    const keyMatch = /^\s*([a-zA-Z0-9_]+)\s*:\s*z\.boolean/.exec(line);
    if (keyMatch?.[1]) keys.add(keyMatch[1]);
  }
  return keys;
}

function findFeatureSliceDir(root: string, query: string, flagKey: string): string {
  const featuresDir = path.join(root, "src/features");
  const candidates = [query, toKebabCase(flagKey), flagKey.toLowerCase()];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(featuresDir, candidate))) {
      return candidate;
    }
  }
  // Multi-flag features like `news`, `navigation`, `ads`, `instagram` live inside `src/features/pages`
  const pagesSchema = readFileSafe(path.join(featuresDir, "pages/schema.ts"));
  if (["news", "navigation", "ads", "instagram"].includes(flagKey) && pagesSchema.length > 0) {
    return "pages";
  }
  return toKebabCase(query);
}

function collectHelpCatalogText(root: string): string {
  const helpDir = path.join(root, "src/features/admin/help");
  if (!fs.existsSync(helpDir)) {
    return readFileSafe(path.join(root, "src/features/admin/copy/guides.ts"));
  }
  return fs
    .readdirSync(helpDir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => readFileSafe(path.join(helpDir, name)))
    .join("\n");
}

function findSchemaTableNamesWithPii(schemaSource: string): string[] {
  const piiTables: string[] = [];
  const headerRe = /sqliteTable\(\s*["']([^"']+)["']\s*,\s*\{/g;
  for (const match of schemaSource.matchAll(headerRe)) {
    const tableName = match[1];
    if (!tableName || match.index === undefined) continue;
    const openBrace = match.index + match[0].length - 1;
    let depth = 0;
    let end = openBrace;
    for (let i = openBrace; i < schemaSource.length; i += 1) {
      const ch = schemaSource[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const cols = schemaSource.slice(openBrace, end + 1);
    if (/\.references\(\s*\(\)\s*=>\s*user\.id\b|["'][^"']*email[^"']*["']/.test(cols)) {
      piiTables.push(tableName);
    }
  }
  return piiTables;
}

export function checkFeatureWiring(query: string, root: string = DEFAULT_ROOT): FeatureCheckReport {
  const normalized = query.trim();
  const registry = parseFeatureRegistry(root);
  const schemaFlags = parseAssociationFeatureFlags(root);

  const camelCandidate = toCamelCase(normalized);
  let registryEntry =
    registry.get(normalized) ??
    registry.get(camelCandidate) ??
    Array.from(registry.values()).find(
      (entry) =>
        entry.adminRoutes.includes(`/admin/${normalized}`) ||
        entry.publicRoutes.includes(`/${normalized}`),
    );

  const flagKey = registryEntry?.key ?? camelCandidate;
  const sliceDir = findFeatureSliceDir(root, normalized, flagKey);
  const adminRoutePrefix = registryEntry?.adminRoutes[0] ?? `/admin/${toKebabCase(normalized)}`;
  const adminSegment = adminRoutePrefix.replace(/^\/admin\//, "");

  const checks: FeatureCheckItem[] = [];

  // 1. Association feature flag
  const hasFlag = schemaFlags.has(flagKey);
  checks.push({
    id: "feature-flag",
    label: "Association feature flag",
    status: hasFlag ? "pass" : "fail",
    detail: hasFlag
      ? `Declared "${flagKey}" in associations/schema.ts`
      : `Missing "${flagKey}" in AssociationFeaturesSchema`,
    hint: hasFlag
      ? undefined
      : `Add \`${flagKey}: z.boolean().default(false),\` to AssociationFeaturesSchema in associations/schema.ts`,
  });

  // 2. Feature registry
  if (!registryEntry) {
    registryEntry = registry.get(flagKey);
  }
  checks.push({
    id: "feature-registry",
    label: "Feature registry",
    status: registryEntry ? "pass" : "fail",
    detail: registryEntry
      ? `Registered (${registryEntry.kind}) with adminRoutes=${JSON.stringify(registryEntry.adminRoutes)} permissionPrefixes=${JSON.stringify(registryEntry.permissionPrefixes)}`
      : `Missing "${flagKey}" in src/platform/feature-registry.ts`,
    hint: registryEntry
      ? undefined
      : `Add a FEATURE_REGISTRY entry for "${flagKey}" in src/platform/feature-registry.ts`,
  });

  // Behavior-only or public-only flags do not require slice/admin wiring
  const isBehaviorOnly = registryEntry?.kind === "behavior";
  const expectsAdmin = !isBehaviorOnly && (!registryEntry || registryEntry.adminRoutes.length > 0);
  const expectsPermissions =
    !isBehaviorOnly && (!registryEntry || registryEntry.permissionPrefixes.length > 0);

  // 3. Feature slice files
  const slicePath = path.join(root, "src/features", sliceDir);
  const hasSliceDir = fs.existsSync(slicePath);
  const hasSchema = fs.existsSync(path.join(slicePath, "schema.ts"));
  const hasService =
    fs.existsSync(path.join(slicePath, "service.ts")) ||
    fs.existsSync(path.join(slicePath, "services"));
  const hasServerFns = fs.existsSync(path.join(slicePath, "server-fns.ts"));

  if (!isBehaviorOnly && (hasSliceDir || expectsAdmin)) {
    const missingFiles: string[] = [];
    if (!hasSchema) missingFiles.push("schema.ts");
    if (!hasService) missingFiles.push("service.ts (or services/)");
    if (!hasServerFns) missingFiles.push("server-fns.ts");
    checks.push({
      id: "feature-slice",
      label: "Feature slice modules",
      status: missingFiles.length === 0 ? "pass" : "fail",
      detail:
        missingFiles.length === 0
          ? `Found schema, service, and server-fns in src/features/${sliceDir}/`
          : `Missing in src/features/${sliceDir}/: ${missingFiles.join(", ")}`,
      hint:
        missingFiles.length === 0
          ? undefined
          : `Run \`pnpm scaffold:feature -- --name ${toKebabCase(normalized)} --dry-run\` or add the missing files in src/features/${sliceDir}/`,
    });
  }

  // 4. Database schema barrel export
  if (hasSchema) {
    const dbSchemaSource = readFileSafe(path.join(root, "src/platform/database/schema.ts"));
    const exportPattern = new RegExp(
      `export\\s+\\*\\s+from\\s+["']@/features/${sliceDir}/schema["']`,
    );
    const isExported = exportPattern.test(dbSchemaSource);
    checks.push({
      id: "db-schema-export",
      label: "Database schema re-export",
      status: isExported ? "pass" : "fail",
      detail: isExported
        ? `Re-exported from src/platform/database/schema.ts`
        : `Not re-exported in src/platform/database/schema.ts`,
      hint: isExported
        ? undefined
        : `Add \`export * from "@/features/${sliceDir}/schema";\` to src/platform/database/schema.ts and run \`pnpm db:generate\``,
    });
  }

  // 5. Permissions catalogue
  if (expectsPermissions) {
    const catalogueSource = readFileSafe(path.join(root, "src/platform/permissions/catalogue.ts"));
    const prefixes = registryEntry?.permissionPrefixes ?? [`${flagKey.replace(/-/g, "_")}.`];
    const missingPrefixes = prefixes.filter((prefix) => {
      const area = prefix.split(".")[0] ?? "";
      return (
        !new RegExp(`area\\s*:\\s*["']${area}["']`).test(catalogueSource) &&
        !catalogueSource.includes(`"${prefix}`)
      );
    });
    checks.push({
      id: "permissions",
      label: "Permissions catalogue",
      status: missingPrefixes.length === 0 ? "pass" : "fail",
      detail:
        missingPrefixes.length === 0
          ? `Found permission definitions for ${prefixes.join(", ")}`
          : `No permissions found in src/platform/permissions/catalogue.ts for ${missingPrefixes.join(", ")}`,
      hint:
        missingPrefixes.length === 0
          ? undefined
          : `Add \`defineResourcePermissions({ area: "${(missingPrefixes[0] ?? "").split(".")[0]}", ... })\` to src/platform/permissions/catalogue.ts`,
    });
  }

  // 6. Admin routes + remountDeps on dynamic detail routes
  if (expectsAdmin) {
    const adminRoutesDir = path.join(root, "src/routes/admin");
    const adminRouteFiles = fs.existsSync(adminRoutesDir)
      ? fs
          .readdirSync(adminRoutesDir)
          .filter(
            (file) =>
              file.endsWith(".tsx") &&
              (file === `${adminSegment}.tsx` || file.startsWith(`${adminSegment}.`)),
          )
      : [];
    const dynamicMissingRemount = adminRouteFiles.filter((file) => {
      if (!file.includes("$")) return false;
      const content = readFileSafe(path.join(adminRoutesDir, file));
      return !content.includes("remountDeps");
    });
    const ok = adminRouteFiles.length > 0 && dynamicMissingRemount.length === 0;
    checks.push({
      id: "admin-routes",
      label: "Admin routes & remountDeps",
      status: ok ? "pass" : "fail",
      detail:
        adminRouteFiles.length === 0
          ? `No routes found matching src/routes/admin/${adminSegment}.*.tsx`
          : dynamicMissingRemount.length > 0
            ? `Dynamic route(s) missing remountDeps: ${dynamicMissingRemount.join(", ")}`
            : `Found ${adminRouteFiles.length} route file(s) under src/routes/admin/${adminSegment}.*`,
      hint: ok
        ? undefined
        : adminRouteFiles.length === 0
          ? `Add routes under src/routes/admin/${adminSegment}.{tsx,index.tsx,new.tsx,$itemId.tsx}`
          : `Add \`remountDeps: ({ params }) => params\` to ${dynamicMissingRemount.join(", ")}`,
    });

    // 7. Admin sidebar nav + contextual help
    const navSource = [
      readFileSafe(path.join(root, "src/features/admin/apps.ts")),
      readFileSafe(path.join(root, "src/features/admin/nav.ts")),
    ].join("\n");
    const hasNav = navSource.includes(`"${adminRoutePrefix}"`);
    const helpSource = collectHelpCatalogText(root);
    const hasHelp = helpSource.includes(`"${adminRoutePrefix}"`);
    const navAndHelpOk = hasNav && hasHelp;
    checks.push({
      id: "admin-nav-help",
      label: "Admin sidebar & contextual help",
      status: navAndHelpOk ? "pass" : "fail",
      detail: navAndHelpOk
        ? `Registered "${adminRoutePrefix}" in admin nav and help catalog`
        : [
            !hasNav ? `missing sidebar entry for "${adminRoutePrefix}"` : null,
            !hasHelp ? `missing help guide for "${adminRoutePrefix}"` : null,
          ]
            .filter(Boolean)
            .join("; "),
      hint: navAndHelpOk
        ? undefined
        : `Register "${adminRoutePrefix}" in src/features/admin/nav.ts (or apps.ts) and src/features/admin/help/`,
    });
  }

  // 8. GDPR coverage if schema defines user.id FKs or *email* columns
  if (hasSchema) {
    const schemaSource = readFileSafe(path.join(slicePath, "schema.ts"));
    const piiTables = findSchemaTableNamesWithPii(schemaSource);
    if (piiTables.length > 0) {
      const gdprTestSource = readFileSafe(path.join(root, "tests/unit/gdpr-coverage.test.ts"));
      const missingTables = piiTables.filter(
        (table) => !new RegExp(`(?:^|\\s)["']?${table}["']?\\s*:`, "m").test(gdprTestSource),
      );
      checks.push({
        id: "gdpr-manifest",
        label: "GDPR table manifest",
        status: missingTables.length === 0 ? "pass" : "fail",
        detail:
          missingTables.length === 0
            ? `All PII-bearing tables classified (${piiTables.join(", ")})`
            : `Tables with user_id/email missing from GDPR_TABLE_MANIFEST: ${missingTables.join(", ")}`,
        hint:
          missingTables.length === 0
            ? undefined
            : `Classify ${missingTables.join(", ")} in GDPR_TABLE_MANIFEST in tests/unit/gdpr-coverage.test.ts`,
      });
    }
  }

  // 9. Informational: MCP exposure & spec doc
  const scopesSource = readFileSafe(path.join(root, "src/features/agentaccess/policy/scopes.ts"));
  const mcpStatus = new RegExp(`featureFlag\\s*:\\s*["']${flagKey}["']`).test(scopesSource)
    ? "exposed"
    : new RegExp(`["']${flagKey}["']`).test(
          scopesSource.slice(
            scopesSource.indexOf("FORBIDDEN_MCP_APPS"),
            scopesSource.indexOf("EXPOSED_APP_DEFINITIONS"),
          ),
        )
      ? "forbidden (explicitly excluded)"
      : "not exposed";
  checks.push({
    id: "mcp-exposure",
    label: "MCP agent access",
    status: "info",
    detail: `Status: ${mcpStatus}`,
  });

  const specCandidates = [
    `docs/specs/${toKebabCase(normalized)}.md`,
    `docs/specs/${sliceDir}.md`,
    `docs/specs/${flagKey}.md`,
  ];
  const foundSpec = specCandidates.find((rel) => fs.existsSync(path.join(root, rel)));
  checks.push({
    id: "spec-doc",
    label: "Feature specification",
    status: "info",
    detail: foundSpec ? `Found ${foundSpec}` : `No dedicated docs/specs/${sliceDir}.md (optional)`,
  });

  return {
    query: normalized,
    flagKey,
    sliceDir,
    adminSegment,
    checks,
    ok: checks.every((c) => c.status !== "fail"),
  };
}

export function checkAllRegisteredFeatures(root: string = DEFAULT_ROOT): FeatureCheckReport[] {
  const registry = parseFeatureRegistry(root);
  return Array.from(registry.values())
    .filter((entry) => entry.kind === "app" && entry.adminRoutes.length > 0)
    .map((entry) => checkFeatureWiring(entry.key, root));
}

function formatReport(report: FeatureCheckReport): string {
  const lines: string[] = [
    `Feature check: ${report.query} (flag=${report.flagKey}, slice=src/features/${report.sliceDir})`,
  ];
  for (const check of report.checks) {
    const badge =
      check.status === "pass" ? "[PASS]" : check.status === "fail" ? "[FAIL]" : "[INFO]";
    lines.push(`  ${badge} ${check.label}: ${check.detail}`);
    if (check.hint) {
      lines.push(`         Fix: ${check.hint}`);
    }
  }
  lines.push(report.ok ? "Result: PASS" : "Result: FAIL");
  return lines.join("\n");
}

function printUsage(): void {
  console.log(`Usage:
  pnpm check:feature <slug-or-flag>
  pnpm check:feature --all

Examples:
  pnpm check:feature ctf
  pnpm check:feature announcements
  pnpm check:feature --all`);
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);

if (isMain) {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    printUsage();
    process.exit(args.length === 0 ? 1 : 0);
  }

  if (args.includes("--all")) {
    const reports = checkAllRegisteredFeatures();
    let failedCount = 0;
    for (const report of reports) {
      const status = report.ok ? "PASS" : "FAIL";
      if (!report.ok) failedCount += 1;
      const failSummary = report.checks
        .filter((c) => c.status === "fail")
        .map((c) => c.id)
        .join(", ");
      console.log(
        `[${status}] ${report.flagKey.padEnd(16)} slice=${report.sliceDir.padEnd(15)} ${failSummary ? `missing: ${failSummary}` : "all wiring checks passed"}`,
      );
    }
    console.log(
      `\nChecked ${reports.length} registered admin app features (${reports.length - failedCount} passed, ${failedCount} failed).`,
    );
    process.exit(failedCount === 0 ? 0 : 1);
  }

  let anyFailed = false;
  for (const target of args) {
    const report = checkFeatureWiring(target);
    console.log(formatReport(report));
    if (!report.ok) anyFailed = true;
  }
  process.exit(anyFailed ? 1 : 0);
}
