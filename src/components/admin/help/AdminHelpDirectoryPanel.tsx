import type { SupportedLocale } from "@associations/schema";
import { ArrowUpRight, BookOpen, Compass, Search } from "lucide-react";
import * as React from "react";
import { getAdminCopy } from "@/features/admin/copy";
import {
  type AdminHelpEntry,
  type AdminHelpMode,
  type AdminHelpUiCopy,
  filterHelpEntriesByQuery,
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
  entries,
  currentPrefix,
  locale,
  uiCopy,
  onSelectEntry,
  onOpenAndTour,
  onStartShellTour,
  onChangeMode,
  onClose,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  entries: readonly AdminHelpEntry[];
  currentPrefix: string | null;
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

  const filtered = React.useMemo(
    () => filterHelpEntriesByQuery(entries, query, locale),
    [entries, query, locale],
  );

  const grouped = React.useMemo(() => {
    const byGroup = new Map<AdminHelpEntry["group"], AdminHelpEntry[]>();
    for (const entry of filtered) {
      const list = byGroup.get(entry.group) ?? [];
      list.push(entry);
      byGroup.set(entry.group, list);
    }
    return GROUP_ORDER.map((group) => ({
      group,
      label: adminCopy.groups[group] ?? group,
      items: byGroup.get(group) ?? [],
    })).filter((section) => section.items.length > 0);
  }, [filtered, adminCopy.groups]);

  return (
    <div ref={panelRef} className="admin-help-surface is-reader-panel">
      <AdminHelpHeaderBar
        mode="directory"
        onChangeMode={onChangeMode}
        onClose={onClose}
        uiCopy={uiCopy}
      />

      <div className="border-b border-[var(--border)] px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1
              id="admin-help-title"
              className="text-lg font-semibold tracking-tight text-stone-900"
            >
              {uiCopy.directory.heading}
            </h1>
            <p className="mt-0.5 text-xs text-stone-500">{uiCopy.directory.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onStartShellTour}
            className="admin-secondary-button h-8 px-3 py-1 text-xs"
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
            className="admin-input admin-help-search-input h-9"
          />
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:px-6">
        {grouped.length === 0 ? (
          <p className="py-10 text-center text-sm text-stone-500">{uiCopy.directory.noResults}</p>
        ) : (
          grouped.map((section) => (
            <section key={section.group} className="space-y-2">
              <h2 className="text-xs font-semibold text-stone-500">{section.label}</h2>
              <div className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)]">
                {section.items.map((entry) => {
                  const isCurrent = entry.prefix === currentPrefix;
                  const title = adminCopy.nav[entry.label] ?? entry.label;
                  return (
                    <div
                      key={entry.prefix}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-stone-50/70"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-stone-900">{title}</span>
                          {isCurrent ? (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              {uiCopy.directory.currentBadge}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs text-stone-600">
                          {entry.summary[locale]}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectEntry(entry)}
                          className="admin-secondary-button h-8 px-2.5 py-1 text-xs"
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          {uiCopy.directory.readGuide}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenAndTour(entry.prefix)}
                          className="admin-primary-button h-8 px-2.5 py-1 text-xs"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          {uiCopy.directory.openAndTour}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
