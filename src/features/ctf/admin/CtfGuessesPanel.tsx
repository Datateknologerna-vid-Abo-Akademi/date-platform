import { History, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminEmptyState,
  AdminPagination,
  AdminSearchButton,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listCtfGuessesAdminPageFn } from "../server-fns";
import type { CtfGuessesPage } from "./ctf-admin-types";

export function CtfGuessesPanel({
  eventId,
  initialGuesses,
}: {
  eventId: string;
  initialGuesses: CtfGuessesPage;
}) {
  const [guesses, setGuesses] = React.useState<CtfGuessesPage>(initialGuesses);
  const [queryInput, setQueryInput] = React.useState("");
  const [appliedQuery, setAppliedQuery] = React.useState("");
  const [correctFilter, setCorrectFilter] = React.useState<"all" | "yes" | "no">("all");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setGuesses(initialGuesses);
  }, [initialGuesses]);

  async function loadPage(params: { query: string; correct: "all" | "yes" | "no"; page: number }) {
    setLoading(true);
    setError(null);
    try {
      const next = await listCtfGuessesAdminPageFn({
        data: {
          ctfId: eventId,
          query: params.query || undefined,
          correct: params.correct,
          page: params.page,
          pageSize: 25,
        },
      });
      setGuesses(next);
    } catch {
      setError("Could not load guesses.");
    } finally {
      setLoading(false);
    }
  }

  function handleSearch(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const trimmed = queryInput.trim();
    setAppliedQuery(trimmed);
    void loadPage({ query: trimmed, correct: correctFilter, page: 1 });
  }

  function handleCorrectChange(nextCorrect: "all" | "yes" | "no") {
    setCorrectFilter(nextCorrect);
    void loadPage({ query: appliedQuery, correct: nextCorrect, page: 1 });
  }

  const hasFilters = Boolean(appliedQuery) || correctFilter !== "all";

  return (
    <AdminSection
      tourId="ctf-guesses"
      icon={<History className="h-4 w-4" />}
      title={translateAdminPhrase("Guesses ({count})").replace(
        "{count}",
        String(guesses.totalCount),
      )}
      description="Submitted flag guesses from participants, newest first."
    >
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <form
          onSubmit={handleSearch}
          data-admin-search-form="true"
          className="flex min-w-[220px] flex-1 items-center gap-2"
        >
          <label className="sr-only" htmlFor="ctf-guesses-search">
            {translateAdminPhrase("Search")}
          </label>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
            <Input
              id="ctf-guesses-search"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              placeholder={translateAdminPhrase("Search guess, flag, or user")}
              className="pl-8"
            />
          </div>
          <AdminSearchButton />
        </form>
        <label className="admin-label" htmlFor="ctf-guesses-correct">
          {translateAdminPhrase("Result")}
          <select
            id="ctf-guesses-correct"
            className="admin-input h-9 py-0"
            value={correctFilter}
            onChange={(event) =>
              handleCorrectChange(
                event.target.value === "yes" || event.target.value === "no"
                  ? event.target.value
                  : "all",
              )
            }
          >
            <option value="all">{translateAdminPhrase("All")}</option>
            <option value="yes">{translateAdminPhrase("Correct")}</option>
            <option value="no">{translateAdminPhrase("Incorrect")}</option>
          </select>
        </label>
        {hasFilters ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => {
              setQueryInput("");
              setAppliedQuery("");
              setCorrectFilter("all");
              void loadPage({ query: "", correct: "all", page: 1 });
            }}
          >
            {translateAdminPhrase("Clear filters")}
          </Button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="mb-3 text-sm font-medium text-red-700">
          {translateAdminPhrase(error)}
        </p>
      ) : null}

      {guesses.items.length === 0 ? (
        <AdminEmptyState
          icon={<History className="h-5 w-5" />}
          title={hasFilters ? "No guesses match these filters" : "No guesses recorded yet"}
          description={
            hasFilters
              ? "Try a different search term or result filter."
              : "Participant submissions will appear here once the CTF opens."
          }
        />
      ) : (
        <div
          className={`overflow-x-auto rounded-lg border border-[var(--border)] ${loading ? "opacity-60" : ""}`}
        >
          <table className="w-full text-left text-sm md:min-w-[680px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Flag")}
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("User")}
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Guess")}
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Result")}
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  {translateAdminPhrase("Submitted")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {guesses.items.map((item) => (
                <tr key={item.id} className="hover:bg-stone-50/80">
                  <td className="px-4 py-3">
                    <p className="font-medium text-stone-900">{item.flagTitle}</p>
                    <p className="font-mono text-[11px] text-stone-400">/{item.flagSlug}</p>
                  </td>
                  <td className="px-4 py-3 text-stone-700">
                    <p className="font-medium text-stone-900">
                      {item.userName || item.userUsername || item.userId}
                    </p>
                    {item.userUsername ? (
                      <p className="font-mono text-[11px] text-stone-400">@{item.userUsername}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs break-all text-stone-700">
                      {item.guess}
                    </code>
                  </td>
                  <td className="px-4 py-3">
                    <AdminStatusBadge tone={item.correct ? "success" : "neutral"}>
                      {translateAdminPhrase(item.correct ? "Correct" : "Incorrect")}
                    </AdminStatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-stone-500">
                    {formatAdminDateTime(item.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <AdminPagination
            page={guesses.page}
            totalPages={guesses.totalPages}
            totalCount={guesses.totalCount}
            itemLabel={translateAdminPhrase("guesses")}
            onPrevious={() =>
              void loadPage({
                query: appliedQuery,
                correct: correctFilter,
                page: Math.max(1, guesses.page - 1),
              })
            }
            onNext={() =>
              void loadPage({
                query: appliedQuery,
                correct: correctFilter,
                page: Math.min(guesses.totalPages, guesses.page + 1),
              })
            }
          />
        </div>
      )}
    </AdminSection>
  );
}
