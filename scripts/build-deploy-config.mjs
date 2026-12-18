#!/usr/bin/env node
/**
 * Builds a target-specific Wrangler deployment config from the built server
 * bundle (`dist/server/wrangler.json`) plus non-committed target parameters,
 * and stages the target association's external config and static branding assets.
 *
 * Target parameters can come from:
 *   1. A JSON file (`--target <name>` -> `deploy/<name>.json`, or `--config <path>`)
 *   2. Environment variables (for GitHub Actions Environment vars/secrets), which override JSON fields
 *
 * External association config & assets:
 *   - `associationConfig` in target JSON (or `--association-config <path>` / `ASSOCIATION_CONFIG_PATH`)
 *   - `assetsDir` in target JSON (or `--assets-dir <path>` / `ASSOCIATION_ASSETS_DIR`, defaults to `<configDir>/assets`)
 *   When provided, `build-deploy-config.mjs`:
 *     1. Stages `<assetsDir>/*` into `<clientAssetsDir>/branding/` (replacing any prior staged files)
 *     2. Inlines `hero.svgFile` -> `hero.svgMarkup` and `expensesPdf.formLogoFile` -> `expensesPdf.formLogoBase64`
 *     3. Writes `dist/server/association-bundle.mjs` so the Worker boots with that exact association
 *
 * Examples:
 *   pnpm build && node scripts/build-deploy-config.mjs --config ../infra/workers/date-platform/qa.json
 *   pnpm wrangler d1 migrations apply DB --remote -c dist/server/wrangler.deploy.json
 *   pnpm wrangler deploy -c dist/server/wrangler.deploy.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./lib/parse-args.mjs";

const ASSOCIATION_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function pickString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function isValidAssociationId(value) {
  return typeof value === "string" && ASSOCIATION_ID_RE.test(value);
}

function resolveSafeChildPath(dir, filename) {
  const base = path.resolve(dir);
  const resolved = path.resolve(base, filename);
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) {
    throw new Error(`Asset filename escapes assets directory: ${filename}`);
  }
  return resolved;
}

function inferImageMimeType(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  return "image/png";
}

function copyDirectoryRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursive(src, dest);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dest);
    }
  }
}

export function loadExternalAssociationBundle({ associationConfigPath, assetsDir }) {
  const resolvedConfigPath = path.resolve(associationConfigPath);
  if (!fs.existsSync(resolvedConfigPath)) {
    throw new Error(`External association config not found: ${resolvedConfigPath}`);
  }

  const raw = JSON.parse(fs.readFileSync(resolvedConfigPath, "utf8"));
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`External association config must be a JSON object: ${resolvedConfigPath}`);
  }
  if (!isValidAssociationId(raw.id)) {
    throw new Error(
      `Invalid association id "${raw.id ?? ""}" in ${resolvedConfigPath}. Expected lowercase slug matching ${ASSOCIATION_ID_RE}.`,
    );
  }

  const defaultAssetsDir = path.join(path.dirname(resolvedConfigPath), "assets");
  const resolvedAssetsDir = assetsDir
    ? path.resolve(assetsDir)
    : fs.existsSync(defaultAssetsDir) && fs.statSync(defaultAssetsDir).isDirectory()
      ? defaultAssetsDir
      : null;

  if (assetsDir && (!resolvedAssetsDir || !fs.existsSync(resolvedAssetsDir))) {
    throw new Error(`Association assets directory not found: ${path.resolve(assetsDir)}`);
  }

  const enriched = structuredClone(raw);

  if (enriched.hero && typeof enriched.hero === "object") {
    const svgFile = typeof enriched.hero.svgFile === "string" ? enriched.hero.svgFile.trim() : "";
    if (svgFile && !enriched.hero.svgMarkup) {
      if (!resolvedAssetsDir) {
        throw new Error(`hero.svgFile "${svgFile}" requires an assetsDir.`);
      }
      const svgPath = resolveSafeChildPath(resolvedAssetsDir, svgFile);
      if (!fs.existsSync(svgPath)) {
        throw new Error(`hero.svgFile not found in assetsDir: ${svgPath}`);
      }
      enriched.hero.svgMarkup = fs.readFileSync(svgPath, "utf8");
    }
  }

  if (enriched.expensesPdf && typeof enriched.expensesPdf === "object") {
    const logoFile =
      typeof enriched.expensesPdf.formLogoFile === "string"
        ? enriched.expensesPdf.formLogoFile.trim()
        : "";
    if (logoFile && !enriched.expensesPdf.formLogoBase64) {
      if (!resolvedAssetsDir) {
        throw new Error(`expensesPdf.formLogoFile "${logoFile}" requires an assetsDir.`);
      }
      const logoPath = resolveSafeChildPath(resolvedAssetsDir, logoFile);
      if (!fs.existsSync(logoPath)) {
        throw new Error(`expensesPdf.formLogoFile not found in assetsDir: ${logoPath}`);
      }
      enriched.expensesPdf.formLogoBase64 = fs.readFileSync(logoPath).toString("base64");
      enriched.expensesPdf.formLogoMimeType =
        enriched.expensesPdf.formLogoMimeType ?? inferImageMimeType(logoFile);
    }
  }

  return {
    config: enriched,
    assetsDir: resolvedAssetsDir,
  };
}

export function stageAssociationAssets({ assetsDir, clientDir }) {
  const brandingDir = path.join(clientDir, "branding");
  fs.rmSync(brandingDir, { recursive: true, force: true });
  if (!assetsDir) {
    return { stagedCount: 0, brandingDir };
  }
  copyDirectoryRecursive(assetsDir, brandingDir);
  let stagedCount = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.isFile()) stagedCount += 1;
    }
  };
  walk(brandingDir);
  return { stagedCount, brandingDir };
}

export function writeAssociationRuntimeBundle({ serverDir, config }) {
  const bundlePath = path.join(serverDir, "association-bundle.mjs");
  fs.mkdirSync(serverDir, { recursive: true });
  fs.writeFileSync(
    bundlePath,
    [
      "// Generated at deploy time by scripts/build-deploy-config.mjs.",
      `export const bundledAssociationConfig = ${JSON.stringify(config ?? null)};`,
      "export const bundledAssociations = {};",
      "",
    ].join("\n"),
    "utf8",
  );
  return bundlePath;
}

export function buildDeployConfigObject({
  base,
  fileConfig = {},
  env = {},
  targetName,
  migrationsDir,
  externalAssociationConfig,
}) {
  const b2File = typeof fileConfig.b2 === "object" && fileConfig.b2 !== null ? fileConfig.b2 : {};

  const associationId = pickString(
    env.ASSOCIATION_ID,
    fileConfig.associationId,
    externalAssociationConfig?.id,
    targetName && isValidAssociationId(targetName) ? targetName : undefined,
  );
  if (!associationId || !isValidAssociationId(associationId)) {
    throw new Error(
      `Invalid or missing ASSOCIATION_ID (${associationId ?? "unset"}). Expected a lowercase alphanumeric slug.`,
    );
  }
  if (externalAssociationConfig && externalAssociationConfig.id !== associationId) {
    throw new Error(
      `Association id mismatch: target specifies "${associationId}" but associationConfig has id "${externalAssociationConfig.id}".`,
    );
  }

  const workerName = pickString(
    env.WORKER_NAME,
    fileConfig.name,
    targetName ? `date-platform-${targetName}` : `date-platform-${associationId}`,
  );
  const d1DatabaseName = pickString(env.D1_DATABASE_NAME, fileConfig.d1DatabaseName, workerName);
  const d1DatabaseId = pickString(env.D1_DATABASE_ID, fileConfig.d1DatabaseId);
  const kvNamespaceId = pickString(env.KV_NAMESPACE_ID, fileConfig.kvNamespaceId);

  if (
    !d1DatabaseId ||
    d1DatabaseId.startsWith("00000000-") ||
    d1DatabaseId.startsWith("replace-")
  ) {
    throw new Error(
      `Refusing deploy config: missing or placeholder D1_DATABASE_ID for ${workerName}.`,
    );
  }
  if (
    !kvNamespaceId ||
    kvNamespaceId.startsWith("00000000") ||
    kvNamespaceId.startsWith("replace-")
  ) {
    throw new Error(
      `Refusing deploy config: missing or placeholder KV_NAMESPACE_ID for ${workerName}.`,
    );
  }

  const queueName = pickString(env.QUEUE_NAME, fileConfig.queueName, `${workerName}-jobs`);
  const deadLetterQueueName = pickString(
    env.DEAD_LETTER_QUEUE_NAME,
    fileConfig.deadLetterQueueName,
  );
  const customDomain = pickString(env.CUSTOM_DOMAIN, fileConfig.customDomain);
  const publicSiteUrl = pickString(
    env.PUBLIC_SITE_URL,
    fileConfig.publicSiteUrl,
    customDomain ? `https://${customDomain}` : undefined,
    base.vars?.PUBLIC_SITE_URL,
  );
  const betterAuthUrl = pickString(env.BETTER_AUTH_URL, fileConfig.betterAuthUrl);
  const emailFrom = pickString(env.EMAIL_FROM, fileConfig.emailFrom);

  const enableLanguageFeaturesRaw =
    pickString(
      env.ENABLE_LANGUAGE_FEATURES,
      fileConfig.enableLanguageFeatures !== undefined
        ? String(fileConfig.enableLanguageFeatures)
        : undefined,
      base.vars?.ENABLE_LANGUAGE_FEATURES,
    ) ?? "true";
  const enableLanguageFeatures =
    enableLanguageFeaturesRaw.toLowerCase() === "false" ? "false" : "true";

  const vars = {
    ...(base.vars ?? {}),
    ASSOCIATION_ID: associationId,
    ENABLE_LANGUAGE_FEATURES: enableLanguageFeatures,
    PUBLIC_SITE_URL: publicSiteUrl,
    B2_ENDPOINT_URL: pickString(
      env.B2_ENDPOINT_URL,
      b2File.endpointUrl,
      base.vars?.B2_ENDPOINT_URL,
    ),
    B2_REGION: pickString(env.B2_REGION, b2File.region, base.vars?.B2_REGION),
    B2_PUBLIC_BUCKET: pickString(
      env.B2_PUBLIC_BUCKET,
      b2File.publicBucket,
      base.vars?.B2_PUBLIC_BUCKET,
    ),
    B2_PRIVATE_BUCKET: pickString(
      env.B2_PRIVATE_BUCKET,
      b2File.privateBucket,
      base.vars?.B2_PRIVATE_BUCKET,
    ),
    B2_PUBLIC_PREFIX: pickString(
      env.B2_PUBLIC_PREFIX,
      b2File.publicPrefix,
      base.vars?.B2_PUBLIC_PREFIX,
    ),
    B2_PRIVATE_PREFIX: pickString(
      env.B2_PRIVATE_PREFIX,
      b2File.privatePrefix,
      base.vars?.B2_PRIVATE_PREFIX,
    ),
    B2_PUBLIC_CUSTOM_DOMAIN:
      pickString(
        env.B2_PUBLIC_CUSTOM_DOMAIN,
        b2File.publicCustomDomain,
        base.vars?.B2_PUBLIC_CUSTOM_DOMAIN,
      ) ?? "",
    B2_PRIVATE_CUSTOM_DOMAIN:
      pickString(
        env.B2_PRIVATE_CUSTOM_DOMAIN,
        b2File.privateCustomDomain,
        base.vars?.B2_PRIVATE_CUSTOM_DOMAIN,
      ) ?? "",
  };

  if (betterAuthUrl) {
    vars.BETTER_AUTH_URL = betterAuthUrl;
  }
  if (emailFrom) {
    vars.EMAIL_FROM = emailFrom;
  }

  let triggers = base.triggers;
  const cronTriggersEnv = typeof env.CRON_TRIGGERS === "string" ? env.CRON_TRIGGERS.trim() : "";
  if (cronTriggersEnv.length > 0) {
    const normalized = cronTriggersEnv.toLowerCase();
    if (normalized === "none" || normalized === "disabled") {
      triggers = undefined;
    } else {
      const crons = cronTriggersEnv
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      triggers = crons.length > 0 ? { crons } : undefined;
    }
  } else if (Array.isArray(fileConfig.crons)) {
    triggers = fileConfig.crons.length > 0 ? { crons: fileConfig.crons } : undefined;
  }

  const baseMigrations = base.migrations;
  if (!Array.isArray(baseMigrations) || baseMigrations.length === 0) {
    throw new Error("Base Wrangler config is missing Durable Object migrations.");
  }

  const merged = {
    ...base,
    name: workerName,
    vars,
    d1_databases: [
      {
        binding: "DB",
        database_name: d1DatabaseName,
        database_id: d1DatabaseId,
        migrations_dir: migrationsDir,
      },
    ],
    kv_namespaces: [
      {
        binding: "CACHE",
        id: kvNamespaceId,
      },
    ],
    queues: {
      producers: [{ binding: "JOBS", queue: queueName }],
      consumers: [
        {
          queue: queueName,
          max_batch_size: 10,
          max_batch_timeout: 5,
          max_retries: 3,
          ...(deadLetterQueueName ? { dead_letter_queue: deadLetterQueueName } : {}),
        },
      ],
    },
  };

  if (customDomain) {
    merged.routes = [{ pattern: customDomain, custom_domain: true }];
  } else if (Array.isArray(fileConfig.routes) && fileConfig.routes.length > 0) {
    merged.routes = fileConfig.routes;
  } else {
    delete merged.routes;
  }

  if (triggers) {
    merged.triggers = triggers;
  } else {
    delete merged.triggers;
  }

  delete merged.topLevelName;
  delete merged.env;
  delete merged.configPath;
  delete merged.userConfigPath;

  return {
    merged,
    associationId,
    d1DatabaseName,
    queueName,
    deadLetterQueueName,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const targetName = typeof args.target === "string" ? args.target : undefined;
  const configPathArg = typeof args.config === "string" ? args.config : undefined;
  const assocConfigArg =
    typeof args["association-config"] === "string" ? args["association-config"] : undefined;
  const assetsDirArg = typeof args["assets-dir"] === "string" ? args["assets-dir"] : undefined;
  const outPathArg = typeof args.out === "string" ? args.out : "dist/server/wrangler.deploy.json";

  const basePath = path.resolve(root, "dist/server/wrangler.json");
  if (!fs.existsSync(basePath)) {
    throw new Error("dist/server/wrangler.json is missing; run `pnpm build` first.");
  }
  const base = JSON.parse(fs.readFileSync(basePath, "utf8"));

  let fileConfig = {};
  const resolvedConfigPath = configPathArg
    ? path.resolve(root, configPathArg)
    : targetName
      ? path.resolve(root, "deploy", `${targetName}.json`)
      : null;

  if (resolvedConfigPath) {
    if (!fs.existsSync(resolvedConfigPath)) {
      throw new Error(
        `Deploy target file not found: ${path.relative(root, resolvedConfigPath)}. Copy deploy/target.example.json and fill in real Cloudflare IDs.`,
      );
    }
    fileConfig = JSON.parse(fs.readFileSync(resolvedConfigPath, "utf8"));
  }

  const configBaseDir = resolvedConfigPath ? path.dirname(resolvedConfigPath) : root;
  const assocConfigRaw = pickString(
    assocConfigArg,
    process.env.ASSOCIATION_CONFIG_PATH,
    typeof fileConfig.associationConfig === "string" ? fileConfig.associationConfig : undefined,
  );
  const assetsDirRaw = pickString(
    assetsDirArg,
    process.env.ASSOCIATION_ASSETS_DIR,
    typeof fileConfig.assetsDir === "string" ? fileConfig.assetsDir : undefined,
  );

  const resolvedAssocConfigPath = assocConfigRaw
    ? path.isAbsolute(assocConfigRaw)
      ? assocConfigRaw
      : path.resolve(assocConfigArg ? process.cwd() : configBaseDir, assocConfigRaw)
    : null;
  const resolvedAssetsDir = assetsDirRaw
    ? path.isAbsolute(assetsDirRaw)
      ? assetsDirRaw
      : path.resolve(assetsDirArg ? process.cwd() : configBaseDir, assetsDirRaw)
    : undefined;

  const externalBundle = resolvedAssocConfigPath
    ? loadExternalAssociationBundle({
        associationConfigPath: resolvedAssocConfigPath,
        assetsDir: resolvedAssetsDir,
      })
    : null;

  const outPath = path.resolve(root, outPathArg);
  const serverDir = path.dirname(outPath);
  const clientDir = path.resolve(
    path.dirname(basePath),
    typeof base.assets?.directory === "string" ? base.assets.directory : "../client",
  );
  const migrationsDir = path.relative(serverDir, path.resolve(root, "migrations")) || ".";

  const { merged, associationId, d1DatabaseName, queueName, deadLetterQueueName } =
    buildDeployConfigObject({
      base,
      fileConfig,
      env: process.env,
      targetName,
      migrationsDir,
      externalAssociationConfig: externalBundle?.config,
    });

  fs.mkdirSync(serverDir, { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(merged, null, 2)}\n`);

  const bundlePath = writeAssociationRuntimeBundle({
    serverDir,
    config: externalBundle?.config ?? null,
  });
  const stagedAssets = stageAssociationAssets({
    assetsDir: externalBundle?.assetsDir ?? resolvedAssetsDir ?? null,
    clientDir,
  });

  console.log(
    JSON.stringify(
      {
        wrote: path.relative(root, outPath),
        associationBundle: path.relative(root, bundlePath),
        stagedBrandingAssets: stagedAssets.stagedCount,
        name: merged.name,
        associationId,
        database: d1DatabaseName,
        queue: queueName,
        ...(deadLetterQueueName ? { deadLetterQueue: deadLetterQueueName } : {}),
        routes: merged.routes ?? [],
        crons: merged.triggers?.crons ?? [],
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
