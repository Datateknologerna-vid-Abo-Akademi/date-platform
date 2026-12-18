import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { CalendarCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { listAttendanceEventsFn } from "@/features/attendance/server-fns";
import { getAttendanceEventStatus } from "@/features/attendance/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/attendance/")({
  loader: async () => {
    const events = await listAttendanceEventsFn();
    if (!events) throw notFound();
    return { events, nowMs: Date.now() };
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Mötesnärvaro", en: "Meeting attendance", fi: "Kokousläsnäolo" },
      matches,
    ),
  component: AttendanceIndexPage,
});

function AttendanceIndexPage() {
  const { events, nowMs } = Route.useLoaderData();
  const now = new Date(nowMs);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <CalendarCheck className="h-6 w-6" />
          {m.meeting_title()}
        </h1>
      </div>

      {events.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-[var(--muted-foreground)]">
            {m.meeting_none()}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {events.map((event) => {
            const status = getAttendanceEventStatus(event, now);
            return (
              <Link
                key={event.id}
                to="/attendance/$slug"
                params={{ slug: event.slug }}
                className="block"
              >
                <Card className="transition-colors hover:border-[var(--assoc-link)]">
                  <CardHeader>
                    <CardTitle className="text-base">{event.title}</CardTitle>
                    <CardDescription>
                      {new Date(event.startAt).toLocaleString(getActiveLocale(), {
                        timeZone: "Europe/Helsinki",
                      })}
                      {status === "ongoing"
                        ? ` · ${m.meeting_ongoing()}`
                        : status === "ended"
                          ? ` · ${m.meeting_ended()}`
                          : ""}
                    </CardDescription>
                  </CardHeader>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
