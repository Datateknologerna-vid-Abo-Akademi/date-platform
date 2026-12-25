import type { SupportedLocale } from "@associations/schema";
import { ArrowUpRight, BookOpen, Compass, Search, X } from "lucide-react";
import * as React from "react";
import { getAdminCopy } from "@/features/admin/copy";
import {
  ADMIN_HELP_SEARCH_CHIPS,
  type AdminHelpEntry,
  type AdminHelpMode,
  type AdminHelpSearchMatch,
  type AdminHelpUiCopy,
  searchHelpEntries,
} from "@/features/admin/help";
import { AdminHelpHeaderBar } from "./AdminHelpHeaderBar";

const GROUP_ORDER: readonly AdminHelpEntry["group"][] = [
  "Workspace",
  "Content",
  "Community",
  "Finance",
  "Settings",
];

export function AdminHelpDirectoryPanel({
  panelRef,
  closeRef,
  entries,
  currentPrefix,
  isModal,
  locale,
  uiCopy,
  onSelectEntry,
  onOpenAndTour,
  onStartShellTour,
  onChangeMode,
  onClose,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  closeRef?: React.RefObject<HTMLButtonElement | null>;
  entries: readonly AdminHelpEntry[];
  currentPrefix: string | null;
  isModal: boolean;
  locale: SupportedLocale;
  uiCopy: AdminHelpUiCopy;
  onSelectEntry: (entry: AdminHelpEntry) => void;
  onOpenAndTour: (prefix: string) => void;
  onStartShellTour: () => void;
  onChangeMode: (next: AdminHelpMode) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const searchId = React.useId();
  const adminCopy = getAdminCopy(locale);
  const HeadingTag = isModal ? "h1" : "h2";
  const hasQuery = query.trim().length > 0;

  const matches = React.useMemo(
    () => searchHelpEntries(entries, query, locale),
    [entries, query, locale],
  );

  // Only show suggested chips that match at least one app this user can access.
  const availableChips = React.useMemo(
    () =>
      ADMIN_HELP_SEARCH_CHIPS.filter(
        (chip) => searchHelpEntries(entries, chip.query[locale], locale).length > 0,
      ),
    [entries, locale],
  );

  const grouped = React.useMemo(() => {
    const byGroup = new Map<AdminHelpEntry["group"], AdminHelpSearchMatch[]>();
    for (const match of matches) {
      const list = byGroup.get(match.entry.group) ?? [];
      list.push(match);
      byGroup.set(match.entry.group, list);
    }
    return GROUP_ORDER.map((group) => ({
      group,
      label: adminCopy.groups[group] ?? group,
      items: byGroup.get(group) ?? [],
    })).filter((section) => section.items.length > 0);
  }, [matches, adminCopy.groups]);

  return (
    <div
      ref={panelRef}
      className={`admin-help-surface ${isModal ? "is-reader-panel" : "is-drawer-panel"}`}
    >
      <AdminHelpHeaderBar
        mode="directory"
        onChangeMode={onChangeMode}
        onClose={onClose}
        closeRef={closeRef}
        uiCopy={uiCopy}
      />

      <div
        role="tabpanel"
        aria-labelledby="admin-help-tab-directory"
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="border-b border-[var(--border)] px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <HeadingTag
                id="admin-help-title"
                className="text-base font-semibold tracking-tight text-stone-900"
              >
                {uiCopy.directory.heading}
              </HeadingTag>
              <p className="mt-0.5 text-xs text-stone-500">{uiCopy.directory.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={onStartShellTour}
              className="admin-secondary-button h-8 px-2.5 py-1 text-xs"
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              {uiCopy.directory.shellTourCta}
            </button>
          </div>

          <div className="relative mt-3">
            <label htmlFor={searchId} className="sr-only">
              {uiCopy.directory.searchLabel}
            </label>
            <Search
              className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-stone-400"
              aria-hidden="true"
            />
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={uiCopy.directory.searchPlaceholder}
              className="admin-input admin-help-search-input h-9 pr-8"
            />
            {hasQuery ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label={uiCopy.directory.clearSearch}
                className="absolute top-1.5 right-2 rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {!hasQuery && availableChips.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-stone-500">
                {uiCopy.directory.suggestedLabel}:
              </span>
              {availableChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setQuery(chip.query[locale])}
                  className="admin-help-spot-chip"
                >
                  {chip.label[locale]}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {matches.length === 0 ? (
            <p className="py-10 text-center text-sm text-stone-500">{uiCopy.directory.noResults}</p>
          ) : hasQuery ? (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-stone-500">
                {uiCopy.directory.matchesLabel} ({matches.length})
              </h3>
              <div className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)]">
                {matches.map((match) => (
                  <DirectoryRow
                    key={match.entry.prefix}
                    match={match}
                    isCurrent={match.entry.prefix === currentPrefix}
                    locale={locale}
                    title={adminCopy.nav[match.entry.label] ?? match.entry.label}
                    uiCopy={uiCopy}
                    onSelectEntry={onSelectEntry}
                    onOpenAndTour={onOpenAndTour}
                  />
                ))}
              </div>
            </section>
          ) : (
            grouped.map((section) => (
              <section key={section.group} className="space-y-2">
                <h3 className="text-xs font-semibold text-stone-500">{section.label}</h3>
                <div className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)]">
                  {section.items.map((match) => (
                    <DirectoryRow
                      key={match.entry.prefix}
                      match={match}
                      isCurrent={match.entry.prefix === currentPrefix}
                      locale={locale}
                      title={adminCopy.nav[match.entry.label] ?? match.entry.label}
                      uiCopy={uiCopy}
                      onSelectEntry={onSelectEntry}
                      onOpenAndTour={onOpenAndTour}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function DirectoryRow({
  match,
  isCurrent,
  locale,
  title,
  uiCopy,
  onSelectEntry,
  onOpenAndTour,
}: {
  match: AdminHelpSearchMatch;
  isCurrent: boolean;
  locale: SupportedLocale;
  title: string;
  uiCopy: AdminHelpUiCopy;
  onSelectEntry: (entry: AdminHelpEntry) => void;
  onOpenAndTour: (prefix: string) => void;
}) {
  const { entry, matchedTaskTitles, matchedRule } = match;
  return (
    <div className="admin-help-dir-row flex flex-col gap-2.5 px-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-stone-900">{title}</span>
          {isCurrent ? (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {uiCopy.directory.currentBadge}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 line-clamp-2 text-xs text-stone-600">{entry.summary[locale]}</p>
        {matchedTaskTitles.length > 0 ? (
          <p className="mt-1.5 text-[11px] font-medium text-stone-700">
            {matchedTaskTitles.slice(0, 2).join(" · ")}
          </p>
        ) : matchedRule ? (
          <p className="mt-1.5 line-clamp-1 text-[11px] text-stone-500">{matchedRule}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onSelectEntry(entry)}
          className="admin-secondary-button h-7 px-2.5 py-1 text-xs"
        >
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          {uiCopy.directory.readGuide}
        </button>
        <button
          type="button"
          onClick={() => onOpenAndTour(entry.prefix)}
          className="admin-primary-button h-7 px-2.5 py-1 text-xs"
        >
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          {uiCopy.directory.openAndTour}
        </button>
      </div>
    </div>
  );
}
