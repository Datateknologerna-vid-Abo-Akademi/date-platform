export interface ParsedSemver {
  raw: string;
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
  prereleaseId: string | null;
  prereleaseNum: number | null;
}

export interface ReleaseCommitRecord {
  sha: string;
  subject: string;
  body?: string;
  labels?: string[];
  prBody?: string | null;
}

export interface MigrationFileInput {
  status: string;
  filename: string;
  content: string;
}

export interface MigrationAnalysis {
  files: Array<{ status: string; filename: string; warnings: string[] }>;
  hasMigrations: boolean;
  hasDestructive: boolean;
  warnings: string[];
}

export interface NextVersionPlan {
  nextTag: string;
  effectiveBump: "major" | "minor" | "patch" | "prerelease" | "custom";
  isPrerelease: boolean;
  baseTag: string;
}

export function parseSemverTag(tag: string): ParsedSemver | null;
export function compareSemver(a: string, b: string): number;
export function findLatestTags(tagNames: readonly string[]): {
  latestStable: string | null;
  latestAny: string | null;
};
export function inferSemverBump(
  commits: readonly ReleaseCommitRecord[],
): "major" | "minor" | "patch";
export function computeNextVersion(input: {
  latestStable: string | null;
  latestAny: string | null;
  bump: "auto" | "patch" | "minor" | "major" | "prerelease";
  prereleaseId?: string;
  customVersion?: string;
  inferredBump?: "major" | "minor" | "patch";
}): NextVersionPlan;
export function analyzeMigrations(files: readonly MigrationFileInput[]): MigrationAnalysis;
export function formatMigrationNotice(migrations: MigrationAnalysis): string;
