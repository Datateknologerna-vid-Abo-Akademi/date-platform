import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { useNavigate } from "@tanstack/react-router";
import * as React from "react";
import {
  ADMIN_HELP_UI_COPY,
  type AdminHelpEntry,
  type AdminHelpMode,
  getAccessibleHelpEntries,
  getAdminHelpEntry,
  getAdminPageKind,
  getAdminSubpageIntro,
  getRelatedHelpEntries,
} from "@/features/admin/help";
import type { VisibleAdminNavGroup } from "@/features/admin/nav";
import type { PermissionKey } from "@/platform/permissions";
import "@/styles/admin-help.css";
import { AdminHelpDirectoryPanel } from "./AdminHelpDirectoryPanel";
import { AdminHelpGuidePanel } from "./AdminHelpGuidePanel";
import { AdminHelpSpotlightBackdrop, AdminHelpSpotlightCard } from "./AdminHelpSpotlightCard";
import { AdminHelpStartPanel } from "./AdminHelpStartPanel";
import {
  readCompletedTours,
  useAdminHelpSpotlight,
  writeCompletedTours,
} from "./useAdminHelpSpotlight";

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
  const navigate = useNavigate();
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const surfaceRef = React.useRef<HTMLDivElement>(null);
  const closeBtnRef = React.useRef<HTMLButtonElement>(null);
  const pressedOutsideRef = React.useRef(false);
  const dialogModeRef = React.useRef<"closed" | "modal" | "non-modal">("closed");
  const maskId = React.useId();

  const [mode, setMode] = React.useState<AdminHelpMode>("guide");
  const [tourScope, setTourScope] = React.useState<"page" | "shell">("page");
  const [stepIndex, setStepIndex] = React.useState(0);
  const [inspectedEntry, setInspectedEntry] = React.useState<AdminHelpEntry | null>(null);
  const [checkedSteps, setCheckedSteps] = React.useState<Set<string>>(() => new Set());
  const [completedTours, setCompletedTours] = React.useState<Set<string>>(() =>
    readCompletedTours(),
  );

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

  const { activeSteps, activeStep, pageSpotSteps, spotlight, viewport, cardLayout } =
    useAdminHelpSpotlight({
      open,
      isTourMode: mode === "tour",
      pathname,
      searchStr,
      locale,
      tourScope,
      stepIndex,
      setStepIndex,
      surfaceRef,
      onRequestMobileSidebar,
    });

  // Use modal top-layer for Tour mode and narrow viewports; use non-blocking right drawer on desktop for Guide/Start/Directory.
  const useModalDialog = mode === "tour" || viewport.width < DESKTOP_DOCK_BREAKPOINT;

  // Reset inspected entry and tour step cleanly whenever the user navigates to a different admin screen.
  const prevPathnameRef = React.useRef(pathname);
  React.useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      setInspectedEntry(null);
      setStepIndex(0);
    }
  }, [pathname]);

  // Open on Guide (non-blocking drawer on desktop) whenever Help is opened fresh.
  React.useEffect(() => {
    if (!open) return;
    setMode("guide");
    setTourScope("page");
    setStepIndex(0);
    setInspectedEntry(null);
  }, [open]);

  // Sync native <dialog> between closed, non-modal drawer (show), and modal overlay (showModal).
  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!open) {
      if (dialog.open) dialog.close();
      dialogModeRef.current = "closed";
      return;
    }

    const desiredMode = useModalDialog ? "modal" : "non-modal";
    if (dialog.open && dialogModeRef.current !== desiredMode) {
      dialog.close();
    }
    if (!dialog.open) {
      if (desiredMode === "modal") {
        dialog.showModal();
      } else {
        dialog.show();
      }
      dialogModeRef.current = desiredMode;
    }
  }, [open, useModalDialog]);

  // Close non-modal drawer on Escape as well (native showModal handles Escape via onCancel).
  React.useEffect(() => {
    if (!open || useModalDialog) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, useModalDialog, onClose]);

  function isPointerOutsideSurface(event: React.PointerEvent<HTMLDialogElement>): boolean {
    const surface = surfaceRef.current;
    if (!surface) return true;
    const r = surface.getBoundingClientRect();
    return (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    );
  }

  function handleOpenAndTour(targetPrefix: string) {
    const normalizedCurrent = pathname.replace(/\/+$/, "") || "/";
    setInspectedEntry(null);
    setTourScope("page");
    setStepIndex(0);
    setMode("tour");
    if (normalizedCurrent !== targetPrefix) {
      void navigate({ to: targetPrefix });
    }
  }

  function handleOpenPage(targetPrefix: string) {
    const normalizedCurrent = pathname.replace(/\/+$/, "") || "/";
    setInspectedEntry(null);
    setMode("guide");
    if (normalizedCurrent !== targetPrefix) {
      void navigate({ to: targetPrefix });
    }
  }

  function handleStartPageTour(initialIndex = 0) {
    setInspectedEntry(null);
    setTourScope("page");
    setStepIndex(initialIndex);
    setMode("tour");
  }

  function handleStartShellTour() {
    setInspectedEntry(null);
    setTourScope("shell");
    setStepIndex(0);
    setMode("tour");
  }

  function handleToggleTourScope() {
    setTourScope((prev) => (prev === "page" ? "shell" : "page"));
    setStepIndex(0);
  }

  function handleFinishTour() {
    const tourKey = tourScope === "shell" ? "shell" : `page:${currentEntry?.prefix ?? pathname}`;
    setCompletedTours((prev) => {
      const next = new Set(prev);
      next.add(tourKey);
      writeCompletedTours(next);
      return next;
    });
    onClose();
  }

  function handleToggleStep(stepKey: string) {
    setCheckedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(stepKey)) next.delete(stepKey);
      else next.add(stepKey);
      return next;
    });
  }

  function handleResetTaskSteps(taskId: string) {
    const prefix = `${taskId}:`;
    setCheckedSteps((prev) => {
      const next = new Set(prev);
      for (const key of next) {
        if (key.startsWith(prefix)) next.delete(key);
      }
      return next;
    });
  }

  const guideEntry = inspectedEntry ?? currentEntry;
  const guideIsCurrent = !inspectedEntry || inspectedEntry.prefix === currentEntry?.prefix;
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
      onPointerDown={(event) => {
        if (!useModalDialog) return;
        pressedOutsideRef.current = isPointerOutsideSurface(event);
      }}
      onPointerUp={(event) => {
        if (!useModalDialog) return;
        if (pressedOutsideRef.current && isPointerOutsideSurface(event)) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
    >
      {open ? (
        <>
          {useModalDialog ? (
            <AdminHelpSpotlightBackdrop
              maskId={maskId}
              viewport={viewport}
              spotlight={mode === "tour" ? spotlight : null}
            />
          ) : null}

          {mode === "tour" && spotlight ? (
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

          {mode === "tour" ? (
            <AdminHelpSpotlightCard
              cardRef={surfaceRef}
              closeRef={closeBtnRef}
              layout={cardLayout}
              step={activeStep}
              stepIds={activeSteps.map((s) => s.id)}
              stepIndex={stepIndex}
              tourScope={tourScope}
              isOverview={isOverview}
              uiCopy={uiCopy}
              onSelectStep={(idx) => setStepIndex(idx)}
              onPrevious={() => setStepIndex((idx) => Math.max(0, idx - 1))}
              onNext={() => setStepIndex((idx) => Math.min(activeSteps.length - 1, idx + 1))}
              onFinish={handleFinishTour}
              onClose={onClose}
              onChangeMode={(next) => {
                setInspectedEntry(null);
                setMode(next);
              }}
              onToggleTourScope={handleToggleTourScope}
            />
          ) : null}

          {mode === "guide" ? (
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
              checkedSteps={checkedSteps}
              uiCopy={uiCopy}
              onToggleStep={handleToggleStep}
              onResetTaskSteps={handleResetTaskSteps}
              onStartTour={() => handleStartPageTour(0)}
              onHighlightStep={(idx) => handleStartPageTour(idx)}
              onOpenAndTour={handleOpenAndTour}
              onOpenPage={handleOpenPage}
              onSelectRelated={(entry) => setInspectedEntry(entry)}
              onBackToCurrent={() => setInspectedEntry(null)}
              onBackToDirectory={() => setMode("directory")}
              onChangeMode={(next) => {
                setInspectedEntry(null);
                setMode(next);
              }}
              onClose={onClose}
            />
          ) : null}

          {mode === "start" ? (
            <AdminHelpStartPanel
              panelRef={surfaceRef}
              closeRef={closeBtnRef}
              accessibleEntries={accessibleEntries}
              completedTours={completedTours}
              currentPrefix={currentEntry?.prefix ?? null}
              isModal={useModalDialog}
              locale={locale}
              uiCopy={uiCopy}
              onStartPageTour={() => handleStartPageTour(0)}
              onStartShellTour={handleStartShellTour}
              onOpenPage={handleOpenPage}
              onSelectEntry={(entry) => {
                setInspectedEntry(entry);
                setMode("guide");
              }}
              onChangeMode={(next) => {
                setInspectedEntry(null);
                setMode(next);
              }}
              onClose={onClose}
            />
          ) : null}

          {mode === "directory" ? (
            <AdminHelpDirectoryPanel
              panelRef={surfaceRef}
              closeRef={closeBtnRef}
              entries={accessibleEntries}
              currentPrefix={currentEntry?.prefix ?? null}
              isModal={useModalDialog}
              locale={locale}
              uiCopy={uiCopy}
              onSelectEntry={(entry) => {
                setInspectedEntry(entry);
                setMode("guide");
              }}
              onOpenAndTour={handleOpenAndTour}
              onStartShellTour={handleStartShellTour}
              onChangeMode={(next) => {
                setInspectedEntry(null);
                setMode(next);
              }}
              onClose={onClose}
            />
          ) : null}
        </>
      ) : null}
    </dialog>
  );
}
