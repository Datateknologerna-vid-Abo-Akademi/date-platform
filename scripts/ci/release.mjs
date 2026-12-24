#!/usr/bin/env node
/**
 * Release planner for DaTe Platform.
 *
 * Computes the next SemVer tag, verifies the target commit on `main` and its
 * `ci.yml` run, and builds a migration warning notice when `migrations/*.sql`
 * changed. GitHub's native `gh release create --generate-notes` (configured by
 * `.github/release.yml`) generates the categorized changelog.
 *
 * Usage:
 *   node scripts/ci/release.mjs prepare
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

const DESTRUCTIVE_SQL_PATTERNS = [
  { label: "DROP TABLE", pattern: /\bDROP\s+TABLE\b/i },
  { label: "DROP COLUMN", pattern: /\bDROP\s+COLUMN\b/i },
  { label: "ALTER TABLE ... RENAME", pattern: /\bALTER\s+TABLE\b[^;]*\bRENAME\b/i },
  { label: "TRUNCATE", pattern: /\bTRUNCATE\b/i },
  { label: "DELETE FROM", pattern: /\bDELETE\s+FROM\b/i },
];

export function parseSemverTag(tag) {
  const trimmed = String(tag ?? "").trim();
  const match = SEMVER_TAG_RE.exec(trimmed);
  if (!match) return null;
  const prerelease = match[4] ?? null;
  const preMatch = prerelease ? PRERELEASE_NUM_RE.exec(prerelease) : null;
  return {
    raw: trimmed,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
    prereleaseId: preMatch ? preMatch[1] : prerelease,
    prereleaseNum: preMatch ? Number(preMatch[2]) : null,
  };
}

export function compareSemver(a, b) {
  const left = parseSemverTag(a);
  const right = parseSemverTag(b);
  if (!left || !right) throw new Error(`Cannot compare non-SemVer tags: "${a}" vs "${b}"`);
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  if (left.prerelease === right.prerelease) return 0;
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;
  const aParts = left.prerelease.split(".");
  const bParts = right.prerelease.split(".");
  for (let i = 0; i < Math.max(aParts.length, bParts.length); i += 1) {
    const l = aParts[i];
    const r = bParts[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNum = /^\d+$/.test(l);
    const rNum = /^\d+$/.test(r);
    if (lNum && rNum) return Number(l) - Number(r);
    if (lNum) return -1;
    if (rNum) return 1;
    return l < r ? -1 : 1;
  }
  return 0;
}

export function findLatestTags(tagNames) {
  const valid = tagNames
    .filter((t) => parseSemverTag(t) !== null)
    .sort((a, b) => compareSemver(b, a));
  return {
    latestStable: valid.find((t) => parseSemverTag(t)?.prerelease === null) ?? null,
    latestAny: valid[0] ?? null,
  };
}

export function inferSemverBump(commits) {
  let hasMinor = false;
  for (const commit of commits) {
    const labels = (commit.labels ?? []).map((l) => l.toLowerCase());
    if (labels.includes("ignore-for-release")) continue;
    const subject = String(commit.subject ?? "").replace(TRAILING_PR_NUM_RE, "");
    const match = CONVENTIONAL_RE.exec(subject);
    if (
      labels.includes("breaking") ||
      match?.[3] === "!" ||
      BREAKING_BODY_RE.test(String(commit.body ?? "")) ||
      BREAKING_BODY_RE.test(String(commit.prBody ?? ""))
    ) {
      return "major";
    }
    const type = match?.[1]?.toLowerCase() ?? "";
    if (
      labels.includes("enhancement") ||
      labels.includes("feature") ||
      type === "feat" ||
      type === "feature"
    ) {
      hasMinor = true;
    }
  }
  return hasMinor ? "minor" : "patch";
}

function bumpStableSemver(baseTag, bump) {
  if (!baseTag) return "v1.0.0";
  const parsed = parseSemverTag(baseTag);
  if (!parsed) throw new Error(`Invalid base SemVer tag: "${baseTag}"`);
  if (bump === "major") return `v${parsed.major + 1}.0.0`;
  if (bump === "minor") return `v${parsed.major}.${parsed.minor + 1}.0`;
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
    const anyCore = parsedAny ? `v${parsedAny.major}.${parsedAny.minor}.${parsedAny.patch}` : null;
    const anyAheadOfStable =
      parsedAny?.prerelease !== null &&
      anyCore !== null &&
      (parsedStable === null || compareSemver(anyCore, parsedStable.raw) > 0);
    const baseCore = bumpStableSemver(latestStable, inferredBump);

    if (
      anyAheadOfStable &&
      parsedAny.prereleaseId === cleanId &&
      compareSemver(baseCore, anyCore) <= 0
    ) {
      return {
        nextTag: `${anyCore}-${cleanId}.${(parsedAny.prereleaseNum ?? 0) + 1}`,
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

export function analyzeMigrations(migrationFiles) {
  const analyzed = [];
  const allWarnings = [];
  for (const file of migrationFiles) {
    const normalized = file.filename.replace(/\\/g, "/");
    if (!/^migrations\/[^/]+\.sql$/i.test(normalized)) continue;
    const warnings = [];
    if (file.status === "D") warnings.push(`${normalized}: migration file deleted`);
    else if (file.status === "M") warnings.push(`${normalized}: existing migration file modified`);
    const stripped = String(file.content ?? "")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/--[^\n]*/g, " ");
    for (const rule of DESTRUCTIVE_SQL_PATTERNS) {
      if (rule.pattern.test(stripped)) warnings.push(`${normalized}: contains ${rule.label}`);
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

export function formatMigrationNotice(migrations) {
  if (!migrations?.hasMigrations) return "";
  const lines = ["## Database Migrations", ""];
  if (migrations.hasDestructive) {
    lines.push(
      "> [!WARNING]",
      "> This release includes potentially destructive or modified D1 SQL migrations. Review before rolling out to production:",
      ...migrations.warnings.map((w) => `> - \`${w}\``),
      "",
    );
  }
  for (const file of migrations.files) {
    lines.push(`- \`[${file.status}] ${file.filename}\``);
  }
  return `${lines.join("\n")}\n`;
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
  if (!res.ok) throw new Error(`GitHub API GET ${url} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

async function findVerifiedCiRun({ repo, sha, token }) {
  const data = await githubJson(
    `https://api.github.com/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&event=push&status=completed&per_page=10`,
    token,
  );
  const passed = (data?.workflow_runs ?? []).find((r) => r.conclusion === "success");
  if (!passed) return { found: false, runId: null, runUrl: null, hasBundleArtifact: false };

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

function inspectRangeMigrations({ baseTag, targetSha }) {
  if (baseTag === "none") {
    const out = git(["ls-tree", "-r", "--name-only", targetSha, "--", "migrations/"], {
      allowFail: true,
    });
    const files = (out ? out.split("\n") : [])
      .filter((f) => /^migrations\/[^/]+\.sql$/i.test(f))
      .map((filename) => ({
        status: "A",
        filename,
        content: git(["show", `${targetSha}:${filename}`], { allowFail: true }),
      }));
    return analyzeMigrations(files);
  }
  const out = git(["diff", "--name-status", `${baseTag}..${targetSha}`, "--", "migrations/"], {
    allowFail: true,
  });
  const files = [];
  for (const line of out ? out.split("\n").filter(Boolean) : []) {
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

function writeOutputs(values, summaryMarkdown) {
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `${Object.entries(values)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n")}\n`,
      "utf8",
    );
  }
  if (process.env.GITHUB_STEP_SUMMARY && summaryMarkdown) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown, "utf8");
  }
}

async function runPrepare() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN are required");

  const targetRef = (process.env.TARGET_REF || "main").trim();
  const bump = (process.env.RELEASE_BUMP || "auto").trim();
  const prereleaseId = (process.env.PRERELEASE_ID || "rc").trim();
  const customVersion = (process.env.CUSTOM_VERSION || "").trim();
  const dryRun = process.env.DRY_RUN === "true";
  const allowUnverifiedCi = process.env.ALLOW_UNVERIFIED_CI === "true";
  const migrationNotesPath = process.env.MIGRATION_NOTES_PATH || "/tmp/migration-notes.md";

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
  const exactTags = (git(["tag", "--points-at", targetSha]) || "")
    .split("\n")
    .filter((t) => parseSemverTag(t) !== null);
  const blockingTags = isRequestingPrerelease
    ? exactTags
    : exactTags.filter((t) => parseSemverTag(t)?.prerelease === null);

  if (blockingTags.length > 0 && !customVersion) {
    const existingTag = blockingTags.sort((a, b) => compareSemver(b, a))[0];
    const msg = `Commit ${targetSha.slice(0, 7)} already has release tag \`${existingTag}\`. Nothing to release.`;
    console.log(msg);
    writeOutputs(
      {
        should_release: "false",
        target_sha: targetSha,
        last_tag: existingTag,
        next_tag: existingTag,
        effective_bump: "none",
        is_prerelease: String(parseSemverTag(existingTag)?.prerelease !== null),
        ci_run_id: "",
        has_migrations: "false",
      },
      `## Release Skipped\n\n${msg}\n`,
    );
    return;
  }

  const mergedTags = (git(["tag", "--merged", targetSha]) || "").split("\n").filter(Boolean);
  const { latestStable, latestAny } = findLatestTags(mergedTags);
  const inspectionBase = isRequestingPrerelease ? (latestAny ?? "none") : (latestStable ?? "none");
  const range = inspectionBase === "none" ? targetSha : `${inspectionBase}..${targetSha}`;
  const shas = (git(["log", "--first-parent", "--format=%H", range]) || "")
    .split("\n")
    .filter(Boolean);

  if (shas.length === 0) {
    const msg = `No new commits between \`${inspectionBase}\` and \`${targetSha.slice(0, 7)}\`.`;
    console.log(msg);
    writeOutputs(
      {
        should_release: "false",
        target_sha: targetSha,
        last_tag: inspectionBase,
        next_tag: inspectionBase,
        effective_bump: "none",
        is_prerelease: "false",
        ci_run_id: "",
        has_migrations: "false",
      },
      `## Release Skipped\n\n${msg}\n`,
    );
    return;
  }

  const commits = shas.map((sha) => ({
    sha,
    subject: git(["log", "-1", "--format=%s", sha]),
    body: git(["log", "-1", "--format=%b", sha]),
  }));
  const inferredBump = inferSemverBump(commits);
  const versionPlan = computeNextVersion({
    latestStable,
    latestAny,
    bump,
    prereleaseId,
    customVersion,
    inferredBump,
  });

  if (git(["tag", "--list", versionPlan.nextTag]) === versionPlan.nextTag) {
    throw new Error(`Tag "${versionPlan.nextTag}" already exists in the repository.`);
  }

  const migrations = inspectRangeMigrations({ baseTag: versionPlan.baseTag, targetSha });
  const ci = await findVerifiedCiRun({ repo, sha: targetSha, token });
  if (!ci.found && !allowUnverifiedCi && !dryRun) {
    throw new Error(
      `No passing CI push run found for ${targetSha} on main. Wait for CI to finish or set allow_unverified_ci=true to override.`,
    );
  }

  const migrationNotice = formatMigrationNotice(migrations);
  if (migrationNotice) {
    fs.mkdirSync(path.dirname(migrationNotesPath), { recursive: true });
    fs.writeFileSync(migrationNotesPath, migrationNotice, "utf8");
  }

  const summary = [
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
    `| Pre-built bundle artifact | ${ci.hasBundleArtifact ? "Available" : "Not available"} |`,
    `| D1 SQL migrations | ${migrations.hasMigrations ? `${migrations.files.length} file(s)${migrations.hasDestructive ? " (WARNING: destructive or modified)" : ""}` : "None"} |`,
    "",
    migrationNotice,
  ].join("\n");

  writeOutputs(
    {
      should_release: "true",
      target_sha: targetSha,
      last_tag: versionPlan.baseTag,
      next_tag: versionPlan.nextTag,
      effective_bump: versionPlan.effectiveBump,
      is_prerelease: String(versionPlan.isPrerelease),
      ci_run_id: ci.runId ?? "",
      has_migrations: String(migrations.hasMigrations),
    },
    `${summary}\n`,
  );

  console.log(
    `Prepared release ${versionPlan.nextTag} at ${targetSha} (bump=${versionPlan.effectiveBump}, commits=${commits.length}, ci_run_id=${ci.runId ?? "none"})`,
  );
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  if (process.argv[2] !== "prepare") {
    console.error("Usage: node scripts/ci/release.mjs prepare");
    process.exit(1);
  }
  runPrepare().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
