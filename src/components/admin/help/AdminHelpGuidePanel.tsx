import type { SupportedLocale } from "@associations/schema";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Compass,
  Crosshair,
  Info,
  Lock,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { getAdminCopy } from "@/features/admin/copy";
import {
  type AdminHelpEntry,
  type AdminHelpMode,
  type AdminHelpSubpageIntro,
  type AdminHelpUiCopy,
  type AdminPageKind,
  type ResolvedTourStep,
  summarizeAdminHelpAccess,
} from "@/features/admin/help";
import type { PermissionKey } from "@/platform/permissions";
import { AdminHelpHeaderBar } from "./AdminHelpHeaderBar";

export function AdminHelpGuidePanel({
  panelRef,
  closeRef,
  entry,
  subpageIntro,
  pageKind,
  isCurrentPage,
  isModal,
  locale,
  permissions,
  pageSpotSteps,
  relatedEntries,
  checkedSteps,
  uiCopy,
  onToggleStep,
  onResetTaskSteps,
  onStartTour,
  onHighlightStep,
  onOpenAndTour,
  onOpenPage,
  onSelectRelated,
  onBackToCurrent,
  onBackToDirectory,
  onChangeMode,
  onClose,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  closeRef?: React.RefObject<HTMLButtonElement | null>;
  entry: AdminHelpEntry | null;
  subpageIntro?: AdminHelpSubpageIntro | null;
  pageKind: AdminPageKind;
  isCurrentPage: boolean;
  isModal: boolean;
  locale: SupportedLocale;
  permissions: readonly PermissionKey[];
  pageSpotSteps: readonly ResolvedTourStep[];
  relatedEntries: readonly AdminHelpEntry[];
  checkedSteps: ReadonlySet<string>;
  uiCopy: AdminHelpUiCopy;
  onToggleStep: (stepKey: string) => void;
  onResetTaskSteps: (taskId: string) => void;
  onStartTour: () => void;
  onHighlightStep: (index: number) => void;
  onOpenAndTour: (prefix: string) => void;
  onOpenPage: (prefix: string) => void;
  onSelectRelated: (entry: AdminHelpEntry) => void;
  onBackToCurrent: () => void;
  onBackToDirectory: () => void;
  onChangeMode: (next: AdminHelpMode) => void;
  onClose: () => void;
}) {
  const adminCopy = getAdminCopy(locale);
  const label = entry ? (adminCopy.nav[entry.label] ?? entry.label) : uiCopy.guide.basicsHeading;
  const groupLabel = entry ? (adminCopy.groups[entry.group] ?? entry.group) : null;
  const accessSummary = entry ? summarizeAdminHelpAccess(entry.prefix, permissions, locale) : null;
  const HeadingTag = isModal ? "h1" : "h2";

  // Live on-page tour targets (when a catalog entry is present, index 0 is the intro card).
  const jumpSpots = !isCurrentPage
    ? []
    : entry
      ? pageSpotSteps.length > 1
        ? pageSpotSteps.slice(1).map((step, offset) => ({ step, index: offset + 1 }))
        : []
      : pageSpotSteps.map((step, index) => ({ step, index }));

  return (
    <div
      ref={panelRef}
      className={`admin-help-surface ${isModal ? "is-reader-panel" : "is-drawer-panel"}`}
    >
      <AdminHelpHeaderBar
        mode="guide"
        onChangeMode={onChangeMode}
        onClose={onClose}
        closeRef={closeRef}
        uiCopy={uiCopy}
      />

      <div
        role="tabpanel"
        aria-labelledby="admin-help-tab-guide"
        className="flex-1 space-y-5 overflow-y-auto px-5 py-4"
      >
        {!isCurrentPage ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={onBackToDirectory}
              className="inline-flex items-center gap-1 font-medium text-stone-600 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {uiCopy.guide.backToDirectory}
            </button>
            <button
              type="button"
              onClick={onBackToCurrent}
              className="font-medium text-stone-600 underline underline-offset-2 hover:text-stone-900"
            >
              {uiCopy.guide.backToCurrentPage}
            </button>
          </div>
        ) : null}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
            {isCurrentPage ? (
              <span className="admin-help-pill is-current">{uiCopy.guide.onThisPage}</span>
            ) : null}
            {isCurrentPage ? (
              <span className="admin-help-pill">{uiCopy.pageKinds[pageKind]}</span>
            ) : null}
            {groupLabel ? <span className="text-[11px] font-medium">{groupLabel}</span> : null}
          </div>

          <div>
            <HeadingTag
              id="admin-help-title"
              className="text-lg font-semibold tracking-tight text-stone-900"
            >
              {subpageIntro ? subpageIntro.title[locale] : label}
            </HeadingTag>
            {subpageIntro ? (
              <p className="mt-1 text-sm leading-relaxed text-stone-600">
                {subpageIntro.body[locale]}
              </p>
            ) : entry ? (
              <p className="mt-1 text-sm leading-relaxed text-stone-600">{entry.summary[locale]}</p>
            ) : null}
          </div>

          {entry || (isCurrentPage && pageSpotSteps.length > 0) ? (
            <div className="flex flex-wrap items-center gap-2">
              {isCurrentPage ? (
                <button
                  type="button"
                  onClick={onStartTour}
                  className="admin-primary-button h-8 px-3 py-1 text-xs"
                >
                  <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                  {uiCopy.guide.startTour}
                </button>
              ) : entry ? (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenAndTour(entry.prefix)}
                    className="admin-primary-button h-8 px-3 py-1 text-xs"
                  >
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    {uiCopy.guide.openAppAndTour}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPage(entry.prefix)}
                    className="admin-secondary-button h-8 px-3 py-1 text-xs"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    {uiCopy.guide.openAppOnly}
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        {jumpSpots.length > 0 ? (
          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-stone-500">
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              {uiCopy.guide.onScreenHeading}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {jumpSpots.map(({ step, index }) => (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => onHighlightStep(index)}
                  className="admin-help-spot-chip"
                >
                  {step.title}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {entry && entry.tasks.length > 0 ? (
          <section className="space-y-2.5">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">
                {uiCopy.guide.workflowsHeading}
              </h3>
              <p className="mt-0.5 text-xs text-stone-500">{uiCopy.guide.checklistHint}</p>
            </div>
            <div className="space-y-3">
              {entry.tasks.map((task) => {
                const steps = task.steps[locale];
                const doneCount = steps.reduce(
                  (count, _text, idx) => count + (checkedSteps.has(`${task.id}:${idx}`) ? 1 : 0),
                  0,
                );
                return (
                  <div key={task.id} className="admin-help-task-card">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-semibold text-stone-900">{task.title[locale]}</h4>
                      {doneCount > 0 ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="text-[11px] font-medium tabular-nums text-emerald-700">
                            {uiCopy.guide.stepsDone
                              .replace("{done}", String(doneCount))
                              .replace("{total}", String(steps.length))}
                          </span>
                          <button
                            type="button"
                            onClick={() => onResetTaskSteps(task.id)}
                            aria-label={`${uiCopy.guide.resetChecklist}: ${task.title[locale]}`}
                            className="rounded p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <ol className="mt-2.5 space-y-2 text-sm leading-relaxed text-stone-700">
                      {steps.map((stepText, idx) => {
                        const key = `${task.id}:${idx}`;
                        const checked = checkedSteps.has(key);
                        return (
                          <li key={key}>
                            <button
                              type="button"
                              aria-pressed={checked}
                              onClick={() => onToggleStep(key)}
                              className={`admin-help-step-btn ${checked ? "is-checked" : ""}`}
                            >
                              <span
                                className={`admin-help-step-num ${checked ? "is-checked" : ""}`}
                              >
                                {checked ? (
                                  <Check className="h-3 w-3" aria-hidden="true" />
                                ) : (
                                  idx + 1
                                )}
                              </span>
                              <span className="admin-help-step-text">{stepText}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {entry && entry.rules[locale].length > 0 ? (
          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <Info className="h-4 w-4 text-stone-500" aria-hidden="true" />
              {uiCopy.guide.rulesHeading}
            </h3>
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
          <section className="admin-help-access-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                <ShieldCheck className="h-4 w-4 text-stone-500" aria-hidden="true" />
                {accessSummary ? uiCopy.guide.yourAccessHeading : uiCopy.guide.permissionsHeading}
              </h3>
              {accessSummary?.allGranted ? (
                <span className="admin-help-cap-pill is-granted">
                  {uiCopy.guide.fullAccessBadge}
                </span>
              ) : accessSummary?.isReadOnly ? (
                <span className="admin-help-cap-pill is-locked">{uiCopy.guide.readOnlyBadge}</span>
              ) : null}
            </div>

            {accessSummary ? (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {accessSummary.capabilities.map((cap) => (
                  <span
                    key={cap.id}
                    className={`admin-help-cap-pill ${cap.granted ? "is-granted" : "is-locked"}`}
                  >
                    {cap.granted ? (
                      <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                    ) : (
                      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    )}
                    {cap.label}
                  </span>
                ))}
              </div>
            ) : null}

            {accessSummary?.lifetimeScoped ? (
              <p className="mt-2 text-xs leading-relaxed text-stone-600">
                {uiCopy.guide.lifetimeScopeHint}
              </p>
            ) : accessSummary?.hasRestrictedActions ? (
              <p className="mt-2 text-xs leading-relaxed text-stone-600">
                {uiCopy.guide.restrictedHint}
              </p>
            ) : null}

            <p className="mt-2 text-xs leading-relaxed text-stone-500">
              {entry.permissionsNote[locale]}
            </p>
          </section>
        ) : null}

        {relatedEntries.length > 0 ? (
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-stone-500">{uiCopy.guide.relatedHeading}</h3>
            <div className="flex flex-wrap gap-1.5">
              {relatedEntries.map((related) => {
                const relTitle = adminCopy.nav[related.label] ?? related.label;
                return (
                  <button
                    key={related.prefix}
                    type="button"
                    onClick={() => onSelectRelated(related)}
                    className="admin-help-spot-chip"
                  >
                    {relTitle}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <section className={entry ? "border-t border-[var(--border)] pt-4" : ""}>
          {entry ? (
            <h3 className="text-xs font-semibold text-stone-500">{uiCopy.guide.basicsHeading}</h3>
          ) : null}
          <ul
            className={`${entry ? "mt-2 " : ""}space-y-1.5 text-xs leading-relaxed text-stone-600`}
          >
            {uiCopy.guide.basicsItems.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          {!isModal ? (
            <p className="mt-3 text-[11px] text-stone-500">{uiCopy.sideBySideHint}</p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
