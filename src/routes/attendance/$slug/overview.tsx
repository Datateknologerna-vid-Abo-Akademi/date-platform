import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  Plus,
  Radio,
  Trash2,
  UserCheck,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  addManualAttendanceChangeAdminFn,
  correctAttendanceChangeFn,
  deleteAttendanceChangeFn,
  getAttendanceCsvFn,
  getAttendanceCurrentCodeFn,
  getAttendanceOverviewFn,
} from "@/features/attendance/server-fns";
import { downloadCsvFile } from "@/lib/csv-download";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/attendance/$slug/overview")({
  loader: async ({ params }) => {
    const result = await getAttendanceOverviewFn({ data: params.slug }).catch(() => null);
    if (!result) {
      throw notFound();
    }
    return result;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.event) {
      return buildLocalizedRouteHead(
        { sv: "Närvaroöversikt", en: "Attendance overview", fi: "Läsnäolokooste" },
        matches,
      );
    }
    const locale = getActiveLocale();
    const suffix =
      locale === "en"
        ? "Attendance overview"
        : locale === "fi"
          ? "Läsnäolokooste"
          : "Närvaroöversikt";
    return {
      meta: buildOgMetaTags({
        title: `${loaderData.event.title} - ${suffix}`,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: AttendanceOverviewPage,
});

const WS_RECONNECT_BACKOFF_MS = 5_000;
const WS_TERMINAL_CLOSE_CODES = new Set([4003, 4004]);
const CODE_STALE_GRACE_MS = 3_000;

function AttendanceOverviewPage() {
  const {
    event,
    currentCode: initialCode,
    secondsRemaining: initialSeconds,
    present,
    changes,
    canEdit,
    canDelete,
  } = Route.useLoaderData();
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [currentCode, setCurrentCode] = React.useState(initialCode);
  const [secondsRemaining, setSecondsRemaining] = React.useState(initialSeconds);
  const [codeExpiresAt, setCodeExpiresAt] = React.useState(
    () => Date.now() + Math.max(1, initialSeconds) * 1_000,
  );
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [pollFailed, setPollFailed] = React.useState(false);

  React.useEffect(() => {
    setCurrentCode(initialCode);
    setSecondsRemaining(initialSeconds);
    const now = Date.now();
    setNowMs(now);
    setCodeExpiresAt(now + Math.max(1, initialSeconds) * 1_000);
    setPollFailed(false);
  }, [initialCode, initialSeconds]);

  const [origin, setOrigin] = React.useState("");
  const [connected, setConnected] = React.useState(false);
  const [wsFailed, setWsFailed] = React.useState(false);
  const [wsPermanentCloseCode, setWsPermanentCloseCode] = React.useState<number | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = React.useState<string | null>(null);
  const [editingTimeId, setEditingTimeId] = React.useState<string | null>(null);
  const [editingTimeValue, setEditingTimeValue] = React.useState("");
  const [manualKind, setManualKind] = React.useState<"member" | "guest">("member");
  const [manualAttendee, setManualAttendee] = React.useState("");
  const [manualType, setManualType] = React.useState<"ENTER" | "LEAVE">("ENTER");
  const [manualTimestamp, setManualTimestamp] = React.useState("");
  const [manualSaving, setManualSaving] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const codeExpiresAtRef = React.useRef(codeExpiresAt);
  codeExpiresAtRef.current = codeExpiresAt;

  React.useEffect(() => {
    setOrigin(window.location.origin);
    let stopped = false;
    let timer = 0;
    let refreshing = false;

    const refreshCode = async () => {
      if (stopped || refreshing) return;
      refreshing = true;
      const fresh = await getAttendanceCurrentCodeFn({ data: event.slug }).catch(() => null);
      refreshing = false;
      if (stopped) return;
      if (fresh) {
        const nextSeconds = Math.max(1, fresh.secondsRemaining);
        const refreshedAt = Date.now();
        codeExpiresAtRef.current = refreshedAt + nextSeconds * 1_000;
        setCurrentCode(fresh.code);
        setSecondsRemaining(nextSeconds);
        setCodeExpiresAt(codeExpiresAtRef.current);
        setNowMs(refreshedAt);
        setPollFailed(false);
      } else {
        setPollFailed(true);
        setSecondsRemaining(0);
      }
    };

    const tick = () => {
      timer = window.setTimeout(async () => {
        if (stopped) return;
        const now = Date.now();
        setNowMs(now);
        const remaining = Math.ceil((codeExpiresAtRef.current - now) / 1_000);
        if (remaining > 0) {
          setSecondsRemaining(remaining);
          tick();
          return;
        }
        setSecondsRemaining(0);
        await refreshCode();
        if (!stopped) {
          tick();
        }
      }, 1_000);
    };

    tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [event.slug]);

  React.useEffect(() => {
    let unmounted = false;
    let socket: WebSocket | null = null;
    let invalidateTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let hasConnectedOnce = false;

    const clearTimers = () => {
      if (invalidateTimer !== null) {
        window.clearTimeout(invalidateTimer);
        invalidateTimer = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(
        `${protocol}//${window.location.host}/ws/attendance/${encodeURIComponent(event.slug)}`,
      );
      socket = ws;

      ws.onopen = () => {
        if (unmounted) return;
        const reconnected = hasConnectedOnce;
        hasConnectedOnce = true;
        setConnected(true);
        setWsFailed(false);
        setWsPermanentCloseCode(null);
        if (reconnected) {
          void router.invalidate();
        }
      };

      ws.onerror = () => {
        if (unmounted) return;
        setWsFailed(true);
      };

      ws.onclose = (closeEvent) => {
        if (unmounted) return;
        setConnected(false);
        setWsFailed(true);
        if (WS_TERMINAL_CLOSE_CODES.has(closeEvent.code)) {
          setWsPermanentCloseCode(closeEvent.code);
          return;
        }
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
        }
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, WS_RECONNECT_BACKOFF_MS);
      };

      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(String(msg.data)) as {
            type?: string;
            code?: string;
            until_next?: number;
          };
          if (parsed.type === "code" && parsed.code) {
            const nextSeconds = Math.max(1, parsed.until_next ?? event.codeValiditySeconds);
            const refreshedAt = Date.now();
            codeExpiresAtRef.current = refreshedAt + nextSeconds * 1_000;
            setCurrentCode(parsed.code);
            setSecondsRemaining(nextSeconds);
            setCodeExpiresAt(codeExpiresAtRef.current);
            setNowMs(refreshedAt);
            setPollFailed(false);
            return;
          }
          // Ignore the initial snapshot on connect (loader already hydrated the page).
          if (parsed.type === "attendance_snapshot") {
            return;
          }
        } catch {
          // Ignore non-JSON frames like pong.
          return;
        }
        if (invalidateTimer !== null) {
          window.clearTimeout(invalidateTimer);
        }
        invalidateTimer = window.setTimeout(() => {
          invalidateTimer = null;
          void router.invalidate();
        }, 250);
      };
    };

    connect();

    return () => {
      unmounted = true;
      clearTimers();
      if (socket) {
        socket.onopen = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.onmessage = null;
        socket.close();
      }
    };
  }, [event.slug, event.codeValiditySeconds, router]);

  const isCodePastGrace = nowMs > codeExpiresAt + CODE_STALE_GRACE_MS;
  const isStaleConnection =
    isCodePastGrace || pollFailed || wsFailed || wsPermanentCloseCode !== null;

  async function toggle(changeId: string, changeType: number) {
    setBusy(changeId);
    setActionError(null);
    try {
      await correctAttendanceChangeFn({
        data: { changeId, changeType: changeType === 0 ? 1 : 0 },
      });
      await router.invalidate();
    } catch {
      setActionError(m.meeting_failed());
    } finally {
      setBusy(null);
    }
  }

  function startEditTime(changeId: string, timestamp: Date | string) {
    setEditingTimeId(changeId);
    setEditingTimeValue(toAdminDateTimeInput(timestamp));
    setActionError(null);
  }

  async function saveEditTime(changeId: string) {
    const iso = helsinkiLocalToIso(editingTimeValue);
    if (!iso) {
      setActionError("Choose a valid Helsinki date and time.");
      return;
    }
    setBusy(changeId);
    setActionError(null);
    try {
      await correctAttendanceChangeFn({
        data: { changeId, timestamp: iso },
      });
      setEditingTimeId(null);
      await router.invalidate();
    } catch {
      setActionError(m.meeting_failed());
    } finally {
      setBusy(null);
    }
  }

  async function addManualEntry(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    setActionError(null);
    const trimmedAttendee = manualAttendee.trim();
    if (!trimmedAttendee) {
      setActionError(
        manualKind === "member" ? "Enter a member email or username." : "Enter a guest name.",
      );
      return;
    }
    let timestampIso: string | undefined;
    if (manualTimestamp.trim()) {
      const converted = helsinkiLocalToIso(manualTimestamp);
      if (!converted) {
        setActionError("Choose a valid Helsinki date and time.");
        return;
      }
      timestampIso = converted;
    }
    setManualSaving(true);
    try {
      const result = await addManualAttendanceChangeAdminFn({
        data: {
          eventId: event.id,
          type: manualType,
          ...(manualKind === "member"
            ? { memberIdentifier: trimmedAttendee }
            : { nonMemberName: trimmedAttendee }),
          ...(timestampIso ? { timestamp: timestampIso } : {}),
        },
      });
      if (!result.ok) {
        setActionError(
          result.code === "member_not_found"
            ? "No matching member was found for that email or username."
            : result.code === "event_not_found"
              ? "Attendance event not found."
              : "Enter a member or guest to record.",
        );
        return;
      }
      setManualAttendee("");
      setManualTimestamp("");
      await router.invalidate();
    } catch {
      setActionError(m.meeting_failed());
    } finally {
      setManualSaving(false);
    }
  }

  async function remove(changeId: string) {
    setBusy(changeId);
    setActionError(null);
    try {
      await deleteAttendanceChangeFn({ data: { changeId } });
      setConfirmingDeleteId(null);
      await router.invalidate();
    } catch {
      setActionError(m.meeting_failed());
    } finally {
      setBusy(null);
    }
  }

  async function downloadCsv() {
    setActionError(null);
    try {
      const csv = await getAttendanceCsvFn({ data: event.slug });
      if (!csv) return;
      downloadCsvFile(csv, `${event.slug}-attendance.csv`);
    } catch {
      setActionError(m.meeting_failed());
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link
        to="/attendance/$slug"
        params={{ slug: event.slug }}
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {m.meeting_page()}
      </Link>
      {actionError ? (
        <p
          role="alert"
          className="rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-sm font-medium text-[var(--destructive)]"
        >
          {actionError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <UserCheck className="h-6 w-6 shrink-0" />
          <span>
            {event.title} · {m.meeting_overview()}
          </span>
        </h1>
        <div className="flex items-center gap-2">
          <Badge variant="accent" className="gap-1">
            <Radio className="h-3 w-3" />
            {connected ? m.meeting_live() : m.meeting_disconnected()}
          </Badge>
          <Button type="button" size="sm" variant="outline" onClick={downloadCsv}>
            <Download className="mr-1 h-3.5 w-3.5" />
            CSV
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-base">{m.meeting_current()}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4 pb-6 text-center">
          {isStaleConnection ? (
            <div
              role="alert"
              className="flex w-full max-w-lg items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-left text-sm text-amber-950 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  {wsPermanentCloseCode === 4003
                    ? "Live connection stopped: session no longer has permission to view this meeting."
                    : wsPermanentCloseCode === 4004
                      ? "Live connection stopped: this attendance event was removed."
                      : "Connection stale: the displayed check-in code may be out of date."}
                </p>
                {wsPermanentCloseCode === null ? (
                  <p className="text-xs opacity-90">
                    Retrying live connection every 5 seconds and refreshing the code automatically.
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
          <div
            className={
              isStaleConnection
                ? "flex flex-col items-center gap-4 opacity-35 transition-opacity"
                : "flex flex-col items-center gap-4 transition-opacity"
            }
          >
            <div className="space-y-1.5">
              <p
                aria-live="polite"
                aria-atomic="true"
                className="font-mono text-5xl font-bold tracking-[0.22em] tabular-nums text-[var(--foreground)] sm:text-6xl"
              >
                {currentCode || "..."}
              </p>
              <p className="text-xs font-medium tabular-nums text-[var(--muted-foreground)]">
                {m.meeting_refresh({ seconds: secondsRemaining })}
              </p>
            </div>
            {origin && currentCode ? (
              <div className="flex flex-col items-center gap-2">
                <div className="rounded-lg bg-white p-3 shadow-xs">
                  <QRCodeSVG
                    value={`${origin}/attendance/${encodeURIComponent(event.slug)}?code=${currentCode}`}
                    size={224}
                    marginSize={2}
                    title={m.meeting_scan()}
                  />
                </div>
                <p className="text-xs text-[var(--muted-foreground)]">{m.meeting_scan()}</p>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{m.meeting_count({ count: present.length })}</CardTitle>
        </CardHeader>
        <CardContent>
          {present.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">{m.meeting_empty()}</p>
          ) : (
            <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
              {present.map((entry) => (
                <li key={entry.key}>{entry.name}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{m.meeting_changes()}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {canEdit ? (
            <form
              onSubmit={addManualEntry}
              className="rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 p-3"
            >
              <p className="mb-2 text-xs font-semibold text-[var(--foreground)]">
                Add manual entry
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <select
                  aria-label="Attendee type"
                  className="h-9 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 text-sm"
                  value={manualKind}
                  onChange={(e) => setManualKind(e.target.value as "member" | "guest")}
                >
                  <option value="member">Member</option>
                  <option value="guest">Guest</option>
                </select>
                <Input
                  aria-label={manualKind === "member" ? "Member email or username" : "Guest name"}
                  placeholder={manualKind === "member" ? "Email or username" : "Guest name"}
                  value={manualAttendee}
                  onChange={(e) => setManualAttendee(e.target.value)}
                  maxLength={manualKind === "member" ? 200 : 120}
                />
                <select
                  aria-label="Change action"
                  className="h-9 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 text-sm"
                  value={manualType}
                  onChange={(e) => setManualType(e.target.value as "ENTER" | "LEAVE")}
                >
                  <option value="ENTER">{m.meeting_enter()}</option>
                  <option value="LEAVE">{m.meeting_leave()}</option>
                </select>
                <Input
                  aria-label="Optional Helsinki timestamp"
                  type="datetime-local"
                  value={manualTimestamp}
                  onChange={(e) => setManualTimestamp(e.target.value)}
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--muted-foreground)]">
                  Leave timestamp blank to record now (Helsinki time).
                </span>
                <Button type="submit" size="sm" disabled={manualSaving}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {manualSaving ? "Recording..." : "Add entry"}
                </Button>
              </div>
            </form>
          ) : null}

          {changes.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">{m.meeting_empty()}</p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {changes.map((change) => (
                <li
                  key={change.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <span className="font-medium">
                      {change.userId
                        ? (change.userName ?? change.userId)
                        : (change.nonMemberName ?? m.meeting_guest())}
                    </span>
                    <Badge variant={change.changeType === 0 ? "default" : "secondary"}>
                      {change.changeType === 0 ? m.meeting_entered() : m.meeting_left()}
                    </Badge>
                    {editingTimeId === change.id ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Input
                          aria-label="Edit Helsinki timestamp"
                          type="datetime-local"
                          className="h-8 w-auto text-xs"
                          value={editingTimeValue}
                          onChange={(e) => setEditingTimeValue(e.target.value)}
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy === change.id}
                          onClick={() => void saveEditTime(change.id)}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy === change.id}
                          onClick={() => setEditingTimeId(null)}
                        >
                          {m.common_cancel()}
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs tabular-nums text-[var(--muted-foreground)]">
                        {new Date(change.timestamp).toLocaleString(getActiveLocale(), {
                          timeZone: "Europe/Helsinki",
                        })}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-1">
                    {canEdit && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy === change.id}
                          onClick={() => startEditTime(change.id, change.timestamp)}
                        >
                          <Clock className="mr-1 h-3.5 w-3.5" />
                          Time
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy === change.id}
                          onClick={() => toggle(change.id, change.changeType)}
                        >
                          {change.changeType === 0 ? m.meeting_leave() : m.meeting_enter()}
                        </Button>
                      </>
                    )}
                    {canDelete &&
                      (confirmingDeleteId === change.id ? (
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={busy === change.id}
                            onClick={() => remove(change.id)}
                          >
                            {m.security_confirm()}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy === change.id}
                            onClick={() => setConfirmingDeleteId(null)}
                          >
                            {m.common_cancel()}
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={m.meeting_delete()}
                          disabled={busy === change.id}
                          onClick={() => setConfirmingDeleteId(change.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
