export interface LabelSpec {
  name: string;
  color: string;
  description: string;
}

export interface ParsedConventionalTitle {
  valid: boolean;
  type: string | null;
  scope: string | null;
  breaking: boolean;
  description: string;
}

export interface PullRequestFile {
  filename: string;
  additions: number;
  deletions: number;
  status?: string;
}

export interface PullRequestUser {
  login: string;
  type?: string;
}

export interface PullRequestSnapshot {
  number: number;
  title: string;
  body?: string | null;
  draft?: boolean;
  user?: PullRequestUser | null;
  assignees?: Array<{ login: string }>;
  labels?: Array<{ name: string }>;
}

export interface PrSizeResult {
  label: string;
  changedLines: number;
  ignoredFiles: string[];
}

export interface TitleCheckResult {
  valid: boolean;
  skippedForDraft: boolean;
  message: string;
  parsed: ParsedConventionalTitle;
}

export interface PrMetadataPlan {
  labelsToAdd: string[];
  labelsToRemove: string[];
  assigneeToAdd: string | null;
  size: PrSizeResult;
  titleCheck: TitleCheckResult;
  reviewHighlights: string[];
}

export const CONVENTIONAL_TYPES: readonly string[];

export function parseConventionalTitle(title: string): ParsedConventionalTitle;
export function isBotUser(user: PullRequestUser | null | undefined): boolean;
export function isGeneratedOrIgnoredForSize(filePath: string): boolean;
export function computePrSizeLabel(files: readonly PullRequestFile[]): PrSizeResult;
export function computeTitleLabels(input: {
  title: string;
  body?: string | null;
  authorLogin?: string | null;
}): string[];
export function computePathLabels(files: readonly PullRequestFile[]): string[];
export function evaluatePrTitle(input: { title: string; draft?: boolean }): TitleCheckResult;
export function planPrMetadataUpdates(input: {
  pr: PullRequestSnapshot;
  files: readonly PullRequestFile[];
}): PrMetadataPlan;
export function loadLabelCatalog(catalogPath?: string): LabelSpec[];
export function formatPrMetadataSummary(input: {
  pr: PullRequestSnapshot;
  plan: PrMetadataPlan;
  applied: {
    addedLabels: string[];
    removedLabels: string[];
    assignedUser: string | null;
    assigneeNote: string | null;
  };
}): string;
