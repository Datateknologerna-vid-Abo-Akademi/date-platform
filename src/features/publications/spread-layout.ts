export type PagesPerView = 1 | 2;
export type FlipDirection = "next" | "prev" | "none";

export interface SpreadLayout {
  type: "single" | "cover-right" | "cover-left" | "spread";
  currentPage: number;
  leftPage: number | null;
  rightPage: number | null;
  isFirstSpread: boolean;
  isLastSpread: boolean;
}

/**
 * Normalizes a requested page number to the canonical anchor page for the
 * active magazine layout:
 * - Single-page mode: any page clamped to [1, numPages].
 * - Two-page mode: page 1 (front cover solo on right), paired even-odd inner
 *   spreads (2,3), (4,5), ..., and the final page solo on left when total
 *   pages is even.
 */
export function normalizeTargetPage(
  target: number,
  numPages: number,
  pagesPerView: PagesPerView,
): number {
  if (numPages <= 0) return 1;
  const clamped = Math.min(Math.max(1, Math.trunc(target)), numPages);
  if (pagesPerView !== 2 || numPages === 1) return clamped;
  if (clamped === 1) return 1;
  if (clamped === numPages && numPages % 2 === 0) return clamped;
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

/**
 * Computes the magazine spread slots for a given page and view mode.
 */
export function getSpreadLayout(
  page: number,
  numPages: number,
  pagesPerView: PagesPerView,
): SpreadLayout {
  const safeTotal = Math.max(1, Math.trunc(numPages));
  const normalizedPage = normalizeTargetPage(page, safeTotal, pagesPerView);

  if (pagesPerView !== 2 || safeTotal === 1) {
    return {
      type: "single",
      currentPage: normalizedPage,
      leftPage: normalizedPage,
      rightPage: null,
      isFirstSpread: normalizedPage <= 1,
      isLastSpread: normalizedPage >= safeTotal,
    };
  }

  if (normalizedPage === 1) {
    return {
      type: "cover-right",
      currentPage: 1,
      leftPage: null,
      rightPage: 1,
      isFirstSpread: true,
      isLastSpread: false,
    };
  }

  if (normalizedPage === safeTotal && safeTotal % 2 === 0) {
    return {
      type: "cover-left",
      currentPage: normalizedPage,
      leftPage: normalizedPage,
      rightPage: null,
      isFirstSpread: false,
      isLastSpread: true,
    };
  }

  const rightPage = Math.min(normalizedPage + 1, safeTotal);
  return {
    type: "spread",
    currentPage: normalizedPage,
    leftPage: normalizedPage,
    rightPage,
    isFirstSpread: false,
    isLastSpread: rightPage >= safeTotal,
  };
}

export function getPreviousPagePosition(
  page: number,
  numPages: number,
  pagesPerView: PagesPerView,
): number {
  const layout = getSpreadLayout(page, numPages, pagesPerView);
  if (layout.isFirstSpread) return layout.currentPage;
  if (pagesPerView !== 2) return Math.max(1, layout.currentPage - 1);
  const left = layout.leftPage ?? layout.currentPage;
  if (left <= 2) return 1;
  return normalizeTargetPage(left - 2, numPages, 2);
}

export function getNextPagePosition(
  page: number,
  numPages: number,
  pagesPerView: PagesPerView,
): number {
  const layout = getSpreadLayout(page, numPages, pagesPerView);
  if (layout.isLastSpread) return layout.currentPage;
  if (pagesPerView !== 2) return Math.min(numPages, layout.currentPage + 1);
  const nextPage = layout.rightPage ? layout.rightPage + 1 : layout.currentPage + 1;
  return normalizeTargetPage(nextPage, numPages, 2);
}

export function getSpreadProgressPercent(
  page: number,
  numPages: number,
  pagesPerView: PagesPerView,
): number {
  if (numPages <= 0) return 0;
  const layout = getSpreadLayout(page, numPages, pagesPerView);
  const furthestVisible = layout.rightPage ?? layout.leftPage ?? layout.currentPage;
  return Math.min(100, Math.max(0, (furthestVisible / numPages) * 100));
}

/**
 * Computes neighbor page numbers around the current spread to warm in PDF.js.
 */
export function getNeighborPagesToPreload(
  page: number,
  numPages: number,
  pagesPerView: PagesPerView,
): number[] {
  if (numPages <= 1) return [];
  const layout = getSpreadLayout(page, numPages, pagesPerView);
  const activePages = new Set<number>();
  if (layout.leftPage !== null) activePages.add(layout.leftPage);
  if (layout.rightPage !== null) activePages.add(layout.rightPage);

  const candidates = new Set<number>();
  for (let offset = -2; offset <= 3; offset++) {
    const candidate = layout.currentPage + offset;
    if (candidate >= 1 && candidate <= numPages && !activePages.has(candidate)) {
      candidates.add(candidate);
    }
  }
  return Array.from(candidates);
}
