import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, Flag, Pencil, Plus, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listCtfEventsAdminPageFn } from "@/features/ctf/server-fns";

type CtfListSearch = {
  q?: string;
  status?: "published" | "scheduled" | "draft";
  page?: number;
};

function ctfStatus(publishedAt: Date | null, nowMs: number) {
  if (publishedAt === null) return "draft" as const;
  return publishedAt.getTime() <= nowMs ? ("published" as const) : ("scheduled" as const);
}

export const Route = createFileRoute("/admin/ctf/")({
  validateSearch: (search: Record<string, unknown>): CtfListSearch => {
    const out: CtfListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (
      search.status === "published" ||
      search.status === "scheduled" ||
      search.status === "draft"
    ) {
      out.status = search.status;
    }
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.page = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    status: search.status ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const nowMs = Date.now();
    const permissions = new Set(context.adminAccess.permissions);
    const canListEvents =
      permissions.has("ctf.event.view") || permissions.has("ctf.post_mortem.view");
    const canAddEvent = permissions.has("ctf.event.add");
    if (!canListEvents && !canAddEvent) {
      return null;
    }
    const emptyDirectory = {
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
    };
    const directory = canListEvents
      ? await listCtfEventsAdminPageFn({
          data: { ...deps, pageSize: 25 },
        }).catch(() => emptyDirectory)
      : emptyDirectory;
    return {
      directory,
      canAddEvent,
      canChangeEvent: permissions.has("ctf.event.change"),
      nowMs,
    };
  },
  component: AdminCtfListPage,
});

function AdminCtfListPage() {
  const loaderData = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!loaderData) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view CTF events.")}
        </p>
      </div>
    );
  }

  const { directory, canAddEvent, nowMs } = loaderData;
  const filtered = search.q !== undefined || search.status !== undefined;
  const status = search.status ?? "all";

  function updateSearch(patch: Partial<CtfListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: CtfListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.page || next.page <= 1) delete next.page;
        return next;
      },
    });
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ q: queryInput.trim() || undefined });
  }

  const activeFilters = [
    ...(search.q
      ? [
          {
            key: "q",
            label: translateAdminPhrase("Search: {query}").replace("{query}", search.q),
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            label: translateAdminPhrase("Status: {status}").replace(
              "{status}",
              translateAdminPhrase(
                search.status === "published"
                  ? "Published"
                  : search.status === "scheduled"
                    ? "Scheduled"
                    : "Draft",
              ),
            ),
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Flag className="h-7 w-7" />}
        title="CTF"
        description="Run capture-the-flag events, manage flags and clues, and publish post-mortems."
        actions={
          canAddEvent ? (
            <Link to="/admin/ctf/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New CTF")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="ctf-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="ctf-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search CTF title or slug")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${translateAdminPhrase(
          directory.totalCount === 1 ? "CTF" : "CTFs",
        )}`}
        filters={
          <label className="admin-label" htmlFor="ctf-list-status">
            {translateAdminPhrase("Status")}
            <select
              id="ctf-list-status"
              className="admin-input h-9 py-0"
              value={status}
              onChange={(event) =>
                updateSearch({
                  status:
                    event.target.value === "published" ||
                    event.target.value === "scheduled" ||
                    event.target.value === "draft"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All statuses")}</option>
              <option value="published">{translateAdminPhrase("Published")}</option>
              <option value="scheduled">{translateAdminPhrase("Scheduled")}</option>
              <option value="draft">{translateAdminPhrase("Draft")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={() => {
          setQueryInput("");
          void navigate({ search: () => ({}) });
        }}
      />

      <section className="admin-section overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase("All CTF events")}
            </h2>
            <p className="text-xs text-stone-500">
              {translateAdminPhrase(
                "Open a CTF to edit details, manage flags, and write its post-mortem.",
              )}
            </p>
          </div>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Flag className="h-5 w-5" />}
            title={filtered ? "No CTFs match these filters" : "No CTF events yet"}
            description={
              filtered
                ? "Try a different search or clear the filters."
                : "Create a CTF event to start adding flags and clues."
            }
            action={
              filtered ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQueryInput("");
                    void navigate({ search: () => ({}) });
                  }}
                >
                  Clear filters
                </Button>
              ) : canAddEvent ? (
                <Link to="/admin/ctf/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New CTF")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Event")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Starts")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Ends")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Flags")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((item) => {
                  const itemStatus = ctfStatus(item.publishedAt, nowMs);
                  const statusTone =
                    itemStatus === "published"
                      ? "success"
                      : itemStatus === "scheduled"
                        ? "warning"
                        : "neutral";
                  const statusDot =
                    itemStatus === "published"
                      ? "bg-emerald-500"
                      : itemStatus === "scheduled"
                        ? "bg-amber-500"
                        : "bg-stone-400";
                  const statusLabel =
                    itemStatus === "published"
                      ? "Published"
                      : itemStatus === "scheduled"
                        ? "Scheduled"
                        : "Draft";
                  return (
                    <tr
                      key={item.id}
                      className="group cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/ctf/$ctfId",
                            params: { ctfId: item.id },
                          });
                        })
                      }
                    >
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/ctf/$ctfId"
                          params={{ ctfId: item.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {item.titleSv}
                        </Link>
                        <p className="mt-0.5 font-mono text-[11px] text-stone-400">/{item.slug}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                          <span>{formatAdminDateTime(item.startDate)}</span>
                          <Link
                            to="/admin/ctf/$ctfId"
                            params={{ ctfId: item.id }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {item.flagCount}{" "}
                            {translateAdminPhrase(item.flagCount === 1 ? "flag" : "flags")}
                          </Link>
                          <AdminStatusBadge tone={statusTone}>
                            <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
                            {statusLabel}
                          </AdminStatusBadge>
                        </div>
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        {formatAdminDateTime(item.startDate)}
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        {formatAdminDateTime(item.endDate)}
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        <Link
                          to="/admin/ctf/$ctfId"
                          params={{ ctfId: item.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`Open flags for ${item.titleSv}`}
                        >
                          {item.flagCount}{" "}
                          {translateAdminPhrase(item.flagCount === 1 ? "flag" : "flags")}
                        </Link>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={statusTone}>
                          <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
                          {statusLabel}
                        </AdminStatusBadge>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to="/admin/ctf/$ctfId"
                            params={{ ctfId: item.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit")}
                          </Link>
                          <Link
                            to="/ctf/$slug"
                            params={{ slug: item.slug }}
                            target="_blank"
                            aria-label={translateAdminPhrase(
                              "View public page for {title}",
                            ).replace("{title}", item.titleSv)}
                            className="inline-flex h-8 items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel={translateAdminPhrase("CTFs")}
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
