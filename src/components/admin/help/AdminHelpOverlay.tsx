import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import * as React from "react";
import {
  ADMIN_HELP_UI_COPY,
  getAccessibleHelpEntries,
  getAdminHelpEntry,
  getAdminPageKind,
  getAdminSubpageIntro,
  getRelatedHelpEntries,
} from "@/features/admin/help";
import type { VisibleAdminNavGroup } from "@/features/admin/nav";
import type { PermissionKey } from "@/platform/permissions";
import "@/styles/admin-help.css";
import "@/styles/admin-help-panels.css";
import { AdminHelpDirectoryPanel } from "./AdminHelpDirectoryPanel";
import { AdminHelpGuidePanel } from "./AdminHelpGuidePanel";
import { AdminHelpSpotlightBackdrop, AdminHelpSpotlightCard } from "./AdminHelpSpotlightCard";
import { AdminHelpStartPanel } from "./AdminHelpStartPanel";
import { useAdminHelpDialogLifecycle, useAdminHelpState } from "./useAdminHelpDialog";
import { useAdminHelpSpotlight } from "./useAdminHelpSpotlight";

const DESKTOP_DOCK_BREAKPOINT = 768;

export function AdminHelpOverlay({
  open,
  onClose,
  pathname,
  searchStr = "",
  locale,
  navGroups,
  permissions,
  association,
  onRequestMobileSidebar,
}: {
  open: boolean;
  onClose: () => void;
  pathname: string;
  searchStr?: string;
  locale: SupportedLocale;
  navGroups: readonly VisibleAdminNavGroup[];
  permissions: readonly PermissionKey[];
  association: Pick<AssociationConfig, "features">;
  onRequestMobileSidebar: (visible: boolean) => void;
}) {
  const surfaceRef = React.useRef<HTMLDivElement>(null);
  const closeBtnRef = React.useRef<HTMLButtonElement>(null);
  const maskId = React.useId();

  const uiCopy = ADMIN_HELP_UI_COPY[locale];
  const currentEntry = React.useMemo(() => getAdminHelpEntry(pathname), [pathname]);
  const pageKind = React.useMemo(
    () => getAdminPageKind(pathname, currentEntry),
    [pathname, currentEntry],
  );
  const accessibleEntries = React.useMemo(
    () => getAccessibleHelpEntries(navGroups, permissions, association),
    [navGroups, permissions, association],
  );
  const isOverview = pathname.replace(/\/+$/, "") === "/admin";

  const state = useAdminHelpState({ open, onClose, pathname, currentEntry });

  const { activeSteps, activeStep, pageSpotSteps, spotlight, viewport, cardLayout } =
    useAdminHelpSpotlight({
      open,
      isTourMode: state.mode === "tour",
      pathname,
      searchStr,
      locale,
      tourScope: state.tourScope,
      stepIndex: state.stepIndex,
      setStepIndex: state.setStepIndex,
      surfaceRef,
      onRequestMobileSidebar,
    });

  // Use modal top-layer for Tour mode and narrow viewports; use non-blocking right drawer on desktop for Guide/Start/Directory.
  const useModalDialog = state.mode === "tour" || viewport.width < DESKTOP_DOCK_BREAKPOINT;

  const { dialogRef, handleDialogPointerDown, handleDialogPointerUp } = useAdminHelpDialogLifecycle(
    { open, useModalDialog, onClose, surfaceRef },
  );

  const guideEntry = state.inspectedEntry ?? currentEntry;
  const guideIsCurrent =
    !state.inspectedEntry || state.inspectedEntry.prefix === currentEntry?.prefix;
  const activeSubpageIntro = React.useMemo(
    () => (guideIsCurrent ? getAdminSubpageIntro(pathname, currentEntry) : null),
    [guideIsCurrent, pathname, currentEntry],
  );
  const relatedEntries = React.useMemo(
    () => getRelatedHelpEntries(guideEntry, accessibleEntries),
    [guideEntry, accessibleEntries],
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="admin-help-title"
      className={`admin-help-dialog ${useModalDialog ? "is-modal" : "is-docked"}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={handleDialogPointerDown}
      onPointerUp={handleDialogPointerUp}
    >
      {open ? (
        <>
          {useModalDialog ? (
            <AdminHelpSpotlightBackdrop
              maskId={maskId}
              viewport={viewport}
              spotlight={state.mode === "tour" ? spotlight : null}
            />
          ) : null}

          {state.mode === "tour" && spotlight ? (
            <div
              className="admin-help-spotlight-ring"
              style={{
                top: `${spotlight.top}px`,
                left: `${spotlight.left}px`,
                width: `${spotlight.width}px`,
                height: `${spotlight.height}px`,
              }}
              aria-hidden="true"
            />
          ) : null}

          {state.mode === "tour" ? (
            <AdminHelpSpotlightCard
              cardRef={surfaceRef}
              closeRef={closeBtnRef}
              layout={cardLayout}
              step={activeStep}
              stepIds={activeSteps.map((s) => s.id)}
              stepIndex={state.stepIndex}
              tourScope={state.tourScope}
              isOverview={isOverview}
              uiCopy={uiCopy}
              onSelectStep={(idx) => state.setStepIndex(idx)}
              onPrevious={() => state.setStepIndex((idx) => Math.max(0, idx - 1))}
              onNext={() => state.setStepIndex((idx) => Math.min(activeSteps.length - 1, idx + 1))}
              onFinish={state.handleFinishTour}
              onClose={onClose}
              onChangeMode={state.handleChangeMode}
              onToggleTourScope={state.handleToggleTourScope}
            />
          ) : null}

          {state.mode === "guide" ? (
            <AdminHelpGuidePanel
              panelRef={surfaceRef}
              closeRef={closeBtnRef}
              entry={guideEntry}
              subpageIntro={activeSubpageIntro}
              pageKind={pageKind}
              isCurrentPage={guideIsCurrent}
              isModal={useModalDialog}
              locale={locale}
              permissions={permissions}
              pageSpotSteps={pageSpotSteps}
              relatedEntries={relatedEntries}
              checkedSteps={state.checkedSteps}
              uiCopy={uiCopy}
              onToggleStep={state.handleToggleStep}
              onResetTaskSteps={state.handleResetTaskSteps}
              onStartTour={() => state.handleStartPageTour(0)}
              onHighlightStep={(idx) => state.handleStartPageTour(idx)}
              onOpenAndTour={state.handleOpenAndTour}
              onOpenPage={state.handleOpenPage}
              onSelectRelated={(entry) => state.setInspectedEntry(entry)}
              onBackToCurrent={() => state.setInspectedEntry(null)}
              onBackToDirectory={() => state.setMode("directory")}
              onChangeMode={state.handleChangeMode}
              onClose={onClose}
            />
          ) : null}

          {state.mode === "start" ? (
            <AdminHelpStartPanel
              panelRef={surfaceRef}
              closeRef={closeBtnRef}
              accessibleEntries={accessibleEntries}
              completedTours={state.completedTours}
              currentPrefix={currentEntry?.prefix ?? pathname}
              isModal={useModalDialog}
              locale={locale}
              uiCopy={uiCopy}
              onStartPageTour={() => state.handleStartPageTour(0)}
              onStartShellTour={state.handleStartShellTour}
              onOpenPage={state.handleOpenPage}
              onSelectEntry={state.handleSelectEntry}
              onChangeMode={state.handleChangeMode}
              onClose={onClose}
            />
          ) : null}

          {state.mode === "directory" ? (
            <AdminHelpDirectoryPanel
              panelRef={surfaceRef}
              closeRef={closeBtnRef}
              entries={accessibleEntries}
              currentPrefix={currentEntry?.prefix ?? null}
              isModal={useModalDialog}
              locale={locale}
              uiCopy={uiCopy}
              onSelectEntry={state.handleSelectEntry}
              onOpenAndTour={state.handleOpenAndTour}
              onStartShellTour={state.handleStartShellTour}
              onChangeMode={state.handleChangeMode}
              onClose={onClose}
            />
          ) : null}
        </>
      ) : null}
    </dialog>
  );
}
