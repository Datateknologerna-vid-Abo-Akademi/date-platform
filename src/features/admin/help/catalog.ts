import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import type { PermissionKey } from "@/platform/permissions";
import { getAdminCopy } from "../copy/shell";
import type { VisibleAdminNavGroup } from "../nav";
import { COMMUNITY_HELP_ENTRIES } from "./catalog-community";
import { CONTENT_HELP_ENTRIES } from "./catalog-content";
import { FINANCE_HELP_ENTRIES } from "./catalog-finance";
import { MEDIA_HELP_ENTRIES } from "./catalog-media";
import { SETTINGS_HELP_ENTRIES } from "./catalog-settings";
import { WORKSPACE_HELP_ENTRIES } from "./catalog-workspace";
import type {
  AdminHelpEntry,
  AdminPageKind,
  AdminTourStepDefinition,
  ResolvedTourStep,
} from "./types";
import { COMMON_PAGE_TOUR_STEPS, SHELL_TOUR_STEPS } from "./ui-copy";

export const ADMIN_HELP_CATALOG: readonly AdminHelpEntry[] = [
  ...WORKSPACE_HELP_ENTRIES,
  ...CONTENT_HELP_ENTRIES,
  ...MEDIA_HELP_ENTRIES,
  ...COMMUNITY_HELP_ENTRIES,
  ...FINANCE_HELP_ENTRIES,
  ...SETTINGS_HELP_ENTRIES,
];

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

/**
 * Builds the ordered list of visual spotlight steps for the active admin screen.
 * - On `/admin` overview: shell chrome + overview dashboard panels.
 * - On any app screen: page header overview for that specific app + live page
 *   controls (actions, section tabs, search/filters, table, language tabs,
 *   editor, save footer, danger zone) + app-specific spotlight steps.
 * - When `scope === "shell"`: pure admin layout walkthrough from any page.
 */
export function buildAdminTourSteps(params: {
  pathname: string;
  locale: SupportedLocale;
  scope?: "page" | "shell";
}): ResolvedTourStep[] {
  const { pathname, locale, scope = "page" } = params;
  if (scope === "shell") {
    return SHELL_TOUR_STEPS.map((step) => resolveStep(step, locale));
  }

  const entry = getAdminHelpEntry(pathname);
  const pageKind = getAdminPageKind(pathname, entry);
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

  const appSpecific = (entry?.tourSteps ?? []).filter(
    (step) => !step.pageKinds || step.pageKinds.includes(pageKind),
  );
  const commonMatching = COMMON_PAGE_TOUR_STEPS.filter(
    (step) => !step.pageKinds || step.pageKinds.includes(pageKind),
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

export function filterHelpEntriesByQuery(
  entries: readonly AdminHelpEntry[],
  query: string,
  locale: SupportedLocale,
): AdminHelpEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...entries];
  const copy = getAdminCopy(locale);

  return entries.filter((entry) => {
    const localizedLabel = copy.nav[entry.label] ?? entry.label;
    const haystack = [
      entry.label,
      localizedLabel,
      entry.prefix,
      entry.summary.en,
      entry.summary.sv,
      entry.summary.fi,
      ...entry.tasks.flatMap((task) => [task.title.en, task.title.sv, task.title.fi]),
      ...(entry.keywords ?? []),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}
