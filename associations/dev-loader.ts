import fs from "node:fs";
import path from "node:path";
import { loadAssociationConfigFile } from "./loader.ts";
import { type AssociationConfig, AssociationIdSchema } from "./schema.ts";

export const DEV_ASSOC_COOKIE_NAME = "dp_dev_assoc";

export interface ExternalDevAssociations {
  primary: AssociationConfig | null;
  primaryId: string | null;
  extra: Record<string, AssociationConfig>;
  assetsDirs: Record<string, string>;
  primaryAssetsDir: string | null;
  watchPaths: string[];
  sources: string[];
  errors: string[];
}

export const BRANDING_MIME_TYPES: Readonly<Record<string, string>> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

/**
 * Parses `.dev.vars` / `.env` syntax (KEY=value, single/double quotes, optional `export`,
 * inline `#` comments on unquoted values) without mutating `process.env`.
 */
export function parseDevVarsContent(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const line = trimmed.startsWith("export ") ? trimmed.slice("export ".length).trim() : trimmed;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
    } else {
      const commentIdx = value.indexOf(" #");
      if (commentIdx !== -1) {
        value = value.slice(0, commentIdx).trim();
      }
    }
    result[key] = value;
  }
  return result;
}

/**
 * Reads local dev environment variables from `.dev.vars` and `.env.local`,
 * overlaid by `processEnv` (so explicit shell env vars always win).
 */
export function readLocalDevEnv(
  rootDir: string,
  processEnv: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = {};
  for (const filename of [".dev.vars", ".env.local"]) {
    const filePath = path.join(rootDir, filename);
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = parseDevVarsContent(fs.readFileSync(filePath, "utf8"));
      Object.assign(merged, parsed);
    } catch {
      // Ignore unreadable local env files; runtime validation will surface issues.
    }
  }
  for (const [key, value] of Object.entries(processEnv)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

function resolveMaybeRelative(rootDir: string, rawPath: string): string {
  return path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(rootDir, rawPath);
}

function loadDirectorySafe(
  dirPath: string,
  extra: Record<string, AssociationConfig>,
  assetsDirs: Record<string, string>,
  watchPaths: Set<string>,
  errors: string[],
): boolean {
  if (!fs.existsSync(dirPath)) {
    errors.push(`ASSOCIATIONS_DIR not found: ${dirPath}`);
    return false;
  }
  if (!fs.statSync(dirPath).isDirectory()) {
    errors.push(`ASSOCIATIONS_DIR is not a directory: ${dirPath}`);
    return false;
  }
  watchPaths.add(dirPath);

  let loadedAny = false;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const entryPath = path.join(dirPath, entry.name);
    let isDir = entry.isDirectory();
    if (entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(entryPath).isDirectory();
      } catch {
        continue;
      }
    }
    if (!isDir) continue;
    const configPath = path.join(entryPath, "config.json");
    if (!fs.existsSync(configPath)) continue;
    watchPaths.add(configPath);
    try {
      const { config, assetsDir } = loadAssociationConfigFile(configPath);
      extra[config.id] = config;
      loadedAny = true;
      if (assetsDir) {
        assetsDirs[config.id] = assetsDir;
        watchPaths.add(assetsDir);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`Failed to load ${configPath}: ${message}`);
    }
  }
  return loadedAny;
}

/**
 * Loads external association configs & asset directories for `pnpm dev` from:
 *   1. `ASSOCIATIONS_DIR` / `ASSOCIATION_CONFIG_PATH` / `ASSOCIATION_ASSETS_DIR` / `ASSOCIATION_ID`
 *      in shell env, `.env.local`, or `.dev.vars`
 *   2. Conventional gitignored local drop-in paths `.local/associations/` or `.local/association/config.json`
 *
 * Returns empty maps cleanly when no external association is configured so the
 * built-in `default` association works out of the box with zero setup.
 */
export function loadExternalDevAssociations(options?: {
  rootDir?: string;
  env?: Readonly<Record<string, string | undefined>>;
}): ExternalDevAssociations {
  const rootDir = path.resolve(options?.rootDir ?? process.cwd());
  const env = readLocalDevEnv(rootDir, options?.env ?? process.env);

  let primary: AssociationConfig | null = null;
  let primaryId: string | null = null;
  let primaryAssetsDir: string | null = null;
  const extra: Record<string, AssociationConfig> = {};
  const assetsDirs: Record<string, string> = {};
  const watchPaths = new Set<string>();
  const sources: string[] = [];
  const errors: string[] = [];

  for (const envFile of [".dev.vars", ".env.local"]) {
    const full = path.join(rootDir, envFile);
    if (fs.existsSync(full)) {
      watchPaths.add(full);
    }
  }

  const dirEnv = env.ASSOCIATIONS_DIR?.trim();
  const singleEnv = env.ASSOCIATION_CONFIG_PATH?.trim();
  const dropInMultiDir = path.join(rootDir, ".local", "associations");
  const dropInSingleConfig = path.join(rootDir, ".local", "association", "config.json");

  if (dirEnv) {
    const resolvedDir = resolveMaybeRelative(rootDir, dirEnv);
    if (loadDirectorySafe(resolvedDir, extra, assetsDirs, watchPaths, errors)) {
      sources.push(resolvedDir);
    }
  } else if (!singleEnv && fs.existsSync(dropInMultiDir)) {
    if (loadDirectorySafe(dropInMultiDir, extra, assetsDirs, watchPaths, errors)) {
      sources.push(dropInMultiDir);
    }
  }

  const singleConfigPath = singleEnv
    ? resolveMaybeRelative(rootDir, singleEnv)
    : fs.existsSync(dropInSingleConfig)
      ? dropInSingleConfig
      : null;

  if (singleConfigPath) {
    const assetsOverrideRaw = singleEnv ? env.ASSOCIATION_ASSETS_DIR?.trim() : undefined;
    const assetsOverride = assetsOverrideRaw
      ? resolveMaybeRelative(rootDir, assetsOverrideRaw)
      : undefined;
    watchPaths.add(singleConfigPath);
    if (assetsOverride) watchPaths.add(assetsOverride);

    if (!fs.existsSync(singleConfigPath)) {
      errors.push(`ASSOCIATION_CONFIG_PATH not found: ${singleConfigPath}`);
    } else {
      try {
        const { config, assetsDir } = loadAssociationConfigFile(singleConfigPath, assetsOverride);
        primary = config;
        primaryId = config.id;
        extra[config.id] = config;
        sources.push(singleConfigPath);
        if (assetsDir) {
          assetsDirs[config.id] = assetsDir;
          primaryAssetsDir = assetsDir;
          watchPaths.add(assetsDir);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`Failed to load ${singleConfigPath}: ${message}`);
      }
    }
  } else {
    const requestedId = env.ASSOCIATION_ID?.trim();
    const loadedIds = Object.keys(extra);
    if (requestedId && requestedId !== "default") {
      if (extra[requestedId]) {
        primary = extra[requestedId] ?? null;
        primaryId = requestedId;
        primaryAssetsDir = assetsDirs[requestedId] ?? null;
      } else if (loadedIds.length > 0) {
        errors.push(
          `ASSOCIATION_ID="${requestedId}" was not found in loaded external associations (${loadedIds.join(", ")}).`,
        );
      }
    } else if (!requestedId && loadedIds.length === 1) {
      // Drag-and-drop convenience: dropping a single `<id>/` folder into `.local/associations/`
      // (or pointing `ASSOCIATIONS_DIR` at a single-association folder) activates it automatically.
      const onlyId = loadedIds[0] as string;
      primary = extra[onlyId] ?? null;
      primaryId = onlyId;
      primaryAssetsDir = assetsDirs[onlyId] ?? null;
    }
  }

  return {
    primary,
    primaryId,
    extra,
    assetsDirs,
    primaryAssetsDir,
    watchPaths: Array.from(watchPaths),
    sources,
    errors,
  };
}

function readCookieFromHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    if (trimmed.slice(0, eqIndex).trim() !== name) continue;
    try {
      return decodeURIComponent(trimmed.slice(eqIndex + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function safeDecodeAssetSubpath(rawRel: string): string | null {
  if (!rawRel || rawRel.includes("\0")) return null;
  const segments = rawRel.split("/");
  const decoded: string[] = [];
  for (const segment of segments) {
    if (!segment) return null;
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (!value || value === "." || value === ".." || value.includes("/") || value.includes("\\")) {
      return null;
    }
    decoded.push(value);
  }
  return decoded.join(path.sep);
}

/**
 * Resolves a `/branding/<relPath>` request to a safe file inside the active
 * external association's assets directory during `pnpm dev`.
 */
export function resolveDevBrandingAssetFile(options: {
  relPath: string;
  devData: ExternalDevAssociations;
  refererHeader?: string;
  cookieHeader?: string;
}): string | null {
  const safeRel = safeDecodeAssetSubpath(options.relPath);
  if (!safeRel) return null;

  let activeAssocId: string | null = null;
  if (options.refererHeader) {
    try {
      const refAssoc = new URL(options.refererHeader).searchParams.get("assoc")?.trim();
      if (refAssoc) {
        const parsed = AssociationIdSchema.safeParse(refAssoc);
        if (parsed.success && (parsed.data === "default" || options.devData.extra[parsed.data])) {
          activeAssocId = parsed.data;
        }
      }
    } catch {
      // Ignore malformed Referer headers.
    }
  }

  if (!activeAssocId) {
    const cookieAssoc = readCookieFromHeader(options.cookieHeader, DEV_ASSOC_COOKIE_NAME)?.trim();
    if (cookieAssoc) {
      const parsed = AssociationIdSchema.safeParse(cookieAssoc);
      if (parsed.success && (parsed.data === "default" || options.devData.extra[parsed.data])) {
        activeAssocId = parsed.data;
      }
    }
  }

  if (!activeAssocId) {
    activeAssocId = options.devData.primaryId;
  }

  // If the dev explicitly previewed "default" and did not provide external assets for it,
  // do not serve another association's primary assets dir.
  if (activeAssocId === "default" && !options.devData.assetsDirs.default) {
    return null;
  }

  const assetsDir = activeAssocId
    ? options.devData.assetsDirs[activeAssocId]
    : options.devData.primaryAssetsDir;
  if (!assetsDir) return null;

  const baseDir = path.resolve(assetsDir);
  const candidate = path.resolve(baseDir, safeRel);
  if (candidate !== baseDir && !candidate.startsWith(`${baseDir}${path.sep}`)) {
    return null;
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    return null;
  }
  return candidate;
}
