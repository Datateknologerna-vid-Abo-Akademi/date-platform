import type { SupportedLocale } from "@associations/schema";
import { ArrowLeft, ArrowUpRight, Compass, Info, ShieldCheck } from "lucide-react";
import { getAdminCopy } from "@/features/admin/copy";
import type { AdminHelpEntry, AdminHelpMode, AdminHelpUiCopy } from "@/features/admin/help";
import { AdminHelpHeaderBar } from "./AdminHelpHeaderBar";

export function AdminHelpGuidePanel({
  panelRef,
  entry,
  isCurrentPage,
  locale,
  uiCopy,
  onStartTour,
  onOpenAndTour,
  onBackToDirectory,
  onChangeMode,
  onClose,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  entry: AdminHelpEntry | null;
  isCurrentPage: boolean;
  locale: SupportedLocale;
  uiCopy: AdminHelpUiCopy;
  onStartTour: () => void;
  onOpenAndTour: (prefix: string) => void;
  onBackToDirectory: () => void;
  onChangeMode: (next: AdminHelpMode) => void;
  onClose: () => void;
}) {
  const adminCopy = getAdminCopy(locale);
  const label = entry ? (adminCopy.nav[entry.label] ?? entry.label) : uiCopy.guide.basicsHeading;
  const groupLabel = entry ? (adminCopy.groups[entry.group] ?? entry.group) : null;

  return (
    <div ref={panelRef} className="admin-help-surface is-reader-panel">
      <AdminHelpHeaderBar
        mode="guide"
        onChangeMode={onChangeMode}
        onClose={onClose}
        uiCopy={uiCopy}
      />

      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
              {!isCurrentPage ? (
                <button
                  type="button"
                  onClick={onBackToDirectory}
                  className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-stone-900"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  {uiCopy.guide.backToDirectory}
                </button>
              ) : (
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600">
                  {uiCopy.guide.onThisPage}
                </span>
              )}
              {groupLabel ? <span>{groupLabel}</span> : null}
            </div>
            <h1
              id="admin-help-title"
              className="mt-1.5 text-xl font-semibold tracking-tight text-stone-900"
            >
              {label}
            </h1>
            {entry ? (
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-stone-600">
                {entry.summary[locale]}
              </p>
            ) : null}
          </div>

          {entry ? (
            isCurrentPage ? (
              <button type="button" onClick={onStartTour} className="admin-primary-button shrink-0">
                <Compass className="h-4 w-4" aria-hidden="true" />
                {uiCopy.guide.startTour}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAndTour(entry.prefix)}
                className="admin-primary-button shrink-0"
              >
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                {uiCopy.guide.openAppAndTour}
              </button>
            )
          ) : null}
        </div>

        {entry && entry.tasks.length > 0 ? (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-stone-900">
              {uiCopy.guide.workflowsHeading}
            </h2>
            <div className="space-y-3">
              {entry.tasks.map((task) => (
                <div key={task.id} className="admin-help-task-card">
                  <h3 className="text-sm font-semibold text-stone-900">{task.title[locale]}</h3>
                  <ol className="mt-2.5 space-y-2 text-sm leading-relaxed text-stone-700">
                    {task.steps[locale].map((stepText, idx) => (
                      <li key={stepText} className="flex items-start gap-2.5">
                        <span className="admin-help-step-num mt-0.5">{idx + 1}</span>
                        <span>{stepText}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {entry && entry.rules[locale].length > 0 ? (
          <section className="space-y-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <Info className="h-4 w-4 text-stone-500" aria-hidden="true" />
              {uiCopy.guide.rulesHeading}
            </h2>
            <ul className="space-y-1.5 text-sm leading-relaxed text-stone-700">
              {entry.rules[locale].map((rule) => (
                <li key={rule} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {entry ? (
          <section className="rounded-xl border border-[var(--border)] bg-stone-50/70 p-4">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
              <ShieldCheck className="h-4 w-4 text-stone-500" aria-hidden="true" />
              {uiCopy.guide.permissionsHeading}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-stone-600">
              {entry.permissionsNote[locale]}
            </p>
          </section>
        ) : null}

        <section className="border-t border-[var(--border)] pt-4">
          <h2 className="text-xs font-semibold text-stone-500">{uiCopy.guide.basicsHeading}</h2>
          <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-stone-600">
            {uiCopy.guide.basicsItems.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
