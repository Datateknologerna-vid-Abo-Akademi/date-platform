import type { SupportedLocale } from "@associations/schema";

export type LocalizedText = Record<SupportedLocale, string>;
export type LocalizedList = Record<SupportedLocale, readonly string[]>;

export type AdminHelpMode = "guide" | "tour" | "start" | "directory";

export type AdminPageKind = "overview" | "list" | "create" | "detail" | "subpage";

export type TourStepPlacement = "auto" | "top" | "bottom" | "left" | "right" | "center";

export interface AdminTourStepDefinition {
  id: string;
  /** CSS selector(s) tried in order to find the live element to spotlight. Omit for a centered step. */
  selectors?: readonly string[];
  /** When set, only include this step on matching page kinds. */
  pageKinds?: readonly AdminPageKind[];
  /**
   * When set, only include this step on matching nested subpage segments
   * (e.g. `"bookings"`, `"signatures"`, `"invoices"`). Use `"root"` for screens
   * directly under the app prefix (not inside a known subpage). Defaults to `["root"]`
   * unless `pageKinds` explicitly includes `"subpage"`.
   */
  subpages?: readonly string[];
  /**
   * When set, only include this step when the active `?tab=` query matches one of these values.
   * Use `"default"` for screens with no `?tab=` query parameter.
   */
  tabs?: readonly string[];
  /** IDs of `COMMON_PAGE_TOUR_STEPS` that this specific step supersedes on the active screen. */
  replacesCommonIds?: readonly string[];
  /** Skip this step if none of the selectors match a visible DOM element. */
  optionalIfMissing?: boolean;
  /** Temporarily open the mobile sidebar drawer when spotlighting the sidebar on narrow screens. */
  requiresSidebar?: boolean;
  placement?: TourStepPlacement;
  title: LocalizedText;
  body: LocalizedText;
  tip?: LocalizedText;
}

export interface AdminHelpSubpageIntro {
  title: LocalizedText;
  body: LocalizedText;
  tip?: LocalizedText;
}

export interface AdminHelpTask {
  id: string;
  title: LocalizedText;
  steps: LocalizedList;
}

export interface AdminHelpEntry {
  prefix: string;
  /** Key matching `ADMIN_COPY_BY_LOCALE[locale].nav` (or a clear fallback label). */
  label: string;
  group: "Workspace" | "Content" | "Community" | "Finance" | "Settings";
  /** Concise one-sentence summary of what this app manages. */
  summary: LocalizedText;
  /** Step-by-step recipes for the common jobs board members do in this app. */
  tasks: readonly AdminHelpTask[];
  /** Important rules, edge cases, and gotchas that replace external docs. */
  rules: LocalizedList;
  /** Plain-language summary of permissions and visibility rules for this app. */
  permissionsNote: LocalizedText;
  /** Additional keywords (across en/sv/fi) that help directory search find this app. */
  keywords?: readonly string[];
  /** Prefixes of closely related admin apps to surface as quick cross-links. */
  relatedPrefixes?: readonly string[];
  /** Tailored headers/explanations for nested subpage routes (keyed by subpage segment). */
  subpageIntros?: Readonly<Record<string, AdminHelpSubpageIntro>>;
  /** App-specific visual spotlight steps merged with page-pattern steps. */
  tourSteps?: readonly AdminTourStepDefinition[];
}

export interface AdminHelpAccessCapability {
  id: string;
  label: string;
  granted: boolean;
}

export interface AdminHelpAccessSummary {
  capabilities: readonly AdminHelpAccessCapability[];
  isReadOnly: boolean;
  hasRestrictedActions: boolean;
  allGranted: boolean;
  lifetimeScoped: boolean;
}

export interface AdminHelpSearchMatch {
  entry: AdminHelpEntry;
  score: number;
  matchedTaskTitles: readonly string[];
  matchedRule: string | null;
}

export interface AdminHelpConcept {
  id: string;
  title: LocalizedText;
  body: LocalizedText;
}

export interface AdminHelpStarterStep {
  text: LocalizedText;
  /** When set, this step is only shown if at least one listed app prefix is enabled & accessible. */
  requiresAnyPrefix?: readonly string[];
}

export interface AdminHelpStarterPath {
  id: string;
  title: LocalizedText;
  description: LocalizedText;
  prefixes: readonly string[];
  steps: readonly AdminHelpStarterStep[];
}

export interface AdminHelpSearchChip {
  id: string;
  label: LocalizedText;
  query: LocalizedText;
}

export interface ResolvedTourStep {
  id: string;
  selectors: readonly string[];
  optionalIfMissing: boolean;
  requiresSidebar: boolean;
  placement: TourStepPlacement;
  title: string;
  body: string;
  tip?: string;
}

export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type CardPlacement = "top" | "bottom" | "left" | "right" | "center" | "sheet";

export interface CardLayout {
  placement: CardPlacement;
  top: number;
  left: number;
  width: number;
  /** Arrow offset along the shared edge, in pixels from the card's left/top. */
  arrowOffset: number | null;
}
