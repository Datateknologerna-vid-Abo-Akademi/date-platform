#!/usr/bin/env node
/**
 * Automatic PR metadata manager for DaTe Platform.
 *
 * Manages:
 *   1. Auto-assigning the PR author (skipping bots and respecting manual assignees)
 *   2. Type labels derived from conventional-commit PR titles
 *   3. Path-based area and risk labels (frontend, backend, database, migration, security, etc.)
 *   4. Exclusive PR diff-size labels (size/XS .. size/XL), ignoring generated/lock files
 *   5. Conventional-commit PR title validation (per CONTRIBUTING.md)
 *   6. Ensuring managed labels exist with curated colors and descriptions from .github/labels.json
 *
 * Security: Designed to run safely under `pull_request_target` without checking out
 * or executing untrusted PR head code. All PR data is read via the GitHub REST API.
 *
 * Usage:
 *   node scripts/ci/pr-metadata.mjs                 # Apply metadata to PR_NUMBER
 *   node scripts/ci/pr-metadata.mjs --check-title   # Validate PR_TITLE only
 *   node scripts/ci/pr-metadata.mjs --sync-labels   # Sync .github/labels.json to the repo
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const DEFAULT_LABEL_CATALOG_PATH = path.join(REPO_ROOT, ".github/labels.json");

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

const CONVENTIONAL_TYPE_SET = new Set(CONVENTIONAL_TYPES);
const CONVENTIONAL_TITLE_RE = /^([a-z][a-z0-9-]*)(?:\(([a-z0-9_./-]+)\))?(!)?:\s+(.+)$/i;
const REVERT_TITLE_RE = /^Revert\s+"(.+)"$/i;
const BREAKING_BODY_RE = /^BREAKING[ -]CHANGE:\s*\S/m;
const SIZE_LABEL_PREFIX = "size/";

export function loadLabelCatalog(catalogPath = DEFAULT_LABEL_CATALOG_PATH) {
  const raw = fs.readFileSync(catalogPath, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Label catalog at ${catalogPath} must be a JSON array`);
  }
  return parsed;
}

export function parseConventionalTitle(title) {
  const trimmed = String(title ?? "").trim();
  if (!trimmed) {
    return { valid: false, type: null, scope: null, breaking: false, description: "" };
  }

  const revertMatch = REVERT_TITLE_RE.exec(trimmed);
  if (revertMatch?.[1]) {
    return {
      valid: true,
      type: "revert",
      scope: null,
      breaking: false,
      description: revertMatch[1].trim(),
    };
  }

  const match = CONVENTIONAL_TITLE_RE.exec(trimmed);
  if (!match) {
    return { valid: false, type: null, scope: null, breaking: false, description: trimmed };
  }

  const rawType = match[1].toLowerCase();
  const scope = match[2] ? match[2].toLowerCase() : null;
  const breaking = Boolean(match[3]);
  const description = match[4].trim();

  if (!CONVENTIONAL_TYPE_SET.has(rawType) || description.length === 0) {
    return { valid: false, type: rawType, scope, breaking, description };
  }

  return { valid: true, type: rawType, scope, breaking, description };
}

export function isBotUser(user) {
  if (!user?.login) return true;
  if (user.type === "Bot") return true;
  const login = user.login.toLowerCase();
  return login.endsWith("[bot]") || login === "dependabot" || login === "renovate";
}

export function isGeneratedOrIgnoredForSize(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  return (
    normalized === "pnpm-lock.yaml" ||
    normalized === "src/routeTree.gen.ts" ||
    normalized.startsWith("src/paraglide/") ||
    normalized.startsWith(".cloudflare/") ||
    normalized.startsWith("migrations/meta/")
  );
}

export function computePrSizeLabel(files) {
  let changedLines = 0;
  const ignoredFiles = [];

  for (const file of files) {
    if (isGeneratedOrIgnoredForSize(file.filename)) {
      ignoredFiles.push(file.filename);
      continue;
    }
    changedLines += (Number(file.additions) || 0) + (Number(file.deletions) || 0);
  }

  let label = "size/XL";
  if (changedLines <= 10) {
    label = "size/XS";
  } else if (changedLines <= 100) {
    label = "size/S";
  } else if (changedLines <= 400) {
    label = "size/M";
  } else if (changedLines <= 1000) {
    label = "size/L";
  }

  return { label, changedLines, ignoredFiles };
}

export function computeTitleLabels({ title, body, authorLogin }) {
  const labels = new Set();
  const parsed = parseConventionalTitle(title);
  const author = String(authorLogin ?? "").toLowerCase();
  const isDepBot = author.includes("dependabot") || author.includes("renovate");

  if (parsed.breaking || BREAKING_BODY_RE.test(String(body ?? ""))) {
    labels.add("breaking");
  }

  if (isDepBot) {
    labels.add("dependencies");
  }

  if (parsed.valid && parsed.type) {
    if (parsed.scope === "deps" || parsed.scope === "deps-dev") {
      labels.add("dependencies");
    } else if (parsed.type === "feat") {
      labels.add("enhancement");
    } else if (parsed.type === "fix") {
      labels.add("bug");
    } else if (parsed.type === "docs") {
      labels.add("documentation");
    } else if (parsed.type === "refactor") {
      labels.add("refactor");
    } else if (parsed.type === "perf") {
      labels.add("performance");
    } else if (parsed.type === "test") {
      labels.add("tests");
    } else if (parsed.type === "ci") {
      labels.add("ci");
    } else if (
      parsed.type === "chore" ||
      parsed.type === "build" ||
      parsed.type === "style" ||
      parsed.type === "revert"
    ) {
      if (!isDepBot) {
        labels.add("chore");
      }
    }

    if (parsed.scope === "security" || parsed.scope === "auth") {
      labels.add("security");
    }
  }

  return [...labels].sort();
}

const PATH_LABEL_RULES = [
  {
    label: "migration",
    test: (f) => /^migrations\/[^/]+\.sql$/i.test(f),
  },
  {
    label: "database",
    test: (f) =>
      f.startsWith("migrations/") ||
      f.startsWith("src/platform/database/") ||
      f === "drizzle.config.ts" ||
      /^src\/features\/[^/]+\/schema\.ts$/.test(f),
  },
  {
    label: "security",
    test: (f) =>
      f.startsWith("src/platform/auth/") ||
      f.startsWith("src/platform/permissions/") ||
      f.startsWith("src/platform/security/") ||
      /^src\/features\/agentaccess\/services\/(oauth|tokens)/.test(f) ||
      f === "SECURITY.md",
  },
  {
    label: "associations",
    test: (f) =>
      f.startsWith("associations/") ||
      f.startsWith("deploy/") ||
      /^scripts\/build-deploy-config\./.test(f),
  },
  {
    label: "i18n",
    test: (f) =>
      f.startsWith("messages/") ||
      f.startsWith("project.inlang/") ||
      f.startsWith("src/platform/i18n/"),
  },
  {
    label: "data-migration",
    test: (f) =>
      f.startsWith("scripts/migrate-from-django/") || f === "scripts/apply-d1-import.mjs",
  },
  {
    label: "ci",
    test: (f) => f.startsWith(".github/") || f.startsWith("scripts/ci/"),
  },
  {
    label: "tests",
    test: (f) =>
      f.startsWith("tests/") ||
      /^vitest(\.[^/]+)?\.config\.ts$/.test(f) ||
      f === "playwright.config.ts",
  },
  {
    label: "frontend",
    test: (f) =>
      f.startsWith("src/routes/") || f.startsWith("src/components/") || f.startsWith("src/styles/"),
  },
  {
    label: "backend",
    test: (f) =>
      f.startsWith("src/api/") ||
      f.startsWith("src/platform/") ||
      f === "src/server.ts" ||
      /^src\/features\/[^/]+\/(services?|server-fns|schema)(\.|\/)/.test(f) ||
      /^src\/features\/[^/]+\/[^/]+\.do\.ts$/.test(f),
  },
  {
    label: "documentation",
    test: (f) =>
      f.startsWith("docs/") ||
      f.startsWith("specs/") ||
      (/^[^/]+\.md$/i.test(f) && f !== "SECURITY.md"),
  },
  {
    label: "dependencies",
    test: (f) => f === "pnpm-lock.yaml" || f === ".github/dependabot.yml",
  },
];

export function computePathLabels(files) {
  const labels = new Set();
  for (const file of files) {
    const normalized = file.filename.replace(/\\/g, "/");
    for (const rule of PATH_LABEL_RULES) {
      if (rule.test(normalized)) {
        labels.add(rule.label);
      }
    }
  }
  return [...labels].sort();
}

export function evaluatePrTitle({ title, draft = false }) {
  const parsed = parseConventionalTitle(title);
  if (parsed.valid) {
    return {
      valid: true,
      skippedForDraft: false,
      message: `PR title matches conventional commits (${parsed.type}${parsed.scope ? `(${parsed.scope})` : ""}${parsed.breaking ? "!" : ""}).`,
      parsed,
    };
  }

  const allowed = CONVENTIONAL_TYPES.join(", ");
  const guidance = `Expected "<type>(<optional-scope>): <description>" with one of: ${allowed}. See CONTRIBUTING.md.`;
  if (draft) {
    return {
      valid: true,
      skippedForDraft: true,
      message: `Draft PR title does not yet follow conventional commits. ${guidance}`,
      parsed,
    };
  }

  return {
    valid: false,
    skippedForDraft: false,
    message: `PR title "${String(title ?? "").trim()}" does not follow conventional commits. ${guidance}`,
    parsed,
  };
}

export function planPrMetadataUpdates({ pr, files }) {
  const existingLabels = new Set((pr.labels ?? []).map((l) => l.name));
  const size = computePrSizeLabel(files);
  const titleLabels = computeTitleLabels({
    title: pr.title,
    body: pr.body,
    authorLogin: pr.user?.login,
  });
  const pathLabels = computePathLabels(files);

  const desiredLabels = new Set([...titleLabels, ...pathLabels, size.label]);
  const labelsToAdd = [...desiredLabels].filter((name) => !existingLabels.has(name)).sort();
  const labelsToRemove = [...existingLabels]
    .filter((name) => name.startsWith(SIZE_LABEL_PREFIX) && name !== size.label)
    .sort();

  const existingAssignees = pr.assignees ?? [];
  const assigneeToAdd =
    existingAssignees.length === 0 && !isBotUser(pr.user) && pr.user?.login ? pr.user.login : null;

  const titleCheck = evaluatePrTitle({ title: pr.title, draft: Boolean(pr.draft) });

  const reviewHighlights = [];
  if (desiredLabels.has("migration")) {
    reviewHighlights.push(
      "Touches D1 SQL migrations (`migrations/*.sql`). Verify forward-only compatibility.",
    );
  }
  if (desiredLabels.has("security")) {
    reviewHighlights.push(
      "Touches auth, permissions, or security modules. Review access guards carefully.",
    );
  }
  if (desiredLabels.has("breaking")) {
    reviewHighlights.push(
      "Marked as a breaking change. Confirm cutover/upgrade notes before merging.",
    );
  }
  if (size.label === "size/XL") {
    reviewHighlights.push(
      `Large diff (${size.changedLines} non-generated lines). Consider splitting if feasible.`,
    );
  }

  return {
    labelsToAdd,
    labelsToRemove,
    assigneeToAdd,
    size,
    titleCheck,
    reviewHighlights,
  };
}

export function formatPrMetadataSummary({ pr, plan, applied }) {
  const lines = [
    `## PR #${pr.number} Metadata`,
    "",
    `- **Title check**: ${plan.titleCheck.valid ? (plan.titleCheck.skippedForDraft ? "Skipped (draft)" : "Passed") : "Failed"}: ${plan.titleCheck.message}`,
    `- **Diff size**: \`${plan.size.label}\` (${plan.size.changedLines} lines changed${plan.size.ignoredFiles.length > 0 ? `, ignored ${plan.size.ignoredFiles.length} generated/lock file(s)` : ""})`,
    `- **Labels added**: ${applied.addedLabels.length > 0 ? applied.addedLabels.map((l) => `\`${l}\``).join(", ") : "none"}`,
    `- **Labels removed**: ${applied.removedLabels.length > 0 ? applied.removedLabels.map((l) => `\`${l}\``).join(", ") : "none"}`,
    `- **Assignee**: ${applied.assignedUser ? `@${applied.assignedUser}` : (applied.assigneeNote ?? "unchanged")}`,
  ];

  if (plan.reviewHighlights.length > 0) {
    lines.push("", "### Review highlights", "");
    for (const item of plan.reviewHighlights) {
      lines.push(`- ${item}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

async function githubRequest(url, { token, method = "GET", body } = {}) {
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
    const text = await res.text();
    const error = new Error(`GitHub API ${method} ${url} failed (${res.status}): ${text}`);
    error.status = res.status;
    throw error;
  }

  if (res.status === 204) return null;
  return res.json();
}

async function listPaginated(baseUrl, token) {
  const results = [];
  for (let page = 1; page <= 30; page += 1) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const batch = await githubRequest(`${baseUrl}${sep}per_page=100&page=${page}`, { token });
    if (!Array.isArray(batch) || batch.length === 0) break;
    results.push(...batch);
    if (batch.length < 100) break;
  }
  return results;
}

async function ensureLabelsExist({ repo, token, labelNames, catalog, updateExisting = false }) {
  const existing = await listPaginated(`https://api.github.com/repos/${repo}/labels`, token);
  const existingByName = new Map(existing.map((l) => [l.name.toLowerCase(), l]));
  const catalogByName = new Map(catalog.map((l) => [l.name.toLowerCase(), l]));

  let created = 0;
  let updated = 0;

  for (const name of labelNames) {
    const spec = catalogByName.get(name.toLowerCase());
    if (!spec) continue;

    const current = existingByName.get(name.toLowerCase());
    if (!current) {
      try {
        await githubRequest(`https://api.github.com/repos/${repo}/labels`, {
          token,
          method: "POST",
          body: { name: spec.name, color: spec.color, description: spec.description },
        });
        created += 1;
      } catch (err) {
        // Ignore 422 race when two PR runs create the same label concurrently.
        if (err.status !== 422) throw err;
      }
    } else if (
      updateExisting &&
      (current.color.toLowerCase() !== spec.color.toLowerCase() ||
        (current.description ?? "") !== spec.description)
    ) {
      await githubRequest(
        `https://api.github.com/repos/${repo}/labels/${encodeURIComponent(current.name)}`,
        {
          token,
          method: "PATCH",
          body: {
            new_name: spec.name,
            color: spec.color,
            description: spec.description,
          },
        },
      );
      updated += 1;
    }
  }

  return { created, updated };
}

function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, markdown, "utf8");
  }
}

async function runCli() {
  const args = new Set(process.argv.slice(2));

  if (args.has("--check-title")) {
    const title = process.env.PR_TITLE ?? "";
    const draft = process.env.PR_DRAFT === "true";
    const result = evaluatePrTitle({ title, draft });
    console.log(result.message);
    appendStepSummary(`## PR Title Check\n\n${result.message}\n`);
    if (!result.valid) {
      console.error(`::error::${result.message}`);
      process.exit(1);
    }
    return;
  }

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY environment variables are required");
  }

  const catalog = loadLabelCatalog();

  if (args.has("--sync-labels")) {
    const result = await ensureLabelsExist({
      repo,
      token,
      labelNames: catalog.map((l) => l.name),
      catalog,
      updateExisting: true,
    });
    const summary = `## Repository Label Sync\n\n- Created: ${result.created}\n- Updated: ${result.updated}\n- Total managed labels: ${catalog.length}\n`;
    console.log(`Synced labels: created=${result.created}, updated=${result.updated}`);
    appendStepSummary(summary);
    return;
  }

  const prNumberRaw = process.env.PR_NUMBER;
  const prNumber = Number(prNumberRaw);
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new Error(`Invalid or missing PR_NUMBER: "${prNumberRaw ?? ""}"`);
  }

  const pr = await githubRequest(`https://api.github.com/repos/${repo}/pulls/${prNumber}`, {
    token,
  });
  const files = await listPaginated(
    `https://api.github.com/repos/${repo}/pulls/${prNumber}/files`,
    token,
  );

  const plan = planPrMetadataUpdates({ pr, files });

  if (plan.labelsToAdd.length > 0) {
    await ensureLabelsExist({
      repo,
      token,
      labelNames: plan.labelsToAdd,
      catalog,
      updateExisting: false,
    });
    await githubRequest(`https://api.github.com/repos/${repo}/issues/${prNumber}/labels`, {
      token,
      method: "POST",
      body: { labels: plan.labelsToAdd },
    });
  }

  const removedLabels = [];
  for (const label of plan.labelsToRemove) {
    try {
      await githubRequest(
        `https://api.github.com/repos/${repo}/issues/${prNumber}/labels/${encodeURIComponent(label)}`,
        { token, method: "DELETE" },
      );
      removedLabels.push(label);
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }

  let assignedUser = null;
  let assigneeNote = null;
  if (plan.assigneeToAdd) {
    try {
      const updated = await githubRequest(
        `https://api.github.com/repos/${repo}/issues/${prNumber}/assignees`,
        {
          token,
          method: "POST",
          body: { assignees: [plan.assigneeToAdd] },
        },
      );
      const nowAssigned = (updated?.assignees ?? []).some((a) => a.login === plan.assigneeToAdd);
      if (nowAssigned) {
        assignedUser = plan.assigneeToAdd;
      } else {
        assigneeNote = `skipped @${plan.assigneeToAdd} (not assignable in this repository)`;
      }
    } catch (err) {
      if (err.status === 422 || err.status === 403) {
        assigneeNote = `skipped @${plan.assigneeToAdd} (${err.status})`;
        console.log(`::notice::Could not assign @${plan.assigneeToAdd}: HTTP ${err.status}`);
      } else {
        throw err;
      }
    }
  } else if ((pr.assignees ?? []).length > 0) {
    assigneeNote = `kept existing (${pr.assignees.map((a) => `@${a.login}`).join(", ")})`;
  } else if (isBotUser(pr.user)) {
    assigneeNote = `skipped bot (@${pr.user?.login ?? "unknown"})`;
  }

  const summary = formatPrMetadataSummary({
    pr,
    plan,
    applied: {
      addedLabels: plan.labelsToAdd,
      removedLabels,
      assignedUser,
      assigneeNote,
    },
  });
  console.log(summary);
  appendStepSummary(summary);
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
