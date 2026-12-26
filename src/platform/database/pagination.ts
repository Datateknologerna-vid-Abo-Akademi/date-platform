import type { RunnableQuery } from "drizzle-orm/runnable-query";
import { z } from "zod";
import type { Database } from "./index";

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

export type BatchedCountQuery = RunnableQuery<
  ReadonlyArray<{ total?: unknown; n?: unknown }>,
  "sqlite"
>;

export type BatchedRowsQuery<T> = RunnableQuery<T[], "sqlite"> & PromiseLike<T[]>;

export interface RunBatchedDbPageOptions<T> extends PaginationInput, PaginationBoundsOptions {
  countQuery: BatchedCountQuery;
  buildRowsQuery: (bounds: { limit: number; offset: number }) => BatchedRowsQuery<T>;
}

/**
 * Convenience wrapper over `runBatchedPaginatedQuery` for the common Drizzle D1
 * pattern of batching `[countQuery, buildRowsQuery({ limit, offset })]`.
 */
export function runBatchedDbPage<T>(
  db: Pick<Database, "batch">,
  options: RunBatchedDbPageOptions<T>,
): Promise<PaginatedResult<T>> {
  return runBatchedPaginatedQuery({
    page: options.page,
    pageSize: options.pageSize,
    defaultPageSize: options.defaultPageSize,
    maxPageSize: options.maxPageSize,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        options.countQuery,
        options.buildRowsQuery({ limit, offset }),
      ]);
      const firstCount = countRows[0];
      return {
        totalCount: Number(firstCount?.total ?? firstCount?.n ?? 0),
        items,
      };
    },
    fetchPage: ({ limit, offset }) => Promise.resolve(options.buildRowsQuery({ limit, offset })),
  });
}
