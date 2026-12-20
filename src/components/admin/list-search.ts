import * as React from "react";

export interface PatchAdminListSearchOptions<TSearch extends Record<string, unknown>> {
  resetPage?: boolean;
  defaultValues?: Partial<Record<keyof TSearch, unknown>>;
}

/**
 * Parse an optional positive integer page query parameter.
 * Returns undefined for page 1 or invalid values so URLs stay clean.
 */
export function parseAdminPageParam(raw: unknown): number | undefined {
  const parsed =
    typeof raw === "number" ? raw : typeof raw === "string" ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 2 ? Math.floor(parsed) : undefined;
}

/**
 * Merge a search parameter patch into the previous admin list search state.
 * Optionally resets `page`, strips empty/default values, and drops `page <= 1`.
 */
export function patchAdminListSearch<TSearch extends { page?: number }>(
  prev: TSearch,
  patch: Partial<TSearch>,
  options: PatchAdminListSearchOptions<TSearch> = {},
): TSearch {
  const { resetPage = true, defaultValues } = options;
  const next: Record<string, unknown> = { ...prev, ...patch };

  if (resetPage) {
    delete next.page;
  }

  for (const key of Object.keys(next)) {
    const value = next[key];
    if (value === undefined || value === null || value === "") {
      delete next[key];
      continue;
    }
    if (defaultValues && key in defaultValues && value === defaultValues[key as keyof TSearch]) {
      delete next[key];
    }
  }

  const page = next.page;
  if (typeof page !== "number" || !Number.isFinite(page) || page <= 1) {
    delete next.page;
  } else {
    next.page = Math.floor(page);
  }

  return next as TSearch;
}

export interface UseAdminListSearchOptions<TSearch extends { q?: string; page?: number }> {
  search: TSearch;
  setSearch: (updater: (prev: TSearch) => TSearch) => void;
  defaultValues?: Partial<Record<keyof TSearch, unknown>>;
  onBeforeChange?: () => void;
}

/**
 * Shared search/filter state helper for paginated admin list routes.
 * Syncs the search input with `search.q` and normalizes patches via `patchAdminListSearch`.
 */
export function useAdminListSearch<TSearch extends { q?: string; page?: number }>({
  search,
  setSearch,
  defaultValues,
  onBeforeChange,
}: UseAdminListSearchOptions<TSearch>) {
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  function updateSearch(patch: Partial<TSearch>, resetPage = true) {
    onBeforeChange?.();
    setSearch((prev) => patchAdminListSearch(prev, patch, { resetPage, defaultValues }));
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ q: queryInput.trim() || undefined } as Partial<TSearch>);
  }

  function clearFilters() {
    setQueryInput("");
    onBeforeChange?.();
    setSearch(() => ({}) as TSearch);
  }

  return {
    queryInput,
    setQueryInput,
    updateSearch,
    submitSearch,
    clearFilters,
  };
}
