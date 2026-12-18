import fs from "node:fs";
import path from "node:path";
import { type AssociationConfig, AssociationConfigSchema } from "./schema.ts";

function inferImageMimeType(filename: string): "image/png" | "image/jpeg" {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  return "image/png";
}

function resolveSafeAssetPath(assetsDir: string, filename: string): string {
  const base = path.resolve(assetsDir);
  const resolved = path.resolve(base, filename);
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) {
    throw new Error(`Asset filename escapes assets directory: ${filename}`);
  }
  return resolved;
}

/**
 * Reads, enriches (inline hero SVG and optional reimbursement PDF mark), and
 * validates an external association `config.json` file against `AssociationConfigSchema`.
 */
export function loadAssociationConfigFile(
  configPath: string,
  assetsDirOverride?: string,
): { config: AssociationConfig; assetsDir: string | null } {
  const resolvedConfigPath = path.resolve(configPath);
  const raw = JSON.parse(fs.readFileSync(resolvedConfigPath, "utf8")) as Record<string, unknown>;

  const defaultAssetsDir = path.join(path.dirname(resolvedConfigPath), "assets");
  const resolvedAssetsDir = assetsDirOverride
    ? path.resolve(assetsDirOverride)
    : fs.existsSync(defaultAssetsDir) && fs.statSync(defaultAssetsDir).isDirectory()
      ? defaultAssetsDir
      : null;

  const parsed = AssociationConfigSchema.parse(raw);

  let hero = parsed.hero;
  if (hero?.svgFile && !hero.svgMarkup && resolvedAssetsDir) {
    const svgPath = resolveSafeAssetPath(resolvedAssetsDir, hero.svgFile);
    if (fs.existsSync(svgPath)) {
      hero = {
        ...hero,
        svgMarkup: fs.readFileSync(svgPath, "utf8"),
      };
    }
  }

  let expensesPdf = parsed.expensesPdf;
  if (expensesPdf?.formLogoFile && !expensesPdf.formLogoBase64 && resolvedAssetsDir) {
    const logoPath = resolveSafeAssetPath(resolvedAssetsDir, expensesPdf.formLogoFile);
    if (fs.existsSync(logoPath)) {
      expensesPdf = {
        ...expensesPdf,
        formLogoBase64: fs.readFileSync(logoPath).toString("base64"),
        formLogoMimeType:
          expensesPdf.formLogoMimeType ?? inferImageMimeType(expensesPdf.formLogoFile),
      };
    }
  }

  return {
    config: AssociationConfigSchema.parse({
      ...parsed,
      ...(hero ? { hero } : {}),
      ...(expensesPdf ? { expensesPdf } : {}),
    }),
    assetsDir: resolvedAssetsDir,
  };
}

/**
 * Loads all `<id>/config.json` association configs from an external directory
 * (such as `../infra/workers/date-platform/associations`).
 */
export function loadAssociationsDirectory(dirPath: string): {
  configs: Record<string, AssociationConfig>;
  assetsDirs: Record<string, string>;
} {
  const resolvedDir = path.resolve(dirPath);
  const configs: Record<string, AssociationConfig> = {};
  const assetsDirs: Record<string, string> = {};

  if (!fs.existsSync(resolvedDir)) {
    return { configs, assetsDirs };
  }

  for (const entry of fs.readdirSync(resolvedDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const configPath = path.join(resolvedDir, entry.name, "config.json");
    if (!fs.existsSync(configPath)) continue;
    const { config, assetsDir } = loadAssociationConfigFile(configPath);
    configs[config.id] = config;
    if (assetsDir) {
      assetsDirs[config.id] = assetsDir;
    }
  }

  return { configs, assetsDirs };
}
