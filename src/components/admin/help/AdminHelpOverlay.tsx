import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { useNavigate } from "@tanstack/react-router";
import * as React from "react";
import {
  ADMIN_HELP_UI_COPY,
  type AdminHelpEntry,
  type AdminHelpMode,
  buildAdminTourSteps,
  buildSpotlightRect,
  computeTourCardLayout,
  getAccessibleHelpEntries,
  getAdminHelpEntry,
  type ResolvedTourStep,
  type SpotlightRect,
} from "@/features/admin/help";
import type { VisibleAdminNavGroup } from "@/features/admin/nav";
import type { PermissionKey } from "@/platform/permissions";
import "@/styles/admin-help.css";
import { AdminHelpDirectoryPanel } from "./AdminHelpDirectoryPanel";
import { AdminHelpGuidePanel } from "./AdminHelpGuidePanel";
import { AdminHelpSpotlightCard } from "./AdminHelpSpotlightCard";

const DEFAULT_CARD_WIDTH = 432;
const DEFAULT_CARD_HEIGHT = 280;
const DESKTOP_SIDEBAR_BREAKPOINT = 1024;

function isElementVisible(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findTargetElement(selectors: readonly string[]): HTMLElement | null {
  for (const selector of selectors) {
    try {
      const candidate = document.querySelector(selector);
      if (isElementVisible(candidate)) return candidate;
    } catch {
      // Ignore invalid selector syntax gracefully.
    }
  }
  return null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function AdminHelpOverlay({
  open,
  onClose,
  pathname,
  locale,
  navGroups,
  permissions,
  association,
  onRequestMobileSidebar,
}: {
  open: boolean;
  onClose: () => void;
  pathname: string;
  locale: SupportedLocale;
  navGroups: readonly VisibleAdminNavGroup[];
  permissions: readonly PermissionKey[];
  association: Pick<AssociationConfig, "features">;
  onRequestMobileSidebar: (visible: boolean) => void;
}) {
  const navigate = useNavigate();
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const surfaceRef = React.useRef<HTMLDivElement>(null);
  const pressedOutsideRef = React.useRef(false);
  const openedSidebarForTourRef = React.useRef(false);
  const maskId = React.useId();

  const [mode, setMode] = React.useState<AdminHelpMode>("tour");
  const [tourScope, setTourScope] = React.useState<"page" | "shell">("page");
  const [stepIndex, setStepIndex] = React.useState(0);
  const [inspectedEntry, setInspectedEntry] = React.useState<AdminHelpEntry | null>(null);
  const [activeSteps, setActiveSteps] = React.useState<ResolvedTourStep[]>([]);
  const [spotlight, setSpotlight] = React.useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = React.useState({ width: 1280, height: 800 });
  const [cardSize, setCardSize] = React.useState({
    width: DEFAULT_CARD_WIDTH,
    height: DEFAULT_CARD_HEIGHT,
  });

  const uiCopy = ADMIN_HELP_UI_COPY[locale];
  const currentEntry = React.useMemo(() => getAdminHelpEntry(pathname), [pathname]);
  const accessibleEntries = React.useMemo(
    () => getAccessibleHelpEntries(navGroups, permissions, association),
    [navGroups, permissions, association],
  );
  const isOverview = pathname.replace(/\/+$/, "") === "/admin";

  // Sync native top-layer <dialog> modal open/close state.
  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    } else {
      if (dialog.open) {
        dialog.close();
      }
      if (openedSidebarForTourRef.current) {
        openedSidebarForTourRef.current = false;
        onRequestMobileSidebar(false);
      }
    }
  }, [open, onRequestMobileSidebar]);

  // Reset to page tour whenever the user opens the ? button fresh.
  React.useEffect(() => {
    if (!open) return;
    setMode("tour");
    setTourScope("page");
    setStepIndex(0);
    setInspectedEntry(null);
  }, [open]);

  // Compute the candidate steps that actually apply to the live DOM on this screen.
  React.useEffect(() => {
    if (!open || mode !== "tour") {
      setActiveSteps([]);
      setSpotlight(null);
      return;
    }

    let rafId = 0;
    const computeSteps = () => {
      const candidates = buildAdminTourSteps({ pathname, locale, scope: tourScope });
      const resolved = candidates.filter((step) => {
        if (!step.optionalIfMissing || step.selectors.length === 0 || step.requiresSidebar) {
          return true;
        }
        return findTargetElement(step.selectors) !== null;
      });
      setActiveSteps((prev) => {
        if (
          prev.length === resolved.length &&
          prev.every((item, index) => item.id === resolved[index]?.id)
        ) {
          return prev;
        }
        return resolved;
      });
      setStepIndex((prev) => (resolved.length === 0 ? 0 : Math.min(prev, resolved.length - 1)));
    };

    const scheduleCompute = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(computeSteps);
    };

    scheduleCompute();
    const settleTimer = window.setTimeout(scheduleCompute, 260);
    const mainEl = document.querySelector("main");
    const observer = mainEl ? new MutationObserver(scheduleCompute) : null;
    if (mainEl && observer) {
      observer.observe(mainEl, { childList: true, subtree: true });
    }

    return () => {
      window.clearTimeout(settleTimer);
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [open, mode, pathname, locale, tourScope]);

  const activeStep = activeSteps[stepIndex] ?? null;

  // Handle mobile sidebar opening when a tour step highlights the sidebar.
  React.useEffect(() => {
    if (!open || mode !== "tour") {
      if (openedSidebarForTourRef.current) {
        openedSidebarForTourRef.current = false;
        onRequestMobileSidebar(false);
      }
      return;
    }

    const isNarrow = window.innerWidth < DESKTOP_SIDEBAR_BREAKPOINT;
    if (activeStep?.requiresSidebar && isNarrow) {
      openedSidebarForTourRef.current = true;
      onRequestMobileSidebar(true);
    } else if (openedSidebarForTourRef.current) {
      openedSidebarForTourRef.current = false;
      onRequestMobileSidebar(false);
    }
  }, [open, mode, activeStep, onRequestMobileSidebar]);

  // Measure the live target element and keep the spotlight locked on scroll & resize.
  React.useEffect(() => {
    if (!open || mode !== "tour" || !activeStep || activeStep.selectors.length === 0) {
      setSpotlight(null);
      return;
    }

    let rafId = 0;
    let resizeObserver: ResizeObserver | null = null;
    let observedTarget: HTMLElement | null = null;

    const measure = () => {
      const vp = { width: window.innerWidth, height: window.innerHeight };
      setViewport(vp);
      const target = findTargetElement(activeStep.selectors);
      if (!target) {
        setSpotlight(null);
        return;
      }
      if (target !== observedTarget) {
        resizeObserver?.disconnect();
        observedTarget = target;
        resizeObserver = new ResizeObserver(() => {
          window.cancelAnimationFrame(rafId);
          rafId = window.requestAnimationFrame(measure);
        });
        resizeObserver.observe(target);
      }
      const rect = target.getBoundingClientRect();
      // Keep tall containers cleanly framed inside the viewport so the card always has room.
      const clampedTop = Math.max(8, rect.top);
      const clampedBottom = Math.min(vp.height - 8, rect.bottom);
      const clampedHeight = Math.max(32, clampedBottom - clampedTop);
      setSpotlight(
        buildSpotlightRect(
          {
            top: clampedTop,
            left: rect.left,
            width: rect.width,
            height: clampedHeight,
          },
          vp,
        ),
      );
    };

    const initialTarget = findTargetElement(activeStep.selectors);
    if (initialTarget && !activeStep.requiresSidebar) {
      const rect = initialTarget.getBoundingClientRect();
      const outOfView = rect.top < 64 || rect.bottom > window.innerHeight - 24;
      if (outOfView) {
        initialTarget.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "center",
          inline: "nearest",
        });
      }
    }

    // Re-measure right away and after smooth scroll / mobile drawer animation settles.
    measure();
    const settleTimer = window.setTimeout(measure, 240);

    const scheduleMeasure = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    window.addEventListener("scroll", scheduleMeasure, true);
    window.addEventListener("resize", scheduleMeasure);

    return () => {
      window.clearTimeout(settleTimer);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      resizeObserver?.disconnect();
    };
  }, [open, mode, activeStep]);

  // Observe card height so placement stays accurate as step content changes.
  React.useLayoutEffect(() => {
    if (!open || mode !== "tour") return;
    const node = surfaceRef.current;
    if (!node) return;
    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCardSize({ width: DEFAULT_CARD_WIDTH, height: Math.ceil(rect.height) });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open, mode]);

  // Keyboard stepping inside Tour mode.
  React.useEffect(() => {
    if (!open || mode !== "tour" || activeSteps.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setStepIndex((idx) => (idx < activeSteps.length - 1 ? idx + 1 : idx));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        setStepIndex((idx) => (idx > 0 ? idx - 1 : idx));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, mode, activeSteps.length]);

  const cardLayout = React.useMemo(
    () =>
      computeTourCardLayout({
        spotlight,
        viewport,
        cardWidth: cardSize.width,
        cardHeight: cardSize.height,
        preferred: activeStep?.placement ?? "auto",
      }),
    [spotlight, viewport, cardSize.width, cardSize.height, activeStep?.placement],
  );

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
    if (normalizedCurrent === targetPrefix) {
      setInspectedEntry(null);
      setTourScope("page");
      setStepIndex(0);
      setMode("tour");
      return;
    }
    setInspectedEntry(null);
    setTourScope("page");
    setStepIndex(0);
    setMode("tour");
    void navigate({ to: targetPrefix });
  }

  function handleToggleTourScope() {
    setTourScope((prev) => (prev === "page" ? "shell" : "page"));
    setStepIndex(0);
  }

  function handleStartShellTour() {
    setInspectedEntry(null);
    setTourScope("shell");
    setStepIndex(0);
    setMode("tour");
  }

  const guideEntry = inspectedEntry ?? currentEntry;
  const guideIsCurrent = !inspectedEntry || inspectedEntry.prefix === currentEntry?.prefix;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="admin-help-title"
      className="admin-help-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = isPointerOutsideSurface(event);
      }}
      onPointerUp={(event) => {
        if (pressedOutsideRef.current && isPointerOutsideSurface(event)) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
    >
      {open ? (
        <>
          <svg
            className="admin-help-backdrop-svg"
            viewBox={`0 0 ${viewport.width} ${viewport.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <mask id={maskId}>
                <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="white" />
                {mode === "tour" && spotlight ? (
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
              entry={guideEntry}
              isCurrentPage={guideIsCurrent}
              locale={locale}
              uiCopy={uiCopy}
              onStartTour={() => {
                setInspectedEntry(null);
                setTourScope("page");
                setStepIndex(0);
                setMode("tour");
              }}
              onOpenAndTour={handleOpenAndTour}
              onBackToDirectory={() => setMode("directory")}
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
              entries={accessibleEntries}
              currentPrefix={currentEntry?.prefix ?? null}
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
