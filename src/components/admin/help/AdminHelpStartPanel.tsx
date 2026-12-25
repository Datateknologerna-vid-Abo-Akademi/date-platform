import type { SupportedLocale } from "@associations/schema";
import { ArrowUpRight, CheckCircle2, ChevronDown, Compass } from "lucide-react";
import * as React from "react";
import { getAdminCopy } from "@/features/admin/copy";
import {
  ADMIN_HELP_CONCEPTS,
  type AdminHelpEntry,
  type AdminHelpMode,
  type AdminHelpUiCopy,
  getAccessibleStarterPaths,
} from "@/features/admin/help";
import { AdminHelpHeaderBar } from "./AdminHelpHeaderBar";

export function AdminHelpStartPanel({
  panelRef,
  closeRef,
  accessibleEntries,
  completedTours,
  currentPrefix,
  isModal,
  locale,
  uiCopy,
  onStartPageTour,
  onStartShellTour,
  onOpenPage,
  onSelectEntry,
  onChangeMode,
  onClose,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  closeRef?: React.RefObject<HTMLButtonElement | null>;
  accessibleEntries: readonly AdminHelpEntry[];
  completedTours: ReadonlySet<string>;
  currentPrefix: string | null;
  isModal: boolean;
  locale: SupportedLocale;
  uiCopy: AdminHelpUiCopy;
  onStartPageTour: () => void;
  onStartShellTour: () => void;
  onOpenPage: (prefix: string) => void;
  onSelectEntry: (entry: AdminHelpEntry) => void;
  onChangeMode: (next: AdminHelpMode) => void;
  onClose: () => void;
}) {
  const adminCopy = getAdminCopy(locale);
  const HeadingTag = isModal ? "h1" : "h2";

  const entryByPrefix = React.useMemo(
    () => new Map(accessibleEntries.map((entry) => [entry.prefix, entry])),
    [accessibleEntries],
  );
  const starterPaths = React.useMemo(
    () => getAccessibleStarterPaths(accessibleEntries),
    [accessibleEntries],
  );

  const pageTourDone = currentPrefix ? completedTours.has(`page:${currentPrefix}`) : false;
  const shellTourDone = completedTours.has("shell");

  return (
    <div
      ref={panelRef}
      className={`admin-help-surface ${isModal ? "is-reader-panel" : "is-drawer-panel"}`}
    >
      <AdminHelpHeaderBar
        mode="start"
        onChangeMode={onChangeMode}
        onClose={onClose}
        closeRef={closeRef}
        uiCopy={uiCopy}
      />

      <div
        role="tabpanel"
        aria-labelledby="admin-help-tab-start"
        className="flex-1 space-y-6 overflow-y-auto px-5 py-4"
      >
        <section className="space-y-3">
          <div>
            <HeadingTag
              id="admin-help-title"
              className="text-lg font-semibold tracking-tight text-stone-900"
            >
              {uiCopy.start.heading}
            </HeadingTag>
            <p className="mt-1 text-sm leading-relaxed text-stone-600">{uiCopy.start.subtitle}</p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={onStartPageTour}
              className="admin-help-tour-cta is-primary"
            >
              <span className="flex items-center gap-2 font-semibold">
                <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
                {uiCopy.start.tourThisPage}
              </span>
              {pageTourDone ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {uiCopy.start.tourDoneBadge}
                </span>
              ) : null}
            </button>

            <button type="button" onClick={onStartShellTour} className="admin-help-tour-cta">
              <span className="flex items-center gap-2 font-semibold">
                <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
                {uiCopy.start.tourShell}
              </span>
              {shellTourDone ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {uiCopy.start.tourDoneBadge}
                </span>
              ) : null}
            </button>
          </div>
          <p className="text-[11px] text-stone-500">{uiCopy.shortcutHint}</p>
        </section>

        {starterPaths.length > 0 ? (
          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">
                {uiCopy.start.starterPathsHeading}
              </h3>
              <p className="mt-0.5 text-xs text-stone-500">{uiCopy.start.starterPathsSubtitle}</p>
            </div>

            <div className="space-y-3">
              {starterPaths.map((path) => (
                <div key={path.id} className="admin-help-task-card space-y-2.5">
                  <div>
                    <h4 className="text-sm font-semibold text-stone-900">{path.title[locale]}</h4>
                    <p className="mt-0.5 text-xs text-stone-600">{path.description[locale]}</p>
                  </div>
                  <ol className="space-y-1.5 text-xs leading-relaxed text-stone-700">
                    {path.steps.map((step, idx) => (
                      <li key={step.text[locale]} className="flex items-start gap-2">
                        <span className="admin-help-step-num mt-0.5">{idx + 1}</span>
                        <span>{step.text[locale]}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {path.prefixes.map((prefix) => {
                      const matchedEntry = entryByPrefix.get(prefix);
                      if (!matchedEntry) return null;
                      const label = adminCopy.nav[matchedEntry.label] ?? matchedEntry.label;
                      return (
                        <span key={prefix} className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenPage(prefix)}
                            className="admin-help-spot-chip"
                          >
                            {label}
                            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectEntry(matchedEntry)}
                            className="sr-only"
                          >
                            {uiCopy.directory.readGuide}: {label}
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="space-y-2.5">
          <div>
            <h3 className="text-sm font-semibold text-stone-900">{uiCopy.start.conceptsHeading}</h3>
            <p className="mt-0.5 text-xs text-stone-500">{uiCopy.start.conceptsSubtitle}</p>
          </div>
          <div className="space-y-2">
            {ADMIN_HELP_CONCEPTS.map((concept) => (
              <details key={concept.id} className="admin-help-concept">
                <summary className="admin-help-concept-summary">
                  <span>{concept.title[locale]}</span>
                  <ChevronDown
                    className="admin-help-concept-chevron h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                </summary>
                <p className="px-3.5 pb-3 text-xs leading-relaxed text-stone-600">
                  {concept.body[locale]}
                </p>
              </details>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
