#!/usr/bin/env node
/**
 * Builds a target-specific Build Output v1 Worker config from the Vite build
 * output (`.cloudflare/output/v1/workers/default/worker.config.json`) plus
 * non-committed target parameters, and stages the target association's external
 * config and static branding assets.
 *
 * Target parameters can come from:
 *   1. A JSON file (`--target <name>` -> `deploy/<name>.json`, or `--config <path>`)
 *   2. Environment variables (for GitHub Actions Environment vars/secrets), which override JSON fields
 *
 * External association config & assets:
 *   - `associationConfig` in target JSON (or `--association-config <path>` / `ASSOCIATION_CONFIG_PATH`)
 *   - `assetsDir` in target JSON (or `--assets-dir <path>` / `ASSOCIATION_ASSETS_DIR`, defaults to `<configDir>/assets`)
 *   When provided, `build-deploy-config.mjs`:
 *     1. Stages `<assetsDir>/*` into `.cloudflare/output/v1/workers/default/assets/branding/`
 *        (replacing any prior staged files)
 *     2. Inlines `hero.svgFile` -> `hero.svgMarkup` and `expensesPdf.formLogoFile` -> `expensesPdf.formLogoBase64`
 *     3. Writes `.cloudflare/output/v1/workers/default/bundle/association-bundle.mjs` so the Worker boots with that exact association
 *
 * Examples:
 *   pnpm build && node scripts/build-deploy-config.mjs --config ../infra/workers/date-platform/qa.json
 *   pnpm exec cf d1 migrations apply <database-id> --dir ./migrations
 *   pnpm exec cf deploy --prebuilt --no-provision
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./lib/parse-args.mjs";

const ASSOCIATION_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const DEFAULT_WORKER_CONFIG = ".cloudflare/output/v1/workers/default/worker.config.json";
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

function readBaseTextVar(base, key) {
  const entry = base?.env?.[key];
  if (
    entry &&
    typeof entry === "object" &&
    entry.type === "text" &&
    typeof entry.value === "string"
  ) {
    return entry.value;
  }
  return undefined;
}

function textBinding(value) {
  return { type: "text", value };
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

export function writeAssociationRuntimeBundle({ bundleDir, config }) {
  const bundlePath = path.join(bundleDir, "association-bundle.mjs");
  fs.mkdirSync(bundleDir, { recursive: true });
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

  if (
    !d1DatabaseId ||
    d1DatabaseId.startsWith("00000000-") ||
    d1DatabaseId.startsWith("replace-")
  ) {
    throw new Error(
      `Refusing deploy config: missing or placeholder D1_DATABASE_ID for ${workerName}.`,
    );
  }

  const queueName = pickString(
    env.QUEUE_NAME,
    env.JOBS_QUEUE_NAME,
    fileConfig.queueName,
    `${workerName}-jobs`,
  );
  const deadLetterQueueName = pickString(
    env.DEAD_LETTER_QUEUE_NAME,
    fileConfig.deadLetterQueueName,
  );
  const customDomain = pickString(env.CUSTOM_DOMAIN, fileConfig.customDomain);
  const publicSiteUrl =
    pickString(
      env.PUBLIC_SITE_URL,
      env.SITE_ORIGIN,
      fileConfig.publicSiteUrl,
      customDomain ? `https://${customDomain}` : undefined,
      readBaseTextVar(base, "PUBLIC_SITE_URL"),
    ) ?? "http://localhost:5173";
  const betterAuthUrl = pickString(env.BETTER_AUTH_URL, fileConfig.betterAuthUrl);
  const emailFrom = pickString(env.EMAIL_FROM, fileConfig.emailFrom);

  const enableLanguageFeaturesRaw =
    pickString(
      env.ENABLE_LANGUAGE_FEATURES,
      fileConfig.enableLanguageFeatures !== undefined
        ? String(fileConfig.enableLanguageFeatures)
        : undefined,
      readBaseTextVar(base, "ENABLE_LANGUAGE_FEATURES"),
    ) ?? "true";
  const enableLanguageFeatures =
    enableLanguageFeaturesRaw.toLowerCase() === "false" ? "false" : "true";

  const baseExports = base.exports;
  if (
    !baseExports ||
    typeof baseExports !== "object" ||
    !baseExports.EventRegistrationRoom ||
    baseExports.EventRegistrationRoom.type !== "durable-object"
  ) {
    throw new Error("Base Worker config is missing Durable Object export EventRegistrationRoom.");
  }

  // Strip legacy KV cache bindings and local-only `{ type: "secret" }` declarations
  // used by `.dev.vars` in local dev/preview; remote Workers provision secrets via
  // `cf workers secrets put`.
  const baseEnv = Object.fromEntries(
    Object.entries(base.env ?? {}).filter(
      ([key, binding]) =>
        key !== "CACHE" && !(binding && typeof binding === "object" && binding.type === "secret"),
    ),
  );
  const nextEnv = {
    ...baseEnv,
    ASSOCIATION_ID: textBinding(associationId),
    ENABLE_LANGUAGE_FEATURES: textBinding(enableLanguageFeatures),
    PUBLIC_SITE_URL: textBinding(publicSiteUrl),
    B2_ENDPOINT_URL: textBinding(
      pickString(
        env.B2_ENDPOINT_URL,
        b2File.endpointUrl,
        readBaseTextVar(base, "B2_ENDPOINT_URL"),
      ) ?? "",
    ),
    B2_REGION: textBinding(
      pickString(env.B2_REGION, b2File.region, readBaseTextVar(base, "B2_REGION")) ?? "",
    ),
    B2_PUBLIC_BUCKET: textBinding(
      pickString(
        env.B2_PUBLIC_BUCKET,
        b2File.publicBucket,
        readBaseTextVar(base, "B2_PUBLIC_BUCKET"),
      ) ?? "",
    ),
    B2_PRIVATE_BUCKET: textBinding(
      pickString(
        env.B2_PRIVATE_BUCKET,
        b2File.privateBucket,
        readBaseTextVar(base, "B2_PRIVATE_BUCKET"),
      ) ?? "",
    ),
    B2_PUBLIC_PREFIX: textBinding(
      pickString(
        env.B2_PUBLIC_PREFIX,
        b2File.publicPrefix,
        readBaseTextVar(base, "B2_PUBLIC_PREFIX"),
      ) ?? "",
    ),
    B2_PRIVATE_PREFIX: textBinding(
      pickString(
        env.B2_PRIVATE_PREFIX,
        b2File.privatePrefix,
        readBaseTextVar(base, "B2_PRIVATE_PREFIX"),
      ) ?? "",
    ),
    B2_PUBLIC_CUSTOM_DOMAIN: textBinding(
      pickString(
        env.B2_PUBLIC_CUSTOM_DOMAIN,
        b2File.publicCustomDomain,
        readBaseTextVar(base, "B2_PUBLIC_CUSTOM_DOMAIN"),
      ) ?? "",
    ),
    B2_PRIVATE_CUSTOM_DOMAIN: textBinding(
      pickString(
        env.B2_PRIVATE_CUSTOM_DOMAIN,
        b2File.privateCustomDomain,
        readBaseTextVar(base, "B2_PRIVATE_CUSTOM_DOMAIN"),
      ) ?? "",
    ),
    DB: {
      type: "d1",
      name: d1DatabaseName,
      id: d1DatabaseId,
    },
    EMAIL: {
      type: "send-email",
    },
    JOBS: {
      type: "queue",
      name: queueName,
    },
    EVENT_ROOM: {
      type: "durable-object",
      worker: workerName,
      exportName: "EventRegistrationRoom",
    },
  };

  if (betterAuthUrl) {
    nextEnv.BETTER_AUTH_URL = textBinding(betterAuthUrl);
  }
  if (emailFrom) {
    nextEnv.EMAIL_FROM = textBinding(emailFrom);
  }

  const baseTriggers = Array.isArray(base.triggers) ? base.triggers : [];
  const otherTriggers = baseTriggers.filter(
    (trigger) =>
      trigger &&
      typeof trigger === "object" &&
      trigger.type !== "scheduled" &&
      trigger.type !== "queue" &&
      trigger.type !== "fetch",
  );
  const baseCrons = baseTriggers
    .filter((trigger) => trigger?.type === "scheduled" && typeof trigger.schedule === "string")
    .map((trigger) => trigger.schedule);

  let crons = baseCrons;
  const cronTriggersEnv = typeof env.CRON_TRIGGERS === "string" ? env.CRON_TRIGGERS.trim() : "";
  if (cronTriggersEnv.length > 0) {
    const normalized = cronTriggersEnv.toLowerCase();
    if (normalized === "none" || normalized === "disabled") {
      crons = [];
    } else {
      crons = cronTriggersEnv
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    }
  } else if (Array.isArray(fileConfig.crons)) {
    crons = fileConfig.crons
      .filter((item) => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());
  }

  const domains = [];
  const fetchTriggers = [];
  if (customDomain) {
    domains.push(customDomain);
  } else if (Array.isArray(fileConfig.domains) && fileConfig.domains.length > 0) {
    domains.push(...fileConfig.domains);
  } else if (Array.isArray(fileConfig.routes) && fileConfig.routes.length > 0) {
    for (const route of fileConfig.routes) {
      if (typeof route === "string" && route.trim().length > 0) {
        fetchTriggers.push({ type: "fetch", pattern: route.trim() });
      } else if (route && typeof route === "object" && typeof route.pattern === "string") {
        if (route.custom_domain) {
          domains.push(route.pattern);
        } else {
          const zone = pickString(route.zone, route.zone_name, route.zone_id);
          fetchTriggers.push({
            type: "fetch",
            pattern: route.pattern,
            ...(zone ? { zone } : {}),
          });
        }
      }
    }
  }

  const queueConsumerTrigger = {
    type: "queue",
    name: queueName,
    maxBatchSize: 10,
    maxBatchTimeout: 5,
    maxRetries: 3,
    ...(deadLetterQueueName ? { deadLetterQueue: deadLetterQueueName } : {}),
  };

  const triggers = [
    ...otherTriggers,
    ...fetchTriggers,
    ...crons.map((schedule) => ({ type: "scheduled", schedule })),
    queueConsumerTrigger,
  ];

  const merged = {
    ...base,
    name: workerName,
    env: nextEnv,
    triggers,
  };

  if (domains.length > 0) {
    merged.domains = domains;
  } else {
    delete merged.domains;
  }

  return {
    merged,
    associationId,
    d1DatabaseName,
    d1DatabaseId,
    queueName,
    deadLetterQueueName,
    crons,
    domains,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const targetName = typeof args.target === "string" ? args.target : undefined;
  const configPathArg = typeof args.config === "string" ? args.config : undefined;
  const assocConfigArg =
    typeof args["association-config"] === "string" ? args["association-config"] : undefined;
  const assetsDirArg = typeof args["assets-dir"] === "string" ? args["assets-dir"] : undefined;
  const basePathArg = typeof args.base === "string" ? args.base : DEFAULT_WORKER_CONFIG;
  const outPathArg = typeof args.out === "string" ? args.out : basePathArg;

  const basePath = path.resolve(root, basePathArg);
  if (!fs.existsSync(basePath)) {
    throw new Error(`${basePathArg} is missing; run \`pnpm build\` first.`);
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
  const workerDir = path.dirname(outPath);
  const baseWorkerDir = path.dirname(basePath);
  const bundleDir = path.join(baseWorkerDir, "bundle");
  const clientDir = path.join(baseWorkerDir, "assets");

  const {
    merged,
    associationId,
    d1DatabaseName,
    d1DatabaseId,
    queueName,
    deadLetterQueueName,
    crons,
    domains,
  } = buildDeployConfigObject({
    base,
    fileConfig,
    env: process.env,
    targetName,
    externalAssociationConfig: externalBundle?.config,
  });

  fs.mkdirSync(workerDir, { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(merged, null, 2)}\n`);

  const bundlePath = writeAssociationRuntimeBundle({
    bundleDir,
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
        databaseId: d1DatabaseId,
        queue: queueName,
        ...(deadLetterQueueName ? { deadLetterQueue: deadLetterQueueName } : {}),
        domains,
        crons,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
