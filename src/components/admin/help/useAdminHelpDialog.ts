import { useNavigate } from "@tanstack/react-router";
import * as React from "react";
import type { AdminHelpEntry, AdminHelpMode } from "@/features/admin/help";
import { readCompletedTours, writeCompletedTours } from "./useAdminHelpSpotlight";

interface UseAdminHelpStateParams {
  open: boolean;
  onClose: () => void;
  pathname: string;
  currentEntry: AdminHelpEntry | null;
}

export function useAdminHelpState({
  open,
  onClose,
  pathname,
  currentEntry,
}: UseAdminHelpStateParams) {
  const navigate = useNavigate();

  const [mode, setMode] = React.useState<AdminHelpMode>("guide");
  const [tourScope, setTourScope] = React.useState<"page" | "shell">("page");
  const [stepIndex, setStepIndex] = React.useState(0);
  const [inspectedEntry, setInspectedEntry] = React.useState<AdminHelpEntry | null>(null);
  const [checkedSteps, setCheckedSteps] = React.useState<Set<string>>(() => new Set());
  const [completedTours, setCompletedTours] = React.useState<Set<string>>(() =>
    readCompletedTours(),
  );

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

  function handleChangeMode(next: AdminHelpMode) {
    setInspectedEntry(null);
    setMode(next);
  }

  function handleSelectEntry(entry: AdminHelpEntry) {
    setInspectedEntry(entry);
    setMode("guide");
  }

  return {
    mode,
    setMode,
    tourScope,
    stepIndex,
    setStepIndex,
    inspectedEntry,
    setInspectedEntry,
    checkedSteps,
    completedTours,
    handleOpenAndTour,
    handleOpenPage,
    handleStartPageTour,
    handleStartShellTour,
    handleToggleTourScope,
    handleFinishTour,
    handleToggleStep,
    handleResetTaskSteps,
    handleChangeMode,
    handleSelectEntry,
  };
}

export function useAdminHelpDialogLifecycle({
  open,
  useModalDialog,
  onClose,
  surfaceRef,
}: {
  open: boolean;
  useModalDialog: boolean;
  onClose: () => void;
  surfaceRef: React.RefObject<HTMLDivElement | null>;
}) {
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = React.useRef(false);
  const dialogModeRef = React.useRef<"closed" | "modal" | "non-modal">("closed");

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

  function handleDialogPointerDown(event: React.PointerEvent<HTMLDialogElement>) {
    if (!useModalDialog) return;
    pressedOutsideRef.current = isPointerOutsideSurface(event);
  }

  function handleDialogPointerUp(event: React.PointerEvent<HTMLDialogElement>) {
    if (!useModalDialog) return;
    if (pressedOutsideRef.current && isPointerOutsideSurface(event)) {
      onClose();
    }
    pressedOutsideRef.current = false;
  }

  return { dialogRef, handleDialogPointerDown, handleDialogPointerUp };
}
