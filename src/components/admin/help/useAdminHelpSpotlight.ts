import type { SupportedLocale } from "@associations/schema";
import * as React from "react";
import {
  buildAdminTourSteps,
  buildSpotlightRect,
  computeTourCardLayout,
  type ResolvedTourStep,
  type SpotlightRect,
} from "@/features/admin/help";

const DEFAULT_CARD_WIDTH = 432;
const DEFAULT_CARD_HEIGHT = 280;
const DESKTOP_SIDEBAR_BREAKPOINT = 1024;

const COMPLETED_TOURS_STORAGE_KEY = "admin-help-completed-tours";

export function readCompletedTours(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(COMPLETED_TOURS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

export function writeCompletedTours(tours: ReadonlySet<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COMPLETED_TOURS_STORAGE_KEY, JSON.stringify([...tours]));
  } catch {
    // Ignore storage quota or private mode failures.
  }
}

export function isTourTargetVisible(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function findTourTargetElement(selectors: readonly string[]): HTMLElement | null {
  for (const selector of selectors) {
    try {
      const candidate = document.querySelector(selector);
      if (isTourTargetVisible(candidate)) return candidate;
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

export function useAdminHelpSpotlight(params: {
  open: boolean;
  isTourMode: boolean;
  pathname: string;
  searchStr: string;
  locale: SupportedLocale;
  tourScope: "page" | "shell";
  stepIndex: number;
  setStepIndex: React.Dispatch<React.SetStateAction<number>>;
  surfaceRef: React.RefObject<HTMLDivElement | null>;
  onRequestMobileSidebar: (visible: boolean) => void;
}) {
  const {
    open,
    isTourMode,
    pathname,
    searchStr,
    locale,
    tourScope,
    stepIndex,
    setStepIndex,
    surfaceRef,
    onRequestMobileSidebar,
  } = params;

  const openedSidebarForTourRef = React.useRef(false);
  const [activeSteps, setActiveSteps] = React.useState<ResolvedTourStep[]>([]);
  const [pageSpotSteps, setPageSpotSteps] = React.useState<ResolvedTourStep[]>([]);
  const [spotlight, setSpotlight] = React.useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = React.useState({ width: 1280, height: 800 });
  const [cardSize, setCardSize] = React.useState({
    width: DEFAULT_CARD_WIDTH,
    height: DEFAULT_CARD_HEIGHT,
  });

  // Track viewport size for responsive modal vs docked drawer and spotlight layout.
  React.useEffect(() => {
    if (!open) return;
    const syncViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, [open]);

  // Compute DOM-matched steps for the active route (used both in Tour mode and Guide quick-jump).
  React.useEffect(() => {
    if (!open) {
      setActiveSteps([]);
      setPageSpotSteps([]);
      setSpotlight(null);
      return;
    }

    let rafId = 0;
    const resolveAvailable = (scope: "page" | "shell") => {
      const candidates = buildAdminTourSteps({ pathname, searchStr, locale, scope });
      return candidates.filter((step) => {
        if (!step.optionalIfMissing || step.selectors.length === 0 || step.requiresSidebar) {
          return true;
        }
        return findTourTargetElement(step.selectors) !== null;
      });
    };

    const computeSteps = () => {
      const resolvedPage = resolveAvailable("page");
      setPageSpotSteps((prev) =>
        prev.length === resolvedPage.length &&
        prev.every((item, idx) => item.id === resolvedPage[idx]?.id)
          ? prev
          : resolvedPage,
      );

      if (!isTourMode) {
        setActiveSteps([]);
        setSpotlight(null);
        return;
      }

      const resolved = tourScope === "page" ? resolvedPage : resolveAvailable("shell");
      setActiveSteps((prev) =>
        prev.length === resolved.length && prev.every((item, idx) => item.id === resolved[idx]?.id)
          ? prev
          : resolved,
      );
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
  }, [open, isTourMode, pathname, searchStr, locale, tourScope, setStepIndex]);

  const activeStep = activeSteps[stepIndex] ?? null;

  // Toggle mobile sidebar drawer when a tour step highlights the sidebar.
  React.useEffect(() => {
    if (!open || !isTourMode) {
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
  }, [open, isTourMode, activeStep, onRequestMobileSidebar]);

  // Measure the live target element and keep the spotlight locked on scroll & resize.
  React.useEffect(() => {
    if (!open || !isTourMode || !activeStep || activeStep.selectors.length === 0) {
      setSpotlight(null);
      return;
    }

    let rafId = 0;
    let resizeObserver: ResizeObserver | null = null;
    let observedTarget: HTMLElement | null = null;

    const measure = () => {
      const vp = { width: window.innerWidth, height: window.innerHeight };
      setViewport(vp);
      const target = findTourTargetElement(activeStep.selectors);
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

    const initialTarget = findTourTargetElement(activeStep.selectors);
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

    measure();
    const settleTimerA = window.setTimeout(measure, 240);
    const settleTimerB = window.setTimeout(measure, 520);

    const scheduleMeasure = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    window.addEventListener("scroll", scheduleMeasure, true);
    window.addEventListener("resize", scheduleMeasure);

    return () => {
      window.clearTimeout(settleTimerA);
      window.clearTimeout(settleTimerB);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      resizeObserver?.disconnect();
    };
  }, [open, isTourMode, activeStep]);

  // Observe tour card height so placement stays accurate as step content changes.
  React.useLayoutEffect(() => {
    if (!open || !isTourMode) return;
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
  }, [open, isTourMode, surfaceRef]);

  // Keyboard stepping inside Tour mode.
  React.useEffect(() => {
    if (!open || !isTourMode || activeSteps.length === 0) return;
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
  }, [open, isTourMode, activeSteps.length, setStepIndex]);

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

  return {
    activeSteps,
    activeStep,
    pageSpotSteps,
    spotlight,
    viewport,
    cardLayout,
  };
}
