import { Download, Search, X } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EXAM_FILES_PAGE_SIZE, filterAndPaginateExamFiles } from "@/features/exambank/filter";
import { m } from "@/paraglide/messages";
import { formatHelsinkiDateDot } from "@/platform/i18n/helsinki-time";

export interface ExamArchiveFileRow {
  id: string;
  title: string;
  storageKey: string;
  createdAt: Date | string;
  downloadUrl: string | null;
}

export function ExamArchiveFileList({
  files,
  query,
  page,
  onQueryChange,
  onPageChange,
  noFilesLabel,
  downloadLabel,
  unavailableLabel,
}: {
  files: readonly ExamArchiveFileRow[];
  query: string;
  page: number;
  onQueryChange: (nextQuery: string) => void;
  onPageChange: (nextPage: number) => void;
  noFilesLabel: string;
  downloadLabel: string;
  unavailableLabel: string;
}) {
  const [inputValue, setInputValue] = React.useState(query);

  React.useEffect(() => {
    setInputValue((current) => (current.trim() === query ? current : query));
  }, [query]);

  const result = React.useMemo(
    () =>
      filterAndPaginateExamFiles(files, {
        query: inputValue,
        page,
        pageSize: EXAM_FILES_PAGE_SIZE,
      }),
    [files, inputValue, page],
  );

  if (files.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-10 text-center text-sm text-[var(--muted-foreground)]">
        {noFilesLabel}
      </p>
    );
  }

  function handleInputChange(next: string) {
    setInputValue(next);
    onQueryChange(next);
  }

  function handleClear() {
    setInputValue("");
    onQueryChange("");
  }

  const hasFilter = result.query.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-60 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]"
          />
          <Input
            type="text"
            aria-label={m.exambank_search_label()}
            placeholder={m.exambank_search_placeholder()}
            value={inputValue}
            onChange={(event) => handleInputChange(event.target.value)}
            maxLength={150}
            className="pl-9 pr-20"
          />
          {inputValue ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleClear}
              className="absolute top-1/2 right-1 h-7 -translate-y-1/2 px-2 text-xs"
            >
              <X className="mr-1 h-3.5 w-3.5" />
              {m.exambank_search_clear()}
            </Button>
          ) : null}
        </div>
        <p className="text-xs font-medium tabular-nums text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
          {hasFilter
            ? m.exambank_results_count({
                count: String(result.filteredCount),
                total: String(result.total),
              })
            : m.exambank_total_count({ total: String(result.total) })}
        </p>
      </div>

      {result.items.length === 0 ? (
        <div className="space-y-3 rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-10 text-center text-sm text-[var(--muted-foreground)]">
          <p>{m.exambank_no_matches()}</p>
          <Button type="button" size="sm" variant="outline" onClick={handleClear}>
            {m.exambank_search_clear()}
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)]">
          {result.items.map((file) => {
            const uploadedDate = formatHelsinkiDateDot(file.createdAt, { pad: false });
            return (
              <li key={file.id} className="flex items-center justify-between gap-3 p-4">
                <div className="min-w-0 space-y-0.5">
                  <p className="break-words text-sm font-medium">{file.title}</p>
                  {uploadedDate ? (
                    <p className="text-xs tabular-nums text-[var(--muted-foreground)]">
                      {uploadedDate}
                    </p>
                  ) : null}
                </div>
                {file.downloadUrl ? (
                  <a
                    href={file.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
                  >
                    <Download className="h-4 w-4" />
                    {downloadLabel}
                  </a>
                ) : (
                  <span className="shrink-0 text-xs text-[var(--muted-foreground)]">
                    {unavailableLabel}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {result.totalPages > 1 ? (
        <nav
          aria-label={m.common_pagination()}
          className="flex items-center justify-center gap-4 text-sm"
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={result.page <= 1}
            onClick={() => onPageChange(result.page - 1)}
          >
            {m.common_previous()}
          </Button>
          <span className="tabular-nums">
            {result.page} / {result.totalPages}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={result.page >= result.totalPages}
            onClick={() => onPageChange(result.page + 1)}
          >
            {m.common_next()}
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
