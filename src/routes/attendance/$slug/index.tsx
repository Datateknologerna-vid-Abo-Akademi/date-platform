import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CalendarCheck, LogIn, Users } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MeetingScanner } from "@/features/attendance/MeetingScanner";
import { getAttendanceEventFn, recordAttendanceChangeFn } from "@/features/attendance/server-fns";
import { attendanceCode, safeAttendanceReturn } from "@/features/attendance/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/attendance/$slug/")({
  validateSearch: (search): { code?: string; next?: string } => ({
    code: attendanceCode(search.code),
    next: safeAttendanceReturn(search.next),
  }),
  loader: async ({ params }) => {
    const result = await getAttendanceEventFn({ data: params.slug });
    if (!result) {
      throw notFound();
    }
    return result;
  },
  remountDeps: ({ params }) => params.slug,
  head: ({ loaderData, matches }) => {
    if (!loaderData?.event) {
      return buildLocalizedRouteHead(
        { sv: "Mötesnärvaro", en: "Meeting attendance", fi: "Kokousläsnäolo" },
        matches,
      );
    }
    return {
      meta: buildOgMetaTags({
        title: loaderData.event.title,
        description: loaderData.event.description || undefined,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: AttendanceEventPage,
});

function AttendanceEventPage() {
  const result = Route.useLoaderData();
  const router = useRouter();
  const search = Route.useSearch();
  const [code, setCode] = React.useState(search.code ?? "");
  const [guestPresent, setGuestPresent] = React.useState<boolean | null>(null);
  const present = result.authenticated ? result.isPresent : guestPresent;
  const guestKey = `attendance-guest:${result.event.id}`;
  const [name, setName] = React.useState("");
  const [type, setType] = React.useState<"ENTER" | "LEAVE">(result.isPresent ? "LEAVE" : "ENTER");
  const [message, setMessage] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setCode(search.code ?? "");
  }, [search.code]);
  React.useEffect(() => {
    if (result.authenticated) return;
    try {
      setName(window.sessionStorage.getItem(guestKey) ?? "");
    } catch {
      setName("");
    }
    setGuestPresent(null);
  }, [guestKey, result.authenticated]);
  React.useEffect(() => {
    setType(present ? "LEAVE" : "ENTER");
  }, [present]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setBusy(true);
    try {
      const response = await recordAttendanceChangeFn({
        data: {
          eventSlug: result.event.slug,
          code,
          type,
          nonMemberName: result.authenticated ? undefined : name,
        },
      });
      if (!response.ok) {
        if (response.status === 409) {
          const alreadyPresent = response.code === "already_present";
          setType(alreadyPresent ? "LEAVE" : "ENTER");
          if (result.authenticated) await router.invalidate();
          else setGuestPresent(alreadyPresent);
        }
        setMessage({
          kind: "error",
          text:
            response.code === "invalid_code"
              ? m.meeting_wrong()
              : response.code === "rate_limited"
                ? m.booking_wait({ seconds: response.remainingSeconds ?? 60 })
                : response.code === "already_present"
                  ? m.meeting_already()
                  : response.code === "not_present"
                    ? m.meeting_out()
                    : response.code === "members_only"
                      ? m.meeting_login()
                      : m.meeting_failed(),
        });
        return;
      }
      if (!result.authenticated) {
        try {
          window.sessionStorage.setItem(guestKey, name.trim());
        } catch {}
        setGuestPresent(type === "ENTER");
      }
      setType(type === "ENTER" ? "LEAVE" : "ENTER");
      if (search.next) {
        window.location.assign(search.next);
        return;
      }
      if (search.code)
        await router.navigate({
          to: "/attendance/$slug",
          params: { slug: result.event.slug },
          search: {},
          replace: true,
        });
      setMessage({ kind: "ok", text: m.meeting_recorded() });
      setCode("");
      await router.invalidate();
    } catch {
      setMessage({ kind: "error", text: m.meeting_failed() });
    } finally {
      setBusy(false);
    }
  }

  const query = new URLSearchParams();
  if (search.code) query.set("code", search.code);
  if (search.next) query.set("next", search.next);
  if (!result.event.allowNonMembers && !result.authenticated) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <CalendarCheck className="h-5 w-5" />
            {result.event.title}
          </CardTitle>
          <CardDescription>{m.meeting_login()}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/login"
            search={{
              redirect: `/attendance/${encodeURIComponent(result.event.slug)}${query.size ? `?${query}` : ""}`,
            }}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
          >
            <LogIn className="h-4 w-4" />
            {m.nav_login()}
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link
        to="/attendance"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {m.meeting_list()}
      </Link>

      <div className="space-y-1.5 border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <CalendarCheck className="h-6 w-6 shrink-0" />
          {result.event.title}
        </h1>
        <p className="text-sm tabular-nums text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
          {new Date(result.event.startAt).toLocaleString(getActiveLocale(), {
            timeZone: "Europe/Helsinki",
          })}
          {result.event.endAt && (
            <>
              {" "}
              -{" "}
              {new Date(result.event.endAt).toLocaleString(getActiveLocale(), {
                timeZone: "Europe/Helsinki",
              })}
            </>
          )}
        </p>
        {result.event.description ? <p className="text-sm">{result.event.description}</p> : null}
        {present !== null ? (
          <p className="pt-1 text-sm font-semibold">{present ? m.meeting_in() : m.meeting_out()}</p>
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{m.meeting_form()}</CardTitle>
          <CardDescription>{m.meeting_help()}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            {!result.authenticated ? (
              <div className="space-y-1.5">
                <label htmlFor="attendance-name" className="text-sm font-medium">
                  {m.booking_name()}
                </label>
                <Input
                  id="attendance-name"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setGuestPresent(null);
                  }}
                />
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="attendance-code" className="text-sm font-medium">
                  {m.meeting_code()}
                </label>
                <Input
                  id="attendance-code"
                  inputMode="numeric"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="attendance-type" className="text-sm font-medium">
                  {m.meeting_action()}
                </label>
                <select
                  id="attendance-type"
                  value={type}
                  onChange={(event) => setType(event.target.value as "ENTER" | "LEAVE")}
                  className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
                >
                  <option value="ENTER">{m.meeting_enter()}</option>
                  <option value="LEAVE">{m.meeting_leave()}</option>
                </select>
              </div>
            </div>

            {message ? (
              <p
                role="status"
                className={`text-sm font-medium ${
                  message.kind === "ok" ? "text-[var(--success)]" : "text-[var(--destructive)]"
                }`}
              >
                {message.text}
              </p>
            ) : null}

            <div className="flex flex-wrap items-start gap-3">
              <Button type="submit" disabled={busy}>
                {busy ? "..." : m.meeting_record()}
              </Button>
              <MeetingScanner slug={result.event.slug} onCode={setCode} />
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4" />
            {m.meeting_count({ count: result.presentCount ?? 0 })}
          </CardTitle>
          {result.canSeeOverview ? (
            <Link
              to="/attendance/$slug/overview"
              params={{ slug: result.event.slug }}
              className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              {m.meeting_overview()}
            </Link>
          ) : null}
        </CardHeader>
        {result.present !== null ? (
          <CardContent>
            {result.present.length === 0 ? (
              <p className="text-sm text-[var(--muted-foreground)]">{m.meeting_empty()}</p>
            ) : (
              <ul className="grid gap-1 text-sm sm:grid-cols-2">
                {result.present.map((entry) => (
                  <li key={entry.key}>{entry.name}</li>
                ))}
              </ul>
            )}
          </CardContent>
        ) : null}
      </Card>
      {result.changes ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{m.meeting_changes()}</CardTitle>
          </CardHeader>
          <CardContent>
            {result.changes.length === 0 ? (
              <p className="text-sm text-[var(--muted-foreground)]">{m.meeting_empty()}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-xs font-semibold text-[var(--muted-foreground)]">
                      <th className="py-2 pr-3">{m.meeting_name()}</th>
                      <th className="py-2 pr-3">{m.meeting_action()}</th>
                      <th className="py-2">{m.meeting_time()}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {result.changes.map((change) => (
                      <tr key={change.id}>
                        <td className="py-2.5 pr-3 font-medium">
                          {change.userName ?? change.nonMemberName}
                        </td>
                        <td className="py-2.5 pr-3">
                          {change.changeType === 0 ? m.meeting_enter() : m.meeting_leave()}
                        </td>
                        <td className="py-2.5 tabular-nums text-[var(--muted-foreground)]">
                          {new Date(change.timestamp).toLocaleString(getActiveLocale(), {
                            timeZone: "Europe/Helsinki",
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
