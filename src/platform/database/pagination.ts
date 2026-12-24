import { z } from "zod";

export const AdminIdSchema = z.object({ id: z.string().min(1) });

export const AdminListPageSchema = z.object({
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export interface PaginationInput {
  page?: number;
  pageSize?: number;
}

export interface PaginationBoundsOptions {
  defaultPageSize?: number;
  maxPageSize?: number;
}

export interface NormalizedPagination {
  requestedPage: number;
  pageSize: number;
}

export interface PaginationBounds {
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  offset: number;
}

export interface PaginatedResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function normalizePagination(
  input: PaginationInput = {},
  options: PaginationBoundsOptions = {},
): NormalizedPagination {
  const defaultPageSize = options.defaultPageSize ?? 25;
  const maxPageSize = options.maxPageSize ?? 100;
  const rawPageSize = input.pageSize ?? defaultPageSize;
  const safePageSize = Number.isFinite(rawPageSize) ? Math.floor(rawPageSize) : defaultPageSize;
  const pageSize = Math.min(Math.max(safePageSize, 1), maxPageSize);
  const rawPage = input.page ?? 1;
  const safePage = Number.isFinite(rawPage) ? Math.floor(rawPage) : 1;
  const requestedPage = Math.max(safePage, 1);
  return { requestedPage, pageSize };
}

export function resolvePaginationBounds(
  totalCount: number,
  input: PaginationInput = {},
  options: PaginationBoundsOptions = {},
): PaginationBounds {
  const { requestedPage, pageSize } = normalizePagination(input, options);
  const safeTotal = Math.max(0, Number.isFinite(totalCount) ? Math.floor(totalCount) : 0);
  const totalPages = Math.max(1, Math.ceil(safeTotal / pageSize));
  const page = Math.min(requestedPage, totalPages);
  return {
    totalCount: safeTotal,
    page,
    pageSize,
    totalPages,
    offset: (page - 1) * pageSize,
  };
}

export interface RunPaginatedQueryOptions<T> extends PaginationInput, PaginationBoundsOptions {
  count: () => Promise<number>;
  fetchItems: (bounds: {
    limit: number;
    offset: number;
    page: number;
    totalCount: number;
  }) => Promise<T[]>;
}

/**
 * Runs a two-step count + page query with clamped page/pageSize bounds.
 * Skips `fetchItems` when `totalCount` is 0.
 */
export async function runPaginatedQuery<T>(
  options: RunPaginatedQueryOptions<T>,
): Promise<PaginatedResult<T>> {
  const rawCount = await options.count();
  const { totalCount, page, pageSize, totalPages, offset } = resolvePaginationBounds(
    rawCount,
    options,
    options,
  );
  if (totalCount === 0) {
    return { items: [], totalCount: 0, page, pageSize, totalPages };
  }
  const items = await options.fetchItems({ limit: pageSize, offset, page, totalCount });
  return { items, totalCount, page, pageSize, totalPages };
}

export interface RunBatchedPaginatedQueryOptions<T>
  extends PaginationInput,
    PaginationBoundsOptions {
  fetchInitial: (bounds: {
    limit: number;
    offset: number;
  }) => Promise<{ totalCount: number; items: T[] }>;
  fetchPage: (bounds: { limit: number; offset: number }) => Promise<T[]>;
}

/**
 * Runs a single-roundtrip batched count + items query for D1, falling back to a
 * second read only when `requestedPage` exceeded `totalPages` on a non-empty result.
 */
export async function runBatchedPaginatedQuery<T>(
  options: RunBatchedPaginatedQueryOptions<T>,
): Promise<PaginatedResult<T>> {
  const { requestedPage, pageSize } = normalizePagination(options, options);
  const initial = await options.fetchInitial({
    limit: pageSize,
    offset: (requestedPage - 1) * pageSize,
  });
  const { totalCount, page, totalPages, offset } = resolvePaginationBounds(
    initial.totalCount,
    { page: requestedPage, pageSize },
    options,
  );
  const items =
    page === requestedPage || totalCount === 0
      ? initial.items
      : await options.fetchPage({ limit: pageSize, offset });
  return { items, totalCount, page, pageSize, totalPages };
}
