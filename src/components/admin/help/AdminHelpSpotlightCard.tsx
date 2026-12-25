import { ArrowLeft, ArrowRight, BookOpen, Check, Compass } from "lucide-react";
import type {
  AdminHelpMode,
  AdminHelpUiCopy,
  CardLayout,
  ResolvedTourStep,
} from "@/features/admin/help";
import { AdminHelpHeaderBar } from "./AdminHelpHeaderBar";

export function AdminHelpSpotlightBackdrop({
  maskId,
  viewport,
  spotlight,
}: {
  maskId: string;
  viewport: { width: number; height: number };
  spotlight: { top: number; left: number; width: number; height: number } | null;
}) {
  return (
    <svg
      className="admin-help-backdrop-svg"
      viewBox={`0 0 ${viewport.width} ${viewport.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <mask id={maskId}>
          <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="white" />
          {spotlight ? (
            <rect
              className="admin-help-cutout-rect"
              x={spotlight.left}
              y={spotlight.top}
              width={spotlight.width}
              height={spotlight.height}
              rx="12"
              ry="12"
              fill="black"
            />
          ) : null}
        </mask>
      </defs>
      <rect
        className="admin-help-veil"
        x="0"
        y="0"
        width={viewport.width}
        height={viewport.height}
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}

export function AdminHelpSpotlightCard({
  cardRef,
  closeRef,
  layout,
  step,
  stepIds,
  stepIndex,
  tourScope,
  isOverview,
  uiCopy,
  onSelectStep,
  onPrevious,
  onNext,
  onFinish,
  onClose,
  onChangeMode,
  onToggleTourScope,
}: {
  cardRef: React.RefObject<HTMLDivElement | null>;
  closeRef?: React.RefObject<HTMLButtonElement | null>;
  layout: CardLayout;
  step: ResolvedTourStep | null;
  stepIds: readonly string[];
  stepIndex: number;
  tourScope: "page" | "shell";
  isOverview: boolean;
  uiCopy: AdminHelpUiCopy;
  onSelectStep: (index: number) => void;
  onPrevious: () => void;
  onNext: () => void;
  onFinish: () => void;
  onClose: () => void;
  onChangeMode: (next: AdminHelpMode) => void;
  onToggleTourScope: () => void;
}) {
  const totalSteps = stepIds.length;
  const isFirst = stepIndex <= 0;
  const isLast = stepIndex >= totalSteps - 1;
  const stepCounter = uiCopy.tour.stepOf
    .replace("{current}", String(Math.min(stepIndex + 1, Math.max(1, totalSteps))))
    .replace("{total}", String(Math.max(1, totalSteps)));

  const arrowOffset = layout.arrowOffset;
  const showArrow =
    arrowOffset !== null &&
    (layout.placement === "top" ||
      layout.placement === "bottom" ||
      layout.placement === "left" ||
      layout.placement === "right");

  const arrowStyle: React.CSSProperties | undefined =
    showArrow && arrowOffset !== null
      ? layout.placement === "top" || layout.placement === "bottom"
        ? { left: `${arrowOffset - 6}px` }
        : { top: `${arrowOffset - 6}px` }
      : undefined;

  return (
    <div
      ref={cardRef}
      className="admin-help-surface is-tour-card"
      style={{
        top: `${layout.top}px`,
        left: `${layout.left}px`,
        width: `${layout.width}px`,
      }}
    >
      {showArrow ? (
        <span
          className="admin-help-arrow"
          data-side={layout.placement}
          style={arrowStyle}
          aria-hidden="true"
        />
      ) : null}

      <AdminHelpHeaderBar
        mode="tour"
        onChangeMode={onChangeMode}
        onClose={onClose}
        closeRef={closeRef}
        uiCopy={uiCopy}
        compact
      />

      <div
        role="tabpanel"
        aria-labelledby="admin-help-tab-tour"
        className="overflow-y-auto px-5 py-4"
      >
        <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
          <span className="font-semibold tabular-nums" aria-live="polite">
            {stepCounter}
          </span>
          {!isOverview ? (
            <button
              type="button"
              onClick={onToggleTourScope}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              {tourScope === "page" ? uiCopy.tour.shellTourButton : uiCopy.tour.pageTourButton}
            </button>
          ) : null}
        </div>

        {step ? (
          <>
            <h1
              id="admin-help-title"
              className="mt-2 text-base font-semibold tracking-tight text-stone-900"
            >
              {step.title}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-stone-700">{step.body}</p>
            {step.tip ? (
              <div className="admin-help-tip mt-3">
                <span className="font-semibold text-stone-900">{uiCopy.tour.tipLabel}: </span>
                {step.tip}
              </div>
            ) : null}
          </>
        ) : (
          <div className="mt-2 space-y-2">
            <h1 id="admin-help-title" className="text-base font-semibold text-stone-900">
              {uiCopy.tabs.tour}
            </h1>
            <p className="text-sm text-stone-600">{uiCopy.tour.noTargetsHint}</p>
            <button
              type="button"
              onClick={() => onChangeMode("guide")}
              className="admin-secondary-button mt-2"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              {uiCopy.tour.openGuideLink}
            </button>
          </div>
        )}

        {totalSteps > 1 ? (
          <nav className="mt-3 flex flex-wrap items-center gap-0.5" aria-label={stepCounter}>
            {stepIds.map((stepId, idx) => (
              <button
                key={stepId}
                type="button"
                aria-label={uiCopy.tour.stepOf
                  .replace("{current}", String(idx + 1))
                  .replace("{total}", String(totalSteps))}
                aria-current={idx === stepIndex ? "step" : undefined}
                onClick={() => onSelectStep(idx)}
                className={`admin-help-dot ${idx === stepIndex ? "is-active" : ""}`}
              >
                <span className="admin-help-dot-pip" aria-hidden="true" />
              </button>
            ))}
          </nav>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3">
        <button
          type="button"
          onClick={() => onChangeMode("guide")}
          className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900"
        >
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          {uiCopy.tour.openGuideLink}
        </button>
        <div className="ml-auto flex items-center gap-2">
          {!isFirst ? (
            <button
              type="button"
              onClick={onPrevious}
              className="admin-secondary-button h-8 px-3 py-1 text-xs"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {uiCopy.tour.previous}
            </button>
          ) : null}
          <button
            type="button"
            onClick={isLast ? onFinish : onNext}
            className="admin-primary-button h-8 px-3.5 py-1 text-xs"
          >
            {isLast ? (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                {uiCopy.tour.finish}
              </>
            ) : (
              <>
                {uiCopy.tour.next}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
