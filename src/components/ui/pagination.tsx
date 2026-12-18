export type PaginationToken = number | "ellipsis-left" | "ellipsis-right";

/**
 * Builds windowed page tokens matching legacy Django pagination:
 * always shows page 1, last page, and a window around the current page
 * separated by ellipses when needed.
 */
export function buildPaginationTokens(
  currentPage: number,
  totalPages: number,
  radius = 2,
): PaginationToken[] {
  if (totalPages <= 1) return [];
  const safeCurrent = Math.max(1, Math.min(totalPages, currentPage));
  const start = Math.max(1, safeCurrent - radius);
  const end = Math.min(totalPages, safeCurrent + radius);

  const tokens: PaginationToken[] = [];
  if (start > 1) {
    tokens.push(1);
    if (start > 2) {
      tokens.push("ellipsis-left");
    }
  }
  for (let p = start; p <= end; p++) {
    tokens.push(p);
  }
  if (end < totalPages) {
    if (end < totalPages - 1) {
      tokens.push("ellipsis-right");
    }
    tokens.push(totalPages);
  }
  return tokens;
}
