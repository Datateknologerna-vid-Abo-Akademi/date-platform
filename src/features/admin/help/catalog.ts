import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import type { PermissionKey } from "@/platform/permissions";
import { getAdminCopy } from "../copy/shell";
import type { VisibleAdminNavGroup } from "../nav";
import catalogData from "./catalog-data.json";
import type {
  AdminHelpEntry,
  AdminHelpSearchMatch,
  AdminPageKind,
  AdminTourStepDefinition,
  ResolvedTourStep,
} from "./types";
import { COMMON_PAGE_TOUR_STEPS, SHELL_TOUR_STEPS } from "./ui-copy";

export const ADMIN_HELP_CATALOG: readonly AdminHelpEntry[] =
  catalogData as readonly AdminHelpEntry[];

const KNOWN_SUBPAGE_SEGMENTS = new Set([
  "bookings",
  "settings",
  "polls",
  "guests",
  "categories",
  "assignments",
  "history",
  "submissions",
  "recipients",
  "signatures",
  "invoices",
  "clients",
  "tokens",
  "audit",
]);

function normalizePathname(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function extractActiveTab(searchStr?: string): string {
  if (!searchStr) return "default";
  try {
    const raw = searchStr.startsWith("?") ? searchStr.slice(1) : searchStr;
    const tab = new URLSearchParams(raw).get("tab")?.trim();
    return tab || "default";
  } catch {
    return "default";
  }
}

export function getAdminHelpEntry(pathname: string): AdminHelpEntry | null {
  const normalized = normalizePathname(pathname);
  const matches = ADMIN_HELP_CATALOG.filter((entry) =>
    entry.prefix === "/admin"
      ? normalized === "/admin"
      : normalized === entry.prefix || normalized.startsWith(`${entry.prefix}/`),
  ).sort((a, b) => b.prefix.length - a.prefix.length);
  return matches[0] ?? null;
}

export function getAdminPageKind(pathname: string, entry: AdminHelpEntry | null): AdminPageKind {
  const normalized = normalizePathname(pathname);
  if (normalized === "/admin") return "overview";
  if (!entry) return "list";
  if (normalized === entry.prefix) return "list";
  const tail = normalized.slice(entry.prefix.length + 1);
  const segments = tail.split("/").filter(Boolean);
  if (segments.length === 0) return "list";
  if (segments[segments.length - 1] === "new") return "create";
  if (segments.length === 1 && KNOWN_SUBPAGE_SEGMENTS.has(segments[0] ?? "")) {
    return "subpage";
  }
  return "detail";
}

function resolveStep(step: AdminTourStepDefinition, locale: SupportedLocale): ResolvedTourStep {
  return {
    id: step.id,
    selectors: step.selectors ?? [],
    optionalIfMissing: Boolean(step.optionalIfMissing),
    requiresSidebar: Boolean(step.requiresSidebar),
    placement: step.placement ?? "auto",
    title: step.title[locale],
    body: step.body[locale],
    tip: step.tip?.[locale],
  };
}

function stepMatchesContext(
  step: AdminTourStepDefinition,
  pageKind: AdminPageKind,
  activeTab: string,
): boolean {
  if (step.pageKinds && !step.pageKinds.includes(pageKind)) return false;
  if (step.tabs && !step.tabs.includes(activeTab)) return false;
  return true;
}

/**
 * Builds the ordered list of visual spotlight steps for the active admin screen.
 * - On `/admin` overview: shell chrome + overview dashboard panels.
 * - On any app screen: page header overview for that specific app + app-specific
 *   spotlight steps (filtered by page kind and `?tab=`) + matching live page controls.
 * - When `scope === "shell"`: pure admin layout walkthrough from any page.
 */
export function buildAdminTourSteps(params: {
  pathname: string;
  searchStr?: string;
  locale: SupportedLocale;
  scope?: "page" | "shell";
}): ResolvedTourStep[] {
  const { pathname, searchStr, locale, scope = "page" } = params;
  if (scope === "shell") {
    return SHELL_TOUR_STEPS.map((step) => resolveStep(step, locale));
  }

  const entry = getAdminHelpEntry(pathname);
  const pageKind = getAdminPageKind(pathname, entry);
  const activeTab = extractActiveTab(searchStr);
  const copy = getAdminCopy(locale);

  if (pageKind === "overview") {
    const overviewSteps = (entry?.tourSteps ?? []).map((step) => resolveStep(step, locale));
    const sidebarStep = SHELL_TOUR_STEPS[0];
    const remainingShell = SHELL_TOUR_STEPS.slice(1);
    return [
      ...(sidebarStep ? [resolveStep(sidebarStep, locale)] : []),
      ...overviewSteps,
      ...remainingShell.map((step) => resolveStep(step, locale)),
    ];
  }

  const steps: ResolvedTourStep[] = [];
  if (entry) {
    const localizedLabel = copy.nav[entry.label] ?? entry.label;
    steps.push({
      id: `app-intro-${entry.prefix}`,
      selectors: ['[data-admin-tour="page-header"]', "main h1"],
      optionalIfMissing: false,
      requiresSidebar: false,
      placement: "bottom",
      title: localizedLabel,
      body: entry.summary[locale],
      tip: entry.rules[locale][0],
    });
  }

  const appSpecific = (entry?.tourSteps ?? []).filter((step) =>
    stepMatchesContext(step, pageKind, activeTab),
  );
  const commonMatching = COMMON_PAGE_TOUR_STEPS.filter((step) =>
    stepMatchesContext(step, pageKind, activeTab),
  );

  for (const step of [...appSpecific, ...commonMatching]) {
    steps.push(resolveStep(step, locale));
  }

  return steps;
}

export function getAccessibleHelpEntries(
  navGroups: readonly VisibleAdminNavGroup[],
  permissions?: readonly PermissionKey[],
  association?: Pick<AssociationConfig, "features">,
): AdminHelpEntry[] {
  const granted = permissions ? new Set(permissions) : null;
  const visiblePrefixes = new Set<string>();
  for (const group of navGroups) {
    for (const item of group.items) {
      if (!item.visible) continue;
      if (item.sections && item.sections.length > 0 && granted && association) {
        for (const section of item.sections) {
          const featureOk = section.feature === undefined || association.features[section.feature];
          const permOk = section.permissions.some((key) => granted.has(key));
          if (featureOk && permOk) visiblePrefixes.add(section.to);
        }
      } else {
        visiblePrefixes.add(item.to);
        for (const prefix of item.matchPrefixes ?? []) {
          visiblePrefixes.add(prefix);
        }
      }
    }
  }
  return ADMIN_HELP_CATALOG.filter((entry) => visiblePrefixes.has(entry.prefix));
}

export function getRelatedHelpEntries(
  entry: AdminHelpEntry | null,
  accessibleEntries: readonly AdminHelpEntry[],
): AdminHelpEntry[] {
  if (!entry?.relatedPrefixes?.length) return [];
  const byPrefix = new Map(accessibleEntries.map((item) => [item.prefix, item]));
  const result: AdminHelpEntry[] = [];
  for (const prefix of entry.relatedPrefixes) {
    const match = byPrefix.get(prefix);
    if (match && match.prefix !== entry.prefix) {
      result.push(match);
    }
  }
  return result;
}

/**
 * Multi-word, trilingual full-text search across app labels, summaries, task
 * titles, task steps, rules, permissions notes, and keywords.
 * Returns ranked matches along with matched task titles or rules so the UI can
 * explain why an app matched.
 */
export function searchHelpEntries(
  entries: readonly AdminHelpEntry[],
  query: string,
  locale: SupportedLocale,
): AdminHelpSearchMatch[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return entries.map((entry) => ({
      entry,
      score: 0,
      matchedTaskTitles: [],
      matchedRule: null,
    }));
  }

  const copy = getAdminCopy(locale);
  const matches: AdminHelpSearchMatch[] = [];

  for (const entry of entries) {
    const localizedLabel = copy.nav[entry.label] ?? entry.label;
    const titleHaystack = `${entry.label} ${localizedLabel} ${entry.prefix}`.toLowerCase();
    const keywordHaystack = (entry.keywords ?? []).join(" ").toLowerCase();
    const summaryHaystack =
      `${entry.summary.en} ${entry.summary.sv} ${entry.summary.fi}`.toLowerCase();
    const taskHaystack = entry.tasks
      .flatMap((task) => [
        task.title.en,
        task.title.sv,
        task.title.fi,
        ...task.steps.en,
        ...task.steps.sv,
        ...task.steps.fi,
      ])
      .join(" ")
      .toLowerCase();
    const ruleHaystack = [...entry.rules.en, ...entry.rules.sv, ...entry.rules.fi]
      .join(" ")
      .toLowerCase();
    const permHaystack =
      `${entry.permissionsNote.en} ${entry.permissionsNote.sv} ${entry.permissionsNote.fi}`.toLowerCase();

    const fullHaystack = `${titleHaystack} ${keywordHaystack} ${summaryHaystack} ${taskHaystack} ${ruleHaystack} ${permHaystack}`;
    if (!tokens.every((token) => fullHaystack.includes(token))) {
      continue;
    }

    let score = 0;
    for (const token of tokens) {
      if (titleHaystack.includes(token)) score += 12;
      if (keywordHaystack.includes(token)) score += 8;
      if (summaryHaystack.includes(token)) score += 5;
      if (taskHaystack.includes(token)) score += 4;
      if (ruleHaystack.includes(token)) score += 3;
      if (permHaystack.includes(token)) score += 2;
    }

    const matchedTaskTitles: string[] = [];
    for (const task of entry.tasks) {
      const singleTaskHaystack = [
        task.title.en,
        task.title.sv,
        task.title.fi,
        ...task.steps.en,
        ...task.steps.sv,
        ...task.steps.fi,
      ]
        .join(" ")
        .toLowerCase();
      if (tokens.some((token) => singleTaskHaystack.includes(token))) {
        matchedTaskTitles.push(task.title[locale]);
      }
    }

    let matchedRule: string | null = null;
    for (let idx = 0; idx < entry.rules[locale].length; idx++) {
      const combinedRule = [
        entry.rules.en[idx] ?? "",
        entry.rules.sv[idx] ?? "",
        entry.rules.fi[idx] ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (tokens.some((token) => combinedRule.includes(token))) {
        matchedRule = entry.rules[locale][idx] ?? null;
        break;
      }
    }

    matches.push({ entry, score, matchedTaskTitles, matchedRule });
  }

  return matches.sort((a, b) => b.score - a.score);
}

export function filterHelpEntriesByQuery(
  entries: readonly AdminHelpEntry[],
  query: string,
  locale: SupportedLocale,
): AdminHelpEntry[] {
  return searchHelpEntries(entries, query, locale).map((match) => match.entry);
}
