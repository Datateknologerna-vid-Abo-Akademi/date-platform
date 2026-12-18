import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Calendar, Download, ExternalLink, Pencil, Plus, Search } from "lucide-react";
import * as React from "react";
import {
  formatAdminDateTime,
  helsinkiDayEndIso,
  helsinkiDayStartIso,
} from "@/components/admin/admin-format";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { DateTimePicker } from "@/components/admin/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { exportBillingInvoicesCsvAdminFn } from "@/features/billing/server-fns";
import { bulkSetEventsPublishedFn, listAdminEventsPageFn } from "@/features/events/server-fns";
import { downloadCsvFile } from "@/lib/csv-download";

type EventListSearch = {
  q?: string;
  status?: "published" | "scheduled" | "draft";
  registration?: "open" | "closed";
  from?: string;
  to?: string;
  page?: number;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const Route = createFileRoute("/admin/events/")({
  validateSearch: (search: Record<string, unknown>): EventListSearch => {
    const out: EventListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (
      search.status === "published" ||
      search.status === "scheduled" ||
      search.status === "draft"
    ) {
      out.status = search.status;
    }
    if (search.registration === "open" || search.registration === "closed") {
      out.registration = search.registration;
    }
    if (typeof search.from === "string" && DATE_RE.test(search.from)) out.from = search.from;
    if (typeof search.to === "string" && DATE_RE.test(search.to)) out.to = search.to;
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
    registration: search.registration ?? "all",
    startsFrom: helsinkiDayStartIso(search.from ?? ""),
    startsTo: helsinkiDayEndIso(search.to ?? ""),
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const nowMs = Date.now();
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("events.event.view")) return null;
    const directory = await listAdminEventsPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAddEvent: permissions.has("events.event.add"),
      canPublishEvent: permissions.has("events.event.publish"),
      canViewRegistrations: permissions.has("events.registration.view"),
      canExportInvoices:
        permissions.has("billing.invoice.view") && permissions.has("billing.config.view"),
      nowMs,
    };
  },
  component: AdminEventsListPage,
});

async function downloadEventInvoicesCsv(eventId: string, eventSlug: string) {
  const csv = await exportBillingInvoicesCsvAdminFn({ data: eventId });
  downloadCsvFile(csv, `${eventSlug}-invoices.csv`);
}

function eventStatus(post: { publishedAt: Date | null }, now: number) {
  if (post.publishedAt === null) return "draft" as const;
  return post.publishedAt.getTime() <= now ? ("published" as const) : ("scheduled" as const);
}

function AdminEventsListPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view events.")}
        </p>
      </div>
    );
  }

  const {
    directory,
    canAddEvent,
    canPublishEvent,
    canViewRegistrations,
    canExportInvoices,
    nowMs,
  } = data;
  const statusLabels = {
    published: "Published",
    scheduled: "Scheduled",
    draft: "Draft",
  } as const;
  const filtered =
    search.q !== undefined ||
    search.status !== undefined ||
    search.registration !== undefined ||
    search.from !== undefined ||
    search.to !== undefined;

  function updateSearch(patch: Partial<EventListSearch>, resetPage = true) {
    setSelected(new Set());
    void navigate({
      search: (prev) => {
        const next: EventListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.registration) delete next.registration;
        if (!next.from) delete next.from;
        if (!next.to) delete next.to;
        if (!next.page || next.page <= 1) delete next.page;
        return next;
      },
    });
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ q: queryInput.trim() || undefined });
  }

  function clearFilters() {
    setQueryInput("");
    setSelected(new Set());
    void navigate({ search: () => ({}) });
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
              translateAdminPhrase(statusLabels[search.status]),
            ),
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.registration
      ? [
          {
            key: "registration",
            label: translateAdminPhrase("Registration: {status}").replace(
              "{status}",
              translateAdminPhrase(search.registration === "open" ? "Sign-up open" : "Sign-up off"),
            ),
            onRemove: () => updateSearch({ registration: undefined }),
          },
        ]
      : []),
    ...(search.from
      ? [
          {
            key: "from",
            label: translateAdminPhrase("Starts after: {date}").replace("{date}", search.from),
            onRemove: () => updateSearch({ from: undefined }),
          },
        ]
      : []),
    ...(search.to
      ? [
          {
            key: "to",
            label: translateAdminPhrase("Starts before: {date}").replace("{date}", search.to),
            onRemove: () => updateSearch({ to: undefined }),
          },
        ]
      : []),
  ];

  const allVisibleSelected =
    directory.items.length > 0 && directory.items.every((event) => selected.has(event.id));

  function toggleAll() {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const event of directory.items) next.delete(event.id);
      } else {
        for (const event of directory.items) next.add(event.id);
      }
      return next;
    });
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function bulkPublish(published: boolean) {
    if (selected.size === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await bulkSetEventsPublishedFn({
        data: { eventIds: [...selected], published },
      });
      const count = result.updated;
      setSelected(new Set());
      await router.invalidate();
      const messageKey = published
        ? count === 1
          ? "{count} event published."
          : "{count} events published."
        : count === 1
          ? "{count} event unpublished."
          : "{count} events unpublished.";
      setNotice({
        tone: "success",
        message: translateAdminPhrase(messageKey).replace("{count}", String(count)),
      });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not update the selected events."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<Calendar className="h-7 w-7" />}
        title="Events"
        description="Publish events, shape the registration form, and follow capacity and billing."
        actions={
          canAddEvent ? (
            <Link to="/admin/events/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New event")}
            </Link>
          ) : null
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="event-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="event-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search event title or slug")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} event" : "{count} events",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <>
            <label className="admin-label" htmlFor="event-list-status">
              {translateAdminPhrase("Status")}
              <select
                id="event-list-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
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
            <label className="admin-label" htmlFor="event-list-registration">
              {translateAdminPhrase("Registration")}
              <select
                id="event-list-registration"
                className="admin-input h-9 py-0"
                value={search.registration ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    registration:
                      event.target.value === "open" || event.target.value === "closed"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("Any")}</option>
                <option value="open">{translateAdminPhrase("Sign-up open")}</option>
                <option value="closed">{translateAdminPhrase("Sign-up off")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="event-list-from">
              {translateAdminPhrase("Starts after")}
              <DateTimePicker
                id="event-list-from"
                mode="date"
                value={search.from ?? ""}
                onChange={(value) => updateSearch({ from: value || undefined })}
              />
            </label>
            <label className="admin-label" htmlFor="event-list-to">
              {translateAdminPhrase("Starts before")}
              <DateTimePicker
                id="event-list-to"
                mode="date"
                value={search.to ?? ""}
                onChange={(value) => updateSearch({ to: value || undefined })}
              />
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      {canPublishEvent && selected.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <span className="font-semibold text-amber-900">
            {translateAdminPhrase("{count} selected").replace("{count}", String(selected.size))}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkPublish(true)}
          >
            {translateAdminPhrase("Publish")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkPublish(false)}
          >
            {translateAdminPhrase("Unpublish")}
          </Button>
          <button
            type="button"
            className="ml-auto text-xs font-semibold text-amber-900 underline"
            onClick={() => setSelected(new Set())}
          >
            {translateAdminPhrase("Clear selection")}
          </button>
        </div>
      ) : null}

      <section className="admin-section overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase("All events")}
            </h2>
            <p className="text-xs text-stone-500">
              {translateAdminPhrase(
                "Open an event to edit its details, registration fields, and attendees.",
              )}
            </p>
          </div>
          {canPublishEvent && directory.items.length > 0 ? (
            <label className="flex items-center gap-2 text-xs font-semibold text-stone-600">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleAll}
                aria-label={translateAdminPhrase("Select all events on this page")}
              />
              {translateAdminPhrase("Select page")}
            </label>
          ) : null}
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Calendar className="h-5 w-5" />}
            title={filtered ? "No events match these filters" : "No events yet"}
            description={
              filtered
                ? "Try a different search or clear the filters."
                : "Create the first event to open registration and publish it on the public site."
            }
            action={
              filtered ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddEvent ? (
                <Link to="/admin/events/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New event")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[860px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  {canPublishEvent ? (
                    <th scope="col" className="w-10 px-4 py-3">
                      <span className="sr-only">{translateAdminPhrase("Select")}</span>
                    </th>
                  ) : null}
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Event")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Starts")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Registration")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Attendees")}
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
                {directory.items.map((event) => {
                  const status = eventStatus(event, nowMs);
                  const statusLabel =
                    status === "published"
                      ? translateAdminPhrase("Published")
                      : status === "scheduled"
                        ? translateAdminPhrase("Scheduled")
                        : translateAdminPhrase("Draft");
                  const statusTone =
                    status === "published"
                      ? "success"
                      : status === "scheduled"
                        ? "warning"
                        : "neutral";
                  const capacityLabel =
                    event.signUpMaxParticipants > 0
                      ? `${event.attendeeCount} / ${event.signUpMaxParticipants}`
                      : String(event.attendeeCount);
                  return (
                    <tr
                      key={event.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(clickEvent) =>
                        onAdminRowClick(clickEvent, () => {
                          void navigate({
                            to: "/admin/events/$eventId",
                            params: { eventId: event.id },
                          });
                        })
                      }
                    >
                      {canPublishEvent ? (
                        <td className="px-4 py-4" data-no-row-click>
                          <input
                            type="checkbox"
                            checked={selected.has(event.id)}
                            onChange={() => toggle(event.id)}
                            aria-label={translateAdminPhrase("Select {title}").replace(
                              "{title}",
                              event.titleSv,
                            )}
                          />
                        </td>
                      ) : null}
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/events/$eventId"
                          params={{ eventId: event.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {event.titleSv}
                        </Link>
                        <p className="mt-0.5 font-mono text-[11px] text-stone-400">/{event.slug}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                          <AdminStatusBadge tone={statusTone}>{statusLabel}</AdminStatusBadge>
                          <span>{formatAdminDateTime(event.eventDateStart)}</span>
                          <span>
                            {translateAdminPhrase(
                              event.signUpEnabled ? "Sign-up open" : "Sign-up off",
                            )}
                          </span>
                          {canViewRegistrations ? (
                            <Link
                              to="/admin/events/$eventId"
                              params={{ eventId: event.id }}
                              search={{ tab: "attendees" }}
                              className={ADMIN_COUNT_LINK_CLASS}
                              title={`View attendees for ${event.titleSv}`}
                            >
                              {capacityLabel}
                            </Link>
                          ) : (
                            <span>{capacityLabel}</span>
                          )}
                        </div>
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        {formatAdminDateTime(event.eventDateStart)}
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={event.signUpEnabled ? "info" : "neutral"}>
                          {translateAdminPhrase(
                            event.signUpEnabled ? "Sign-up open" : "Sign-up off",
                          )}
                        </AdminStatusBadge>
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        {canViewRegistrations ? (
                          <Link
                            to="/admin/events/$eventId"
                            params={{ eventId: event.id }}
                            search={{ tab: "attendees" }}
                            className={ADMIN_COUNT_LINK_CLASS}
                            title={`View attendees for ${event.titleSv}`}
                          >
                            {capacityLabel}
                          </Link>
                        ) : (
                          capacityLabel
                        )}
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={statusTone}>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              status === "published"
                                ? "bg-emerald-500"
                                : status === "scheduled"
                                  ? "bg-amber-500"
                                  : "bg-stone-400"
                            }`}
                          />
                          {statusLabel}
                        </AdminStatusBadge>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to="/admin/events/$eventId"
                            params={{ eventId: event.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit")}
                          </Link>
                          {status === "published" ? (
                            <Link
                              to="/events/$slug"
                              params={{ slug: event.slug }}
                              target="_blank"
                              aria-label={translateAdminPhrase(
                                "View public page for {title}",
                              ).replace("{title}", event.titleSv)}
                              className="inline-flex h-8 items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </Link>
                          ) : null}
                          {canExportInvoices ? (
                            <button
                              type="button"
                              aria-label={translateAdminPhrase(
                                "Export billing references for {title}",
                              ).replace("{title}", event.titleSv)}
                              className="inline-flex h-8 cursor-pointer items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                              onClick={() => void downloadEventInvoicesCsv(event.id, event.slug)}
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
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
          itemLabel={translateAdminPhrase("events")}
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
