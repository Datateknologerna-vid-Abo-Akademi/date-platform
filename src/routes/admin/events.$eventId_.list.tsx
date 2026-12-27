import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { Check, Eye, EyeOff, Printer, RotateCcw, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { getAdminEventAttendeeSheetFn } from "@/features/events/attendee-sheet-server-fns";
import type { AdminEventAttendeeSheetData } from "@/features/events/service";
import { getAdminLocale, pickLocalizedText } from "@/platform/i18n";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/admin/events/$eventId_/list")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("events.registration.view")) return null;
    const sheet = await getAdminEventAttendeeSheetFn({ data: { eventId: params.eventId } });
    if (!sheet) throw notFound();
    return sheet;
  },
  component: AdminEventAttendeeListPrintPage,
  notFoundComponent: createAdminNotFound({
    title: "Event not found",
    description: "This event may have been removed or the link is out of date.",
    backTo: "/admin/events",
    backLabel: "All events",
  }),
});

interface SheetColumn {
  id: string;
  label: string;
}

function AdminEventAttendeeListPrintPage() {
  const sheet = Route.useLoaderData();
  if (!sheet) {
    return (
      <AdminAccessDenied message="You do not have permission to view this event's attendee list." />
    );
  }
  return <EventAttendeeSheetView sheet={sheet} />;
}

function EventAttendeeSheetView({ sheet }: { sheet: AdminEventAttendeeSheetData }) {
  const { association } = rootRouteApi.useLoaderData();
  const locale = getAdminLocale();
  const { event, fields, attendees } = sheet;
  const [hiddenColumns, setHiddenColumns] = React.useState<Set<string>>(() => new Set());
  const [origin, setOrigin] = React.useState(() => association.siteUrl.replace(/\/+$/, ""));

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location?.origin) {
      setOrigin(window.location.origin.replace(/\/+$/, ""));
    }
  }, []);

  const showAvecColumn = event.avecAllowed || attendees.some((row) => Boolean(row.avecForName));
  const eventTitle = pickLocalizedText(
    { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
    locale,
  );
  const publicEventUrl = `${origin}/events/${encodeURIComponent(event.slug)}`;

  const columns: SheetColumn[] = React.useMemo(() => {
    const list: SheetColumn[] = [
      { id: "nr", label: "#" },
      { id: "name", label: translateAdminPhrase("Name") },
      { id: "email", label: translateAdminPhrase("Email") },
      ...fields.map((field) => ({
        id: `pref:${field.key}`,
        label: pickLocalizedText(
          { sv: field.labelSv, en: field.labelEn, fi: field.labelFi },
          locale,
        ),
      })),
    ];
    if (showAvecColumn) {
      list.push({ id: "avec", label: translateAdminPhrase("Avec for") });
    }
    list.push({ id: "registered", label: translateAdminPhrase("Registered") });
    return list;
  }, [fields, locale, showAvecColumn]);

  const visibleColumns = columns.filter((col) => !hiddenColumns.has(col.id));
  const hiddenColumnList = columns.filter((col) => hiddenColumns.has(col.id));

  function hideColumn(columnId: string) {
    setHiddenColumns((current) => {
      if (columns.length - current.size <= 1) return current;
      const next = new Set(current);
      next.add(columnId);
      return next;
    });
  }

  function restoreColumn(columnId: string) {
    setHiddenColumns((current) => {
      if (!current.has(columnId)) return current;
      const next = new Set(current);
      next.delete(columnId);
      return next;
    });
  }

  function showAllColumns() {
    setHiddenColumns(new Set());
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <AdminBackLink
          to="/admin/events/$eventId"
          params={{ eventId: event.id }}
          search={{ tab: "attendees" }}
          label="Back to attendees"
        />
        <div className="flex flex-wrap items-center gap-2">
          {hiddenColumnList.length > 0 ? (
            <Button type="button" size="sm" variant="outline" onClick={showAllColumns}>
              <RotateCcw className="h-3.5 w-3.5" /> {translateAdminPhrase("Show all columns")}
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" /> {translateAdminPhrase("Print list")}
          </Button>
        </div>
      </div>

      {hiddenColumnList.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-stone-50/70 px-4 py-2.5 text-xs print:hidden">
          <span className="font-medium text-stone-600">
            {translateAdminPhrase("Hidden columns")}:
          </span>
          {hiddenColumnList.map((col) => (
            <button
              key={col.id}
              type="button"
              onClick={() => restoreColumn(col.id)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100"
            >
              <Eye className="h-3 w-3" /> {col.label}
            </button>
          ))}
        </div>
      ) : null}

      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 shadow-xs sm:p-6 print:break-inside-auto print:border-0 print:bg-white print:p-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="text-xl font-bold text-stone-900 sm:text-2xl">
              <Link to="/events/$slug" params={{ slug: event.slug }} className="hover:underline">
                {eventTitle}
              </Link>
            </h1>
            <p className="text-sm text-stone-600">
              {translateAdminPhrase("Date")}: {formatAdminDateTime(event.eventDateStart)}
            </p>
            <p className="text-xs text-stone-500">
              {event.signUpMaxParticipants > 0
                ? `${attendees.length} / ${event.signUpMaxParticipants}`
                : String(attendees.length)}{" "}
              {translateAdminPhrase("attendees")}
            </p>
            <p className="text-xs text-stone-500 print:hidden">
              {translateAdminPhrase("Click any column heading to hide it before printing.")}
            </p>
          </div>

          <div className="flex flex-col items-center gap-1 rounded-lg border border-stone-200 bg-white p-2 text-center">
            <QRCodeSVG value={publicEventUrl} size={96} level="M" includeMargin={false} />
            <span className="max-w-[110px] truncate text-[10px] text-stone-500">
              /events/{event.slug}
            </span>
          </div>
        </div>

        {attendees.length === 0 ? (
          <p className="py-8 text-center text-sm text-stone-500">
            {translateAdminPhrase("No attendees registered yet.")}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b-2 border-stone-300 text-xs font-semibold text-stone-700">
                  {visibleColumns.map((col) => (
                    <th key={col.id} scope="col" className="px-2.5 py-2 align-bottom">
                      <button
                        type="button"
                        onClick={() => hideColumn(col.id)}
                        disabled={visibleColumns.length <= 1}
                        title={translateAdminPhrase("Hide column")}
                        className="group inline-flex cursor-pointer items-center gap-1 text-left font-semibold text-stone-800 hover:text-stone-950 disabled:cursor-default print:pointer-events-none"
                      >
                        <span>{col.label}</span>
                        {visibleColumns.length > 1 ? (
                          <EyeOff
                            aria-hidden="true"
                            className="h-3 w-3 text-stone-400 opacity-60 transition-opacity group-hover:opacity-100 print:hidden"
                          />
                        ) : null}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {attendees.map((row, index) => (
                  <tr
                    key={row.id}
                    className={row.isReserve ? "bg-amber-50/50 print:bg-stone-50" : undefined}
                  >
                    {visibleColumns.map((col) => {
                      if (col.id === "nr") {
                        return (
                          <td
                            key={col.id}
                            className="px-2.5 py-2 tabular-nums text-stone-700 whitespace-nowrap"
                          >
                            {index + 1}
                            {row.isReserve ? (
                              <span className="ml-1 text-[10px] font-semibold text-amber-800">
                                ({translateAdminPhrase("Reserve")})
                              </span>
                            ) : null}
                          </td>
                        );
                      }
                      if (col.id === "name") {
                        return (
                          <td key={col.id} className="px-2.5 py-2 font-medium text-stone-900">
                            {`${row.firstName} ${row.lastName}`.trim() || "-"}
                            {row.anonymous ? (
                              <span className="ml-1 text-xs font-normal text-stone-500">
                                ({translateAdminPhrase("Anonymous")})
                              </span>
                            ) : null}
                          </td>
                        );
                      }
                      if (col.id === "email") {
                        return (
                          <td key={col.id} className="px-2.5 py-2 text-stone-700">
                            {row.email}
                          </td>
                        );
                      }
                      if (col.id === "avec") {
                        return (
                          <td key={col.id} className="px-2.5 py-2 text-stone-700">
                            {row.avecForName || "-"}
                          </td>
                        );
                      }
                      if (col.id === "registered") {
                        return (
                          <td
                            key={col.id}
                            className="px-2.5 py-2 tabular-nums text-xs text-stone-600 whitespace-nowrap"
                          >
                            {formatAdminDateTime(row.createdAt)}
                          </td>
                        );
                      }
                      const prefKey = col.id.slice("pref:".length);
                      const value = row.preferences[prefKey];
                      return (
                        <td key={col.id} className="px-2.5 py-2 text-stone-700">
                          {value === true ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <Check className="h-4 w-4" aria-hidden="true" />
                              <span className="sr-only">{translateAdminPhrase("Yes")}</span>
                            </span>
                          ) : value === false ? (
                            <span className="inline-flex items-center gap-1 text-stone-400">
                              <X className="h-4 w-4" aria-hidden="true" />
                              <span className="sr-only">{translateAdminPhrase("No")}</span>
                            </span>
                          ) : value === undefined || value === "" ? (
                            "-"
                          ) : (
                            String(value)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
