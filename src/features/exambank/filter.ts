import { formatHelsinkiDateDot, helsinkiDateKey } from "@/platform/i18n/helsinki-time";

export const EXAM_FILES_PAGE_SIZE = 15;

export interface ExamFileSearch {
  q?: string;
  page?: number;
}

export function parseExamFileSearch(search: Record<string, unknown>): ExamFileSearch {
  const rawQ = typeof search.q === "string" ? search.q.trim().slice(0, 150) : "";
  const rawPage =
    typeof search.page === "number"
      ? search.page
      : typeof search.page === "string" && /^\d+$/.test(search.page.trim())
        ? Number.parseInt(search.page.trim(), 10)
        : Number.NaN;
  const page =
    Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= 10_000 ? rawPage : undefined;
  return {
    ...(rawQ ? { q: rawQ } : {}),
    ...(page && page > 1 ? { page } : {}),
  };
}

export function extractExamFilename(storageKey: string): string {
  const normalized = storageKey.trim();
  if (!normalized) return "";
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
}

export interface FilterableExamFile {
  title: string;
  storageKey: string;
  createdAt: Date | string;
}

export interface ExamFilePageResult<T> {
  items: T[];
  total: number;
  filteredCount: number;
  page: number;
  totalPages: number;
  pageSize: number;
  query: string;
}

/**
 * Case-insensitive multi-token search across exam title, storage filename, and
 * Helsinki upload dates (`DD.MM.YYYY`, `D.M.YYYY`, `YYYY-MM-DD`), followed by
 * clamped pagination (default 15 items per page).
 */
export function filterAndPaginateExamFiles<T extends FilterableExamFile>(
  files: readonly T[],
  options?: { query?: string; page?: number; pageSize?: number },
): ExamFilePageResult<T> {
  const query = options?.query?.trim() ?? "";
  const pageSize = Math.max(1, options?.pageSize ?? EXAM_FILES_PAGE_SIZE);
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);

  const filtered =
    tokens.length === 0
      ? [...files]
      : files.filter((file) => {
          const filename = extractExamFilename(file.storageKey);
          const dateDotPadded = formatHelsinkiDateDot(file.createdAt, { pad: true });
          const dateDotCompact = formatHelsinkiDateDot(file.createdAt, { pad: false });
          const dateIso = helsinkiDateKey(file.createdAt);
          const haystack =
            `${file.title} ${filename} ${dateDotPadded} ${dateDotCompact} ${dateIso}`.toLowerCase();
          return tokens.every((token) => haystack.includes(token));
        });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const requestedPage = options?.page ?? 1;
  const page = Math.min(Math.max(1, Math.trunc(requestedPage) || 1), totalPages);
  const startIndex = (page - 1) * pageSize;

  return {
    items: filtered.slice(startIndex, startIndex + pageSize),
    total: files.length,
    filteredCount: filtered.length,
    page,
    totalPages,
    pageSize,
    query,
  };
}
