#!/usr/bin/env node
/**
 * Release planner and release notes generator for DaTe Platform.
 *
 * Improvements over the legacy date-website release script:
 *   - Supports `auto` SemVer bump inferred from PR labels and conventional commits,
 *     explicit `patch` / `minor` / `major`, `prerelease` (e.g. v1.2.0-rc.1 -> rc.2),
 *     and explicit `version` overrides (e.g. v3.0.0 for initial cutover).
 *   - Pins and validates the exact target commit SHA on `main` (preventing race
 *     conditions between proposal and tagging jobs).
 *   - Verifies that `ci.yml` succeeded on `main` for the exact target SHA and checks
 *     whether the pre-built `date-platform-bundle` artifact is still available.
 *   - Inspects `migrations/*.sql` added or modified in the release range and flags
 *     potentially destructive DDL/DML statements in both the summary and release notes.
 *   - Categorizes squash-merged PRs by release labels first, falling back to
 *     conventional-commit subjects, with dedicated Breaking Changes and Security
 *     sections and `ignore-for-release` exclusion.
 *
 * Usage:
 *   node scripts/ci/release.mjs prepare   # Validate, compute version, write outputs + notes
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER_TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9.-]+))?$/;
const PRERELEASE_NUM_RE = /^([a-zA-Z][a-zA-Z0-9-]*)\.(\d+)$/;
const PRERELEASE_ID_RE = /^[a-zA-Z][a-zA-Z0-9-]*$/;
const CONVENTIONAL_RE = /^([A-Za-z][A-Za-z0-9-]*)(?:\(([A-Za-z0-9_./-]+)\))?(!)?:\s*(.*)$/;
const BREAKING_BODY_RE = /^BREAKING[ -]CHANGE:\s*\S/m;
const TRAILING_PR_NUM_RE = /\s+\(#\d+\)$/;

export function parseSemverTag(tag) {
  const trimmed = String(tag ?? "").trim();
  const match = SEMVER_TAG_RE.exec(trimmed);
  if (!match) return null;

  const prerelease = match[4] ?? null;
  let prereleaseId = null;
  let prereleaseNum = null;
  if (prerelease) {
    const preMatch = PRERELEASE_NUM_RE.exec(prerelease);
    if (preMatch) {
      prereleaseId = preMatch[1];
      prereleaseNum = Number(preMatch[2]);
    } else {
      prereleaseId = prerelease;
    }
  }

  return {
    raw: trimmed,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
    prereleaseId,
    prereleaseNum,
  };
}

function comparePrerelease(a, b) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;

  const aParts = a.split(".");
  const bParts = b.split(".");
  const len = Math.max(aParts.length, bParts.length);

  for (let i = 0; i < len; i += 1) {
    const left = aParts[i];
    const right = bParts[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;

    const leftNum = /^\d+$/.test(left);
    const rightNum = /^\d+$/.test(right);
    if (leftNum && rightNum) {
      return Number(left) - Number(right);
    }
    if (leftNum) return -1;
    if (rightNum) return 1;
    return left < right ? -1 : 1;
  }

  return 0;
}

export function compareSemver(a, b) {
  const left = parseSemverTag(a);
  const right = parseSemverTag(b);
  if (!left || !right) {
    throw new Error(`Cannot compare non-SemVer tags: "${a}" vs "${b}"`);
  }
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  return comparePrerelease(left.prerelease, right.prerelease);
}

export function findLatestTags(tagNames) {
  const valid = tagNames
    .filter((t) => parseSemverTag(t) !== null)
    .sort((a, b) => compareSemver(b, a));
  const latestAny = valid[0] ?? null;
  const latestStable = valid.find((t) => parseSemverTag(t)?.prerelease === null) ?? null;
  return { latestStable, latestAny };
}

function isCommitBreaking(commit) {
  const labels = (commit.labels ?? []).map((l) => l.toLowerCase());
  if (labels.includes("breaking")) return true;

  const subject = String(commit.subject ?? "").replace(TRAILING_PR_NUM_RE, "");
  const match = CONVENTIONAL_RE.exec(subject);
  if (match?.[3] === "!") return true;

  if (BREAKING_BODY_RE.test(String(commit.body ?? ""))) return true;
  if (BREAKING_BODY_RE.test(String(commit.prBody ?? ""))) return true;
  return false;
}

export function inferSemverBump(commits) {
  let hasMinor = false;

  for (const commit of commits) {
    const labels = (commit.labels ?? []).map((l) => l.toLowerCase());
    if (labels.includes("ignore-for-release")) continue;

    if (isCommitBreaking(commit)) {
      return "major";
    }

    if (labels.includes("enhancement") || labels.includes("feature")) {
      hasMinor = true;
      continue;
    }

    const subject = String(commit.subject ?? "").replace(TRAILING_PR_NUM_RE, "");
    const match = CONVENTIONAL_RE.exec(subject);
    const type = match?.[1]?.toLowerCase() ?? "";
    if (type === "feat" || type === "feature") {
      hasMinor = true;
    }
  }

  return hasMinor ? "minor" : "patch";
}

function bumpStableSemver(baseTag, bump) {
  if (!baseTag) {
    return "v1.0.0";
  }
  const parsed = parseSemverTag(baseTag);
  if (!parsed) {
    throw new Error(`Invalid base SemVer tag: "${baseTag}"`);
  }
  if (bump === "major") {
    return `v${parsed.major + 1}.0.0`;
  }
  if (bump === "minor") {
    return `v${parsed.major}.${parsed.minor + 1}.0`;
  }
  return `v${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

export function computeNextVersion({
  latestStable,
  latestAny,
  bump,
  prereleaseId = "rc",
  customVersion = "",
  inferredBump = "patch",
}) {
  const trimmedCustom = String(customVersion ?? "").trim();
  if (trimmedCustom) {
    const parsedCustom = parseSemverTag(trimmedCustom);
    if (!parsedCustom) {
      throw new Error(
        `Invalid custom version "${trimmedCustom}". Expected SemVer tag like v1.2.3 or v1.2.3-rc.1.`,
      );
    }
    const isPrerelease = parsedCustom.prerelease !== null;
    return {
      nextTag: parsedCustom.raw,
      effectiveBump: "custom",
      isPrerelease,
      baseTag: isPrerelease ? (latestAny ?? "none") : (latestStable ?? "none"),
    };
  }

  if (bump === "prerelease") {
    const cleanId = String(prereleaseId || "rc").trim();
    if (!PRERELEASE_ID_RE.test(cleanId)) {
      throw new Error(
        `Invalid prerelease_id "${cleanId}". Expected alphanumeric identifier like rc, beta, or alpha.`,
      );
    }

    const parsedAny = latestAny ? parseSemverTag(latestAny) : null;
    const parsedStable = latestStable ? parseSemverTag(latestStable) : null;
    const anyAheadOfStable =
      parsedAny !== null &&
      parsedAny.prerelease !== null &&
      (parsedStable === null ||
        compareSemver(
          `v${parsedAny.major}.${parsedAny.minor}.${parsedAny.patch}`,
          parsedStable.raw,
        ) > 0);

    const baseCore = bumpStableSemver(latestStable, inferredBump);
    if (anyAheadOfStable && parsedAny.prereleaseId === cleanId) {
      const anyCore = `v${parsedAny.major}.${parsedAny.minor}.${parsedAny.patch}`;
      if (compareSemver(baseCore, anyCore) > 0) {
        return {
          nextTag: `${baseCore}-${cleanId}.1`,
          effectiveBump: "prerelease",
          isPrerelease: true,
          baseTag: latestAny ?? "none",
        };
      }
      const nextNum = (parsedAny.prereleaseNum ?? 0) + 1;
      return {
        nextTag: `${anyCore}-${cleanId}.${nextNum}`,
        effectiveBump: "prerelease",
        isPrerelease: true,
        baseTag: latestAny ?? "none",
      };
    }

    return {
      nextTag: `${baseCore}-${cleanId}.1`,
      effectiveBump: "prerelease",
      isPrerelease: true,
      baseTag: latestAny ?? "none",
    };
  }

  const effectiveBump = bump === "auto" ? inferredBump : bump;
  if (effectiveBump !== "major" && effectiveBump !== "minor" && effectiveBump !== "patch") {
    throw new Error(`Unsupported bump value: "${bump}"`);
  }

  return {
    nextTag: bumpStableSemver(latestStable, effectiveBump),
    effectiveBump,
    isPrerelease: false,
    baseTag: latestStable ?? "none",
  };
}

export function categorizeCommit({ repo, commit }) {
  const rawLabels = (commit.labels ?? []).map((l) => l.toLowerCase());
  const skip = rawLabels.includes("ignore-for-release");
  const breaking = isCommitBreaking(commit);

  const rawTitle = String(commit.subject ?? "").trim();
  const title = commit.prNumber ? rawTitle.replace(TRAILING_PR_NUM_RE, "") : rawTitle;
  const author = commit.author ? String(commit.author) : null;

  let item;
  if (commit.prNumber) {
    item = author
      ? `* ${title} by @${author} in https://github.com/${repo}/pull/${commit.prNumber}`
      : `* ${title} in https://github.com/${repo}/pull/${commit.prNumber}`;
  } else {
    const shortSha = commit.sha ? commit.sha.slice(0, 7) : "";
    item = shortSha ? `* ${title} (${shortSha})` : `* ${title}`;
  }

  let section = null;
  if (breaking) {
    section = "breaking";
  }

  if (!section && rawLabels.length > 0) {
    const labelSet = new Set(rawLabels);
    if (labelSet.has("security")) section = "security";
    else if (labelSet.has("feature") || labelSet.has("enhancement")) section = "added";
    else if (labelSet.has("bug") || labelSet.has("fix")) section = "fixed";
    else if (labelSet.has("performance") || labelSet.has("perf")) section = "performance";
    else if (labelSet.has("documentation") || labelSet.has("docs")) section = "documentation";
    else if (labelSet.has("dependencies")) section = "dependencies";
    else if (
      labelSet.has("chore") ||
      labelSet.has("refactor") ||
      labelSet.has("maintenance") ||
      labelSet.has("ci") ||
      labelSet.has("devx") ||
      labelSet.has("tests")
    ) {
      section = "maintenance";
    }
  }

  if (!section) {
    const match = CONVENTIONAL_RE.exec(title);
    const type = match?.[1]?.toLowerCase() ?? "";
    const scope = match?.[2]?.toLowerCase() ?? "";

    if (scope === "deps" || scope === "deps-dev" || type === "deps") {
      section = "dependencies";
    } else if (type === "security" || scope === "security") {
      section = "security";
    } else if (type === "feat" || type === "feature") {
      section = "added";
    } else if (type === "fix") {
      section = "fixed";
    } else if (type === "perf") {
      section = "performance";
    } else if (type === "docs") {
      section = "documentation";
    } else if (/^(build|chart|chore|ci|devx|docker|k8s|refactor|revert|style|test)$/.test(type)) {
      section = "maintenance";
    } else {
      section = "other";
    }
  }

  return { skip, section, title, isBreaking: breaking, item, author };
}

function stripSqlComments(sql) {
  return String(sql ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ");
}

const DESTRUCTIVE_SQL_PATTERNS = [
  { label: "DROP TABLE", pattern: /\bDROP\s+TABLE\b/i },
  { label: "DROP COLUMN", pattern: /\bDROP\s+COLUMN\b/i },
  { label: "ALTER TABLE ... RENAME", pattern: /\bALTER\s+TABLE\b[^;]*\bRENAME\b/i },
  { label: "TRUNCATE", pattern: /\bTRUNCATE\b/i },
  { label: "DELETE FROM", pattern: /\bDELETE\s+FROM\b/i },
];

export function analyzeMigrations(migrationFiles) {
  const analyzed = [];
  const allWarnings = [];

  for (const file of migrationFiles) {
    const normalized = file.filename.replace(/\\/g, "/");
    if (!/^migrations\/[^/]+\.sql$/i.test(normalized)) continue;

    const warnings = [];
    if (file.status === "D") {
      warnings.push(`${normalized}: migration file deleted`);
    } else if (file.status === "M") {
      warnings.push(`${normalized}: existing migration file modified`);
    }

    const stripped = stripSqlComments(file.content);
    for (const rule of DESTRUCTIVE_SQL_PATTERNS) {
      if (rule.pattern.test(stripped)) {
        warnings.push(`${normalized}: contains ${rule.label}`);
      }
    }

    analyzed.push({ status: file.status, filename: normalized, warnings });
    allWarnings.push(...warnings);
  }

  return {
    files: analyzed,
    hasMigrations: analyzed.length > 0,
    hasDestructive: allWarnings.length > 0,
    warnings: allWarnings,
  };
}

function isBotLogin(login) {
  const lower = String(login ?? "").toLowerCase();
  return lower.endsWith("[bot]") || lower === "dependabot" || lower === "renovate";
}

export function renderReleaseNotes({ repo, lastTag, nextTag, commits, migrations }) {
  const buckets = {
    breaking: [],
    security: [],
    added: [],
    fixed: [],
    performance: [],
    documentation: [],
    dependencies: [],
    maintenance: [],
    other: [],
  };

  const contributors = new Set();

  for (const commit of commits) {
    const categorized = categorizeCommit({ repo, commit });
    if (categorized.skip) continue;
    buckets[categorized.section].push(categorized.item);
    if (categorized.author && !isBotLogin(categorized.author)) {
      contributors.add(categorized.author);
    }
  }

  const lines = ["## What's Changed", ""];

  const sectionOrder = [
    ["Breaking Changes", buckets.breaking],
    ["Security", buckets.security],
    ["Added", buckets.added],
    ["Fixed", buckets.fixed],
    ["Performance", buckets.performance],
    ["Documentation", buckets.documentation],
    ["Dependencies", buckets.dependencies],
    ["Maintenance", buckets.maintenance],
    ["Other Changes", buckets.other],
  ];

  let anyItems = false;
  for (const [heading, items] of sectionOrder) {
    if (items.length === 0) continue;
    anyItems = true;
    lines.push(`### ${heading}`, "");
    for (const item of items) {
      lines.push(item);
    }
    lines.push("");
  }

  if (!anyItems) {
    lines.push("No user-facing changes recorded for this release.", "");
  }

  if (migrations.hasMigrations) {
    lines.push("## Database Migrations", "");
    if (migrations.hasDestructive) {
      lines.push(
        "> [!WARNING]",
        "> This release includes potentially destructive or modified D1 SQL migrations. Review before rolling out to production:",
      );
      for (const warning of migrations.warnings) {
        lines.push(`> - \`${warning}\``);
      }
      lines.push("");
    }
    for (const file of migrations.files) {
      lines.push(`- \`[${file.status}] ${file.filename}\``);
    }
    lines.push("");
  }

  if (contributors.size > 0) {
    const sorted = [...contributors].sort((a, b) => a.localeCompare(b));
    lines.push("## Contributors", "", sorted.map((c) => `@${c}`).join(", "), "");
  }

  if (lastTag && lastTag !== "none") {
    lines.push(`**Full Changelog**: https://github.com/${repo}/compare/${lastTag}...${nextTag}`);
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function git(args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch (error) {
    if (allowFail) return "";
    throw error;
  }
}

async function githubJson(url, token) {
  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(`GitHub API GET ${url} failed (${res.status}): ${text}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function findVerifiedCiRun({ repo, sha, token }) {
  const url = `https://api.github.com/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&event=push&status=completed&per_page=10`;
  const data = await githubJson(url, token);
  const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
  const passed = runs.find((r) => r.conclusion === "success");
  if (!passed) {
    return { found: false, runId: null, runUrl: null, hasBundleArtifact: false };
  }

  let hasBundleArtifact = false;
  try {
    const artData = await githubJson(
      `https://api.github.com/repos/${repo}/actions/runs/${passed.id}/artifacts?per_page=50`,
      token,
    );
    hasBundleArtifact = (artData?.artifacts ?? []).some(
      (a) => a.name === "date-platform-bundle" && !a.expired,
    );
  } catch {
    hasBundleArtifact = false;
  }

  return {
    found: true,
    runId: String(passed.id),
    runUrl: passed.html_url ?? null,
    hasBundleArtifact,
  };
}

async function hydrateCommits({ repo, token, baseTag, targetSha }) {
  const range = baseTag === "none" ? targetSha : `${baseTag}..${targetSha}`;
  const rawShas = git(["log", "--first-parent", "--format=%H", range]);
  const shas = rawShas ? rawShas.split("\n").filter(Boolean) : [];

  const commits = [];
  for (const sha of shas) {
    const subject = git(["log", "-1", "--format=%s", sha]);
    const body = git(["log", "-1", "--format=%b", sha]);

    let prNumber = null;
    let author = null;
    let labels = [];
    let prBody = null;

    if (token && repo) {
      const prs = await githubJson(
        `https://api.github.com/repos/${repo}/commits/${sha}/pulls`,
        token,
      );
      if (Array.isArray(prs) && prs.length > 0) {
        const pr = prs[0];
        prNumber = pr.number ?? null;
        author = pr.user?.login ?? null;
        labels = Array.isArray(pr.labels) ? pr.labels.map((l) => l.name) : [];
        prBody = pr.body ?? null;
      }
    }

    commits.push({ sha, subject, body, prNumber, author, labels, prBody });
  }
  return commits;
}

function inspectRangeMigrations({ baseTag, targetSha }) {
  let diffOutput;
  if (baseTag === "none") {
    diffOutput = git(["ls-tree", "-r", "--name-only", targetSha, "--", "migrations/"], {
      allowFail: true,
    });
    const filenames = diffOutput ? diffOutput.split("\n").filter(Boolean) : [];
    const files = filenames
      .filter((f) => /^migrations\/[^/]+\.sql$/i.test(f))
      .map((filename) => ({
        status: "A",
        filename,
        content: git(["show", `${targetSha}:${filename}`], { allowFail: true }),
      }));
    return analyzeMigrations(files);
  }

  diffOutput = git(["diff", "--name-status", `${baseTag}..${targetSha}`, "--", "migrations/"], {
    allowFail: true,
  });
  const lines = diffOutput ? diffOutput.split("\n").filter(Boolean) : [];
  const files = [];
  for (const line of lines) {
    const parts = line.split("\t");
    const status = (parts[0] ?? "").charAt(0);
    const filename = parts[parts.length - 1] ?? "";
    if (!/^migrations\/[^/]+\.sql$/i.test(filename)) continue;
    const content =
      status === "D" ? "" : git(["show", `${targetSha}:${filename}`], { allowFail: true });
    files.push({ status, filename, content });
  }
  return analyzeMigrations(files);
}

function writeGithubOutput(values) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  const content = `${Object.entries(values)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")}\n`;
  fs.appendFileSync(outPath, content, "utf8");
}

function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, markdown, "utf8");
  }
}

async function runPrepare() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const targetRef = (process.env.TARGET_REF || "main").trim();
  const bump = (process.env.RELEASE_BUMP || "auto").trim();
  const prereleaseId = (process.env.PRERELEASE_ID || "rc").trim();
  const customVersion = (process.env.CUSTOM_VERSION || "").trim();
  const dryRun = process.env.DRY_RUN === "true";
  const allowUnverifiedCi = process.env.ALLOW_UNVERIFIED_CI === "true";
  const notesOutputPath = process.env.RELEASE_NOTES_PATH || "/tmp/release-notes.md";

  if (!repo || !token) {
    throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN are required");
  }

  const targetSha = git(["rev-parse", `${targetRef}^{commit}`]);
  const mainRef = git(["rev-parse", "--verify", "origin/main"], { allowFail: true })
    ? "origin/main"
    : "main";

  try {
    execFileSync("git", ["merge-base", "--is-ancestor", targetSha, mainRef]);
  } catch {
    throw new Error(
      `Target ref "${targetRef}" (${targetSha}) is not an ancestor of ${mainRef}. Only commits merged to main can be released.`,
    );
  }

  const isRequestingPrerelease =
    bump === "prerelease" || (customVersion && parseSemverTag(customVersion)?.prerelease !== null);

  const exactTagsRaw = git(["tag", "--points-at", targetSha]);
  const exactReleaseTags = (exactTagsRaw ? exactTagsRaw.split("\n") : []).filter(
    (t) => parseSemverTag(t) !== null,
  );
  const blockingExactTags = isRequestingPrerelease
    ? exactReleaseTags
    : exactReleaseTags.filter((t) => parseSemverTag(t)?.prerelease === null);

  if (blockingExactTags.length > 0 && !customVersion) {
    const existingTag = blockingExactTags.sort((a, b) => compareSemver(b, a))[0];
    const message = `Commit ${targetSha.slice(0, 7)} already has release tag \`${existingTag}\`. Nothing to release.`;
    console.log(message);
    appendStepSummary(`## Release Skipped\n\n${message}\n`);
    writeGithubOutput({
      should_release: "false",
      target_sha: targetSha,
      last_tag: existingTag,
      next_tag: existingTag,
      effective_bump: "none",
      is_prerelease: String(parseSemverTag(existingTag)?.prerelease !== null),
      ci_run_id: "",
      has_migrations: "false",
    });
    return;
  }

  const mergedTagsRaw = git(["tag", "--merged", targetSha]);
  const mergedTags = mergedTagsRaw ? mergedTagsRaw.split("\n").filter(Boolean) : [];
  const { latestStable, latestAny } = findLatestTags(mergedTags);

  const inspectionBase = isRequestingPrerelease ? (latestAny ?? "none") : (latestStable ?? "none");

  const commits = await hydrateCommits({ repo, token, baseTag: inspectionBase, targetSha });
  if (commits.length === 0) {
    const message = `No new commits between \`${inspectionBase}\` and \`${targetSha.slice(0, 7)}\`.`;
    console.log(message);
    appendStepSummary(`## Release Skipped\n\n${message}\n`);
    writeGithubOutput({
      should_release: "false",
      target_sha: targetSha,
      last_tag: inspectionBase,
      next_tag: inspectionBase,
      effective_bump: "none",
      is_prerelease: "false",
      ci_run_id: "",
      has_migrations: "false",
    });
    return;
  }

  const inferredBump = inferSemverBump(commits);
  const versionPlan = computeNextVersion({
    latestStable,
    latestAny,
    bump,
    prereleaseId,
    customVersion,
    inferredBump,
  });

  const existingTagCheck = git(["tag", "--list", versionPlan.nextTag]);
  if (existingTagCheck === versionPlan.nextTag) {
    throw new Error(`Tag "${versionPlan.nextTag}" already exists in the repository.`);
  }

  const migrations = inspectRangeMigrations({
    baseTag: versionPlan.baseTag,
    targetSha,
  });

  const ci = await findVerifiedCiRun({ repo, sha: targetSha, token });
  if (!ci.found && !allowUnverifiedCi && !dryRun) {
    throw new Error(
      `No passing CI push run found for ${targetSha} on main. Wait for CI to finish or set allow_unverified_ci=true to override.`,
    );
  }

  const notes = renderReleaseNotes({
    repo,
    lastTag: versionPlan.baseTag,
    nextTag: versionPlan.nextTag,
    commits,
    migrations,
  });

  fs.mkdirSync(path.dirname(notesOutputPath), { recursive: true });
  fs.writeFileSync(notesOutputPath, notes, "utf8");

  const summaryLines = [
    `## Release Plan${dryRun ? " (Dry Run)" : ""}`,
    "",
    "| Field | Value |",
    "|---|---|",
    `| Target commit | \`${targetSha.slice(0, 12)}\` (from \`${targetRef}\`) |`,
    `| Previous tag | \`${versionPlan.baseTag}\` |`,
    `| Next tag | \`${versionPlan.nextTag}\` (${versionPlan.isPrerelease ? "prerelease" : "stable"}) |`,
    `| Bump | \`${versionPlan.effectiveBump}\` (requested: \`${bump}\`, inferred: \`${inferredBump}\`) |`,
    `| Commits included | ${commits.length} |`,
    `| CI verification | ${ci.found ? `Passed ([run #${ci.runId}](${ci.runUrl}))` : allowUnverifiedCi ? "Not verified (overridden)" : "Not verified (dry run)"} |`,
    `| Pre-built bundle artifact | ${ci.hasBundleArtifact ? "Available (infra will reuse without rebuilding)" : "Not available (infra will build from source)"} |`,
    `| D1 SQL migrations | ${migrations.hasMigrations ? `${migrations.files.length} file(s)${migrations.hasDestructive ? " (WARNING: destructive or modified)" : ""}` : "None"} |`,
    "",
    "---",
    "",
    notes,
  ];
  appendStepSummary(`${summaryLines.join("\n")}\n`);

  writeGithubOutput({
    should_release: "true",
    target_sha: targetSha,
    last_tag: versionPlan.baseTag,
    next_tag: versionPlan.nextTag,
    effective_bump: versionPlan.effectiveBump,
    is_prerelease: String(versionPlan.isPrerelease),
    ci_run_id: ci.runId ?? "",
    has_migrations: String(migrations.hasMigrations),
  });

  console.log(
    `Prepared release ${versionPlan.nextTag} at ${targetSha} (bump=${versionPlan.effectiveBump}, commits=${commits.length}, ci_run_id=${ci.runId ?? "none"})`,
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const command = process.argv[2];
  if (command !== "prepare") {
    console.error("Usage: node scripts/ci/release.mjs prepare");
    process.exit(1);
  }
  runPrepare().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
