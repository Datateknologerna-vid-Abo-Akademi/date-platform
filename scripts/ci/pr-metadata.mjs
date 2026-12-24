#!/usr/bin/env node
/**
 * Compact PR metadata manager (Conventional Commits title check, auto-labeling,
 * author assignment, and .github/labels.json sync). Runs safely under
 * `pull_request_target` using only GitHub REST API data.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LABEL_CATALOG_PATH = path.join(REPO_ROOT, ".github/labels.json");

export const CONVENTIONAL_TYPES = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
];
const TYPE_SET = new Set(CONVENTIONAL_TYPES);
const TITLE_RE = /^([a-z][a-z0-9-]*)(?:\(([a-z0-9_./-]+)\))?(!)?:\s+(.+)$/i;
const REVERT_RE = /^Revert\s+"(.+)"$/i;
const BREAKING_RE = /^BREAKING[ -]CHANGE:\s*\S/m;
const IGNORED_SIZE_RE =
  /^(?:pnpm-lock\.yaml|src\/routeTree\.gen\.ts|src\/paraglide\/|\.cloudflare\/|migrations\/meta\/)/;
const TYPE_LABELS = {
  feat: "enhancement",
  fix: "bug",
  docs: "documentation",
  refactor: "refactor",
  perf: "performance",
  test: "tests",
  ci: "ci",
};
const PATH_RULES = [
  ["migration", /^migrations\/[^/]+\.sql$/i],
  [
    "database",
    /^(?:migrations\/|src\/platform\/database\/|drizzle\.config\.ts$|src\/features\/[^/]+\/schema\.ts$)/,
  ],
  [
    "security",
    /^(?:src\/platform\/(?:auth|permissions|security)\/|src\/features\/agentaccess\/services\/(?:oauth|tokens)|SECURITY\.md$)/,
  ],
  ["associations", /^(?:associations\/|deploy\/|scripts\/build-deploy-config\.)/],
  ["i18n", /^(?:messages\/|project\.inlang\/|src\/platform\/i18n\/)/],
  ["data-migration", /^(?:scripts\/migrate-from-django\/|scripts\/apply-d1-import\.mjs$)/],
  ["ci", /^(?:\.github\/|scripts\/ci\/)/],
  ["tests", /^(?:tests\/|vitest(?:\.[^/]+)?\.config\.ts$|playwright\.config\.ts$)/],
  ["frontend", /^src\/(?:routes|components|styles)\//],
  [
    "backend",
    /^(?:src\/api\/|src\/platform\/|src\/server\.ts$|src\/features\/[^/]+\/(?:services?|server-fns|schema)(?:\.|\/)|src\/features\/[^/]+\/[^/]+\.do\.ts$)/,
  ],
  ["documentation", /^(?:docs\/|(?!SECURITY\.md$)[^/]+\.md$)/i],
  ["dependencies", /^(?:pnpm-lock\.yaml|\.github\/dependabot\.yml)$/],
];

export function loadLabelCatalog(catalogPath = LABEL_CATALOG_PATH) {
  const parsed = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(`Label catalog at ${catalogPath} must be an array`);
  return parsed;
}

export function parseConventionalTitle(title) {
  const trimmed = String(title ?? "").trim();
  const rev = REVERT_RE.exec(trimmed);
  if (rev?.[1]) {
    return {
      valid: true,
      type: "revert",
      scope: null,
      breaking: false,
      description: rev[1].trim(),
    };
  }
  const m = TITLE_RE.exec(trimmed);
  if (!m) return { valid: false, type: null, scope: null, breaking: false, description: trimmed };
  const type = m[1].toLowerCase();
  const description = m[4].trim();
  return {
    valid: TYPE_SET.has(type) && description.length > 0,
    type,
    scope: m[2] ? m[2].toLowerCase() : null,
    breaking: Boolean(m[3]),
    description,
  };
}

export function evaluatePrTitle({ title, draft = false }) {
  const parsed = parseConventionalTitle(title);
  if (parsed.valid) {
    return {
      valid: true,
      skippedForDraft: false,
      message: `Valid conventional title (${parsed.type}).`,
      parsed,
    };
  }
  const guidance = `Expected "<type>(<optional-scope>): <description>" (${CONVENTIONAL_TYPES.join(", ")}).`;
  return draft
    ? { valid: true, skippedForDraft: true, message: `Draft PR skipped. ${guidance}`, parsed }
    : {
        valid: false,
        skippedForDraft: false,
        message: `Invalid PR title "${String(title ?? "").trim()}". ${guidance}`,
        parsed,
      };
}

export function isBotUser(user) {
  if (!user?.login || user.type === "Bot") return true;
  const login = user.login.toLowerCase();
  return login.endsWith("[bot]") || login === "dependabot" || login === "renovate";
}

export function computePrSizeLabel(files) {
  let changedLines = 0;
  for (const file of files) {
    if (IGNORED_SIZE_RE.test(file.filename.replace(/\\/g, "/"))) continue;
    changedLines += (Number(file.additions) || 0) + (Number(file.deletions) || 0);
  }
  const thresholds = [
    [10, "size/XS"],
    [100, "size/S"],
    [400, "size/M"],
    [1000, "size/L"],
  ];
  const label = thresholds.find(([max]) => changedLines <= max)?.[1] ?? "size/XL";
  return { label, changedLines };
}

export function computeTitleLabels({ title, body, authorLogin }) {
  const labels = new Set();
  const parsed = parseConventionalTitle(title);
  const author = String(authorLogin ?? "").toLowerCase();
  const isDepBot = author.includes("dependabot") || author.includes("renovate");
  if (parsed.breaking || BREAKING_RE.test(String(body ?? ""))) labels.add("breaking");
  if (isDepBot) labels.add("dependencies");
  if (parsed.valid && parsed.type) {
    if (parsed.scope === "deps" || parsed.scope === "deps-dev") labels.add("dependencies");
    else if (TYPE_LABELS[parsed.type]) labels.add(TYPE_LABELS[parsed.type]);
    else if (!isDepBot) labels.add("chore");
    if (parsed.scope === "security" || parsed.scope === "auth") labels.add("security");
  }
  return [...labels].sort();
}

export function computePathLabels(files) {
  const labels = new Set();
  for (const file of files) {
    const normalized = file.filename.replace(/\\/g, "/");
    for (const [label, re] of PATH_RULES) if (re.test(normalized)) labels.add(label);
  }
  return [...labels].sort();
}

export function planPrMetadataUpdates({ pr, files }) {
  const existing = new Set((pr.labels ?? []).map((l) => l.name));
  const size = computePrSizeLabel(files);
  const desired = new Set([
    ...computeTitleLabels({ title: pr.title, body: pr.body, authorLogin: pr.user?.login }),
    ...computePathLabels(files),
    size.label,
  ]);
  return {
    labelsToAdd: [...desired].filter((l) => !existing.has(l)).sort(),
    labelsToRemove: [...existing].filter((l) => l.startsWith("size/") && l !== size.label).sort(),
    assigneeToAdd: (pr.assignees ?? []).length === 0 && !isBotUser(pr.user) ? pr.user.login : null,
    size,
    titleCheck: evaluatePrTitle({ title: pr.title, draft: Boolean(pr.draft) }),
  };
}

async function ghApi(url, { token, method = "GET", body } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const err = new Error(
      `GitHub API ${method} ${url} failed (${res.status}): ${await res.text()}`,
    );
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

async function listPaginated(baseUrl, token) {
  const out = [];
  for (let page = 1; page <= 30; page += 1) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const batch = await ghApi(`${baseUrl}${sep}per_page=100&page=${page}`, { token });
    if (!Array.isArray(batch) || batch.length === 0) break;
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

async function ensureLabels({ repo, token, names, catalog, updateExisting = false }) {
  const api = `https://api.github.com/repos/${repo}/labels`;
  const existing = new Map((await listPaginated(api, token)).map((l) => [l.name.toLowerCase(), l]));
  const byName = new Map(catalog.map((l) => [l.name.toLowerCase(), l]));
  for (const name of names) {
    const spec = byName.get(name.toLowerCase());
    if (!spec) continue;
    const cur = existing.get(name.toLowerCase());
    if (!cur) {
      await ghApi(api, { token, method: "POST", body: spec }).catch((e) => {
        if (e.status !== 422) throw e;
      });
    } else if (
      updateExisting &&
      (cur.color.toLowerCase() !== spec.color.toLowerCase() ||
        (cur.description ?? "") !== spec.description)
    ) {
      await ghApi(`${api}/${encodeURIComponent(cur.name)}`, {
        token,
        method: "PATCH",
        body: { new_name: spec.name, color: spec.color, description: spec.description },
      });
    }
  }
}

async function runCli() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--check-title")) {
    const result = evaluatePrTitle({
      title: process.env.PR_TITLE ?? "",
      draft: process.env.PR_DRAFT === "true",
    });
    console.log(result.message);
    if (!result.valid) {
      console.error(`::error::${result.message}`);
      process.exit(1);
    }
    return;
  }

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY are required");
  const catalog = loadLabelCatalog();
  if (args.has("--sync-labels")) {
    await ensureLabels({
      repo,
      token,
      names: catalog.map((l) => l.name),
      catalog,
      updateExisting: true,
    });
    console.log(`Synced ${catalog.length} managed labels.`);
    return;
  }

  const prNumber = Number(process.env.PR_NUMBER);
  if (!Number.isInteger(prNumber) || prNumber <= 0)
    throw new Error(`Invalid PR_NUMBER: "${process.env.PR_NUMBER ?? ""}"`);
  const base = `https://api.github.com/repos/${repo}`;
  const pr = await ghApi(`${base}/pulls/${prNumber}`, { token });
  const files = await listPaginated(`${base}/pulls/${prNumber}/files`, token);
  const plan = planPrMetadataUpdates({ pr, files });

  if (plan.labelsToAdd.length > 0) {
    await ensureLabels({ repo, token, names: plan.labelsToAdd, catalog });
    await ghApi(`${base}/issues/${prNumber}/labels`, {
      token,
      method: "POST",
      body: { labels: plan.labelsToAdd },
    });
  }
  for (const label of plan.labelsToRemove) {
    await ghApi(`${base}/issues/${prNumber}/labels/${encodeURIComponent(label)}`, {
      token,
      method: "DELETE",
    }).catch((e) => {
      if (e.status !== 404) throw e;
    });
  }
  if (plan.assigneeToAdd) {
    await ghApi(`${base}/issues/${prNumber}/assignees`, {
      token,
      method: "POST",
      body: { assignees: [plan.assigneeToAdd] },
    }).catch((e) => {
      if (e.status !== 422 && e.status !== 403) throw e;
    });
  }
  console.log(
    `PR #${prNumber}: added=[${plan.labelsToAdd.join(",")}] removed=[${plan.labelsToRemove.join(",")}] size=${plan.size.label}`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
