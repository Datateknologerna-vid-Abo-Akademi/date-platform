import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  ClipboardCheck,
  Clock,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Plus,
  Printer,
} from "lucide-react";
import * as React from "react";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { DateTimePicker } from "@/components/admin/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  type AttendanceEventDraft,
  AttendanceEventFields,
  validateAttendanceEventDraft,
} from "@/features/attendance/AttendanceEventFields";
import { AttendanceSectionNav } from "@/features/attendance/AttendanceSectionNav";
import {
  addManualAttendanceChangeAdminFn,
  correctAttendanceChangeFn,
  deleteAttendanceEventAdminFn,
  exportAttendancePollsCsvAdminFn,
  exportAttendanceTimelineCsvAdminFn,
  getAttendanceEventAdminFn,
  getAttendanceMeetingReportAdminFn,
  rotateAttendanceCodeSecretAdminFn,
  updateAttendanceEventAdminFn,
} from "@/features/attendance/server-fns";
import { downloadCsvFile } from "@/lib/csv-download";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

const attendanceRouteApi = getRouteApi("/admin/attendance");

type AttendanceEventAdmin = NonNullable<Awaited<ReturnType<typeof getAttendanceEventAdminFn>>>;
type AttendanceMeetingReportAdmin = NonNullable<
  Awaited<ReturnType<typeof getAttendanceMeetingReportAdminFn>>
>;
type AttendanceEventData = {
  event: AttendanceEventAdmin;
  report: AttendanceMeetingReportAdmin;
  permissions: {
    canChange: boolean;
    canDelete: boolean;
    canEditChanges: boolean;
    canViewPolls: boolean;
  };
};

export const Route = createFileRoute("/admin/attendance/$eventId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("attendance.event.view")) return null;
    const [event, report] = await Promise.all([
      getAttendanceEventAdminFn({ data: { id: params.eventId } }),
      getAttendanceMeetingReportAdminFn({ data: { eventId: params.eventId } }),
    ]);
    if (!event || !report) throw notFound();
    return {
      event,
      report,
      permissions: {
        canChange: permissions.has("attendance.event.change"),
        canDelete: permissions.has("attendance.event.delete"),
        canEditChanges: permissions.has("attendance.change.change"),
        canViewPolls: permissions.has("polls.poll.view"),
      },
    };
  },
  component: AdminAttendanceEventPage,
  notFoundComponent: AttendanceEventNotFound,
});

function AttendanceEventNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Attendance event not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This event may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/attendance" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("Attendance")}
      </Link>
    </div>
  );
}

function AdminAttendanceEventPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Workspace"
          icon={<ClipboardCheck className="h-7 w-7" />}
          title="Attendance event"
          back={
            <Link
              to="/admin/attendance"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Attendance")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          You do not have permission to view attendance events.
        </AdminNotice>
      </div>
    );
  }
  return <AttendanceEventDetailView data={data} />;
}

function AttendanceEventDetailView({ data }: { data: AttendanceEventData }) {
  const { event, report, permissions } = data;
  const attendanceAccess = attendanceRouteApi.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = React.useState<"settings" | "report">("settings");
  const [draft, setDraft] = React.useState<AttendanceEventDraft>(() => ({
    title: event.title,
    description: event.description,
    startAt: toAdminDateTimeInput(event.startAt),
    endAt: event.endAt ? toAdminDateTimeInput(event.endAt) : "",
    codeValidityMinutes: String(event.codeValiditySeconds / 60),
    allowNonMembers: event.allowNonMembers,
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [rotatingSecret, setRotatingSecret] = React.useState(false);
  const [exporting, setExporting] = React.useState<null | "timeline" | "polls">(null);
  const [manualKind, setManualKind] = React.useState<"member" | "guest">("member");
  const [manualAttendee, setManualAttendee] = React.useState("");
  const [manualType, setManualType] = React.useState<"ENTER" | "LEAVE">("ENTER");
  const [manualTimestamp, setManualTimestamp] = React.useState("");
  const [manualSaving, setManualSaving] = React.useState(false);
  const [editingTimeId, setEditingTimeId] = React.useState<string | null>(null);
  const [editingTimeValue, setEditingTimeValue] = React.useState("");
  const [editingTimeBusy, setEditingTimeBusy] = React.useState(false);

  async function downloadTimelineCsv() {
    setError(null);
    setExporting("timeline");
    try {
      const csv = await exportAttendanceTimelineCsvAdminFn({ data: { eventId: event.id } });
      if (!csv) {
        setError("Could not export the attendance timeline CSV.");
        return;
      }
      downloadCsvFile(csv, `narvaro-${event.slug}.csv`);
    } catch {
      setError("Could not export the attendance timeline CSV.");
    } finally {
      setExporting(null);
    }
  }

  async function downloadPollsCsv() {
    setError(null);
    setExporting("polls");
    try {
      const csv = await exportAttendancePollsCsvAdminFn({ data: { eventId: event.id } });
      if (!csv) {
        setError("Could not export the attendance polls CSV.");
        return;
      }
      downloadCsvFile(csv, `omrostning-${event.slug}.csv`);
    } catch {
      setError("Could not export the attendance polls CSV.");
    } finally {
      setExporting(null);
    }
  }

  function patchDraft(patch: Partial<AttendanceEventDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    setNotice(null);
    setError(null);
    const validation = validateAttendanceEventDraft(draft);
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setSaving(true);
    try {
      const result = await updateAttendanceEventAdminFn({
        data: {
          id: event.id,
          title: draft.title,
          description: draft.description.trim(),
          startAt: validation.startIso,
          endAt: validation.endIso,
          allowNonMembers: draft.allowNonMembers,
          codeValidityMinutes: validation.minutes,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "end_not_after_start"
            ? "The end time must be after the start time."
            : result.code === "invalid_code_validity"
              ? "Code validity must be at least 1 second."
              : "The attendance event could not be found.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Attendance event saved." });
    } catch {
      setError("Could not save the attendance event.");
    } finally {
      setSaving(false);
    }
  }

  async function rotateSecret() {
    setNotice(null);
    setError(null);
    setRotatingSecret(true);
    try {
      const result = await rotateAttendanceCodeSecretAdminFn({ data: { id: event.id } });
      if (!result.ok) {
        setError("The attendance event could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: "Code secret rotated. Previously shared check-in codes are no longer valid.",
      });
    } catch {
      setError("Could not rotate the attendance code secret.");
    } finally {
      setRotatingSecret(false);
    }
  }

  async function addManualEntry(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    setNotice(null);
    setError(null);
    const trimmedAttendee = manualAttendee.trim();
    if (!trimmedAttendee) {
      setError(
        manualKind === "member" ? "Enter a member email or username." : "Enter a guest name.",
      );
      return;
    }
    let timestampIso: string | undefined;
    if (manualTimestamp.trim()) {
      const converted = helsinkiLocalToIso(manualTimestamp);
      if (!converted) {
        setError("Choose a valid Helsinki date and time.");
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
        setError(
          result.code === "member_not_found"
            ? "No matching member was found for that email or username."
            : result.code === "event_not_found"
              ? "The attendance event could not be found."
              : "Enter a member or guest to record.",
        );
        return;
      }
      setManualAttendee("");
      setManualTimestamp("");
      await router.invalidate();
      setNotice({ tone: "success", message: "Manual attendance entry recorded." });
    } catch {
      setError("Could not record the manual attendance entry.");
    } finally {
      setManualSaving(false);
    }
  }

  async function saveTimelineTimestamp(changeId: string) {
    setError(null);
    setNotice(null);
    const iso = helsinkiLocalToIso(editingTimeValue);
    if (!iso) {
      setError("Choose a valid Helsinki date and time.");
      return;
    }
    setEditingTimeBusy(true);
    try {
      const result = await correctAttendanceChangeFn({
        data: { changeId, timestamp: iso },
      });
      if (!result.ok) {
        setError("Attendance change not found.");
        return;
      }
      setEditingTimeId(null);
      await router.invalidate();
      setNotice({ tone: "success", message: "Attendance timestamp updated." });
    } catch {
      setError("Could not update the attendance timestamp.");
    } finally {
      setEditingTimeBusy(false);
    }
  }

  async function deleteEvent() {
    setNotice(null);
    setError(null);
    try {
      const result = await deleteAttendanceEventAdminFn({ data: { id: event.id } });
      if (!result.ok) {
        setError(
          result.code === "has_linked_polls"
            ? "This event cannot be deleted while polls are still linked to it. Unlink the polls first."
            : "The attendance event could not be found.",
        );
        return;
      }
      await navigate({ to: "/admin/attendance" });
    } catch {
      setError("Could not delete the attendance event.");
    }
  }

  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <AdminPageHeader
          eyebrow="Workspace"
          icon={<ClipboardCheck className="h-7 w-7" />}
          title={event.title}
          literalTitle
          badge={
            <AdminStatusBadge tone={event.allowNonMembers ? "info" : "neutral"}>
              {event.allowNonMembers ? "Guests allowed" : "Members only"}
            </AdminStatusBadge>
          }
          description={`/attendance/${event.slug} · starts ${formatAdminDateTime(event.startAt)}${event.endAt ? ` · ends ${formatAdminDateTime(event.endAt)}` : ""}`}
          back={
            <Link
              to="/admin/attendance"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Attendance")}
            </Link>
          }
          actions={
            <>
              <Link
                to="/attendance/$slug"
                params={{ slug: event.slug }}
                target="_blank"
                className="admin-secondary-button"
              >
                <ExternalLink className="h-4 w-4" /> Check-in page
              </Link>
              <Link
                to="/attendance/$slug/overview"
                params={{ slug: event.slug }}
                target="_blank"
                className="admin-secondary-button"
              >
                Live overview
              </Link>
            </>
          }
        />
      </div>
      <div className="print:hidden">
        <AttendanceSectionNav active="events" {...attendanceAccess} />
      </div>

      <div
        role="tablist"
        aria-label="Attendance event views"
        className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-2 print:hidden"
      >
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "settings"}
          variant={activeTab === "settings" ? "default" : "outline"}
          size="sm"
          onClick={() => setActiveTab("settings")}
        >
          <ClipboardCheck className="h-4 w-4" />
          Event settings
        </Button>
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "report"}
          variant={activeTab === "report" ? "default" : "outline"}
          size="sm"
          onClick={() => setActiveTab("report")}
        >
          <FileText className="h-4 w-4" />
          Meeting report
        </Button>
      </div>

      {notice ? (
        <div className="print:hidden">
          <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.message}
          </AdminNotice>
        </div>
      ) : null}
      {error ? (
        <div className="print:hidden">
          <AdminNotice tone="error" onDismiss={() => setError(null)}>
            {error}
          </AdminNotice>
        </div>
      ) : null}

      {activeTab === "settings" ? (
        <>
          {!permissions.canChange ? (
            <AdminNotice tone="info">
              You have view access only. Ask a staff member with attendance event change permission
              to edit this event.
            </AdminNotice>
          ) : null}

          <form onSubmit={save}>
            <AdminSection
              icon={<ClipboardCheck className="h-4 w-4" />}
              title="Event details"
              description="Meeting title, schedule, code validity, and guest check-in access."
              footer={
                <div className="ml-auto flex gap-2">
                  <Link to="/admin/attendance" className="admin-secondary-button">
                    {permissions.canChange ? "Cancel" : "Back to attendance"}
                  </Link>
                  {permissions.canChange ? (
                    <Button type="submit" disabled={saving}>
                      {saving ? "Saving..." : "Save event"}
                    </Button>
                  ) : null}
                </div>
              }
            >
              <div className="mb-5">
                <p className="admin-label">{translateAdminPhrase("Slug")}</p>
                <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">
                  /attendance/{event.slug}
                </code>
                <p className="admin-help">The slug stays fixed once the event exists.</p>
              </div>
              <fieldset disabled={!permissions.canChange} className="min-w-0">
                <AttendanceEventFields value={draft} onChange={patchDraft} idPrefix="event" />
              </fieldset>
            </AdminSection>
          </form>

          {permissions.canChange ? (
            <AdminSection
              icon={<KeyRound className="h-4 w-4" />}
              title="Check-in code secret"
              description="Rotate the TOTP secret if a meeting check-in code has leaked. Active codes become invalid immediately."
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-stone-600">
                  The live overview screen updates automatically once the secret is rotated.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={rotatingSecret}
                  onClick={() => void rotateSecret()}
                >
                  <KeyRound className="h-4 w-4" />
                  {rotatingSecret ? "Rotating..." : "Rotate code secret"}
                </Button>
              </div>
            </AdminSection>
          ) : null}

          {permissions.canEditChanges ? (
            <AdminSection
              icon={<Plus className="h-4 w-4" />}
              title="Add manual attendance entry"
              description="Record an enter or leave entry for a member or guest with an optional custom Helsinki timestamp."
            >
              <form onSubmit={addManualEntry} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="admin-label" htmlFor="manual-kind">
                    Attendee type
                    <select
                      id="manual-kind"
                      className="admin-input"
                      value={manualKind}
                      onChange={(e) => setManualKind(e.target.value as "member" | "guest")}
                    >
                      <option value="member">Member</option>
                      <option value="guest">Guest</option>
                    </select>
                  </label>
                  <label className="admin-label" htmlFor="manual-attendee">
                    {manualKind === "member" ? "Member email or username" : "Guest name"}
                    <Input
                      id="manual-attendee"
                      value={manualAttendee}
                      onChange={(e) => setManualAttendee(e.target.value)}
                      placeholder={
                        manualKind === "member" ? "member@example.org" : "Guest Full Name"
                      }
                      maxLength={manualKind === "member" ? 200 : 120}
                    />
                  </label>
                  <label className="admin-label" htmlFor="manual-type">
                    Change
                    <select
                      id="manual-type"
                      className="admin-input"
                      value={manualType}
                      onChange={(e) => setManualType(e.target.value as "ENTER" | "LEAVE")}
                    >
                      <option value="ENTER">Enter</option>
                      <option value="LEAVE">Leave</option>
                    </select>
                  </label>
                  <label className="admin-label" htmlFor="manual-timestamp">
                    Timestamp (optional)
                    <DateTimePicker
                      id="manual-timestamp"
                      value={manualTimestamp}
                      onChange={setManualTimestamp}
                    />
                    <span className="admin-help">Helsinki time. Blank uses now.</span>
                  </label>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={manualSaving}>
                    <Plus className="h-4 w-4" />
                    {manualSaving ? "Recording..." : "Add manual entry"}
                  </Button>
                </div>
              </form>
            </AdminSection>
          ) : null}

          <AdminSection
            icon={<Download className="h-4 w-4" />}
            title="Meeting reports"
            description="Open the printable HTML meeting report or export Excel-safe CSV reports."
          >
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={() => setActiveTab("report")}>
                <FileText className="h-4 w-4" />
                Open meeting report
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={exporting !== null}
                onClick={() => void downloadTimelineCsv()}
              >
                <Download className="h-4 w-4" />
                {exporting === "timeline" ? "Exporting..." : "Timeline CSV"}
              </Button>
              {permissions.canViewPolls ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={exporting !== null}
                  onClick={() => void downloadPollsCsv()}
                >
                  <Download className="h-4 w-4" />
                  {exporting === "polls" ? "Exporting..." : "Polls CSV"}
                </Button>
              ) : null}
            </div>
          </AdminSection>

          {permissions.canDelete ? (
            <AdminDangerZone
              description="Deleting an event removes its check-in history. Unlink any attendance polls before deleting."
              action={
                <AdminDeleteAction
                  label={translateAdminPhrase("Delete event")}
                  confirmLabel={translateAdminPhrase("Delete event")}
                  prompt="Permanently delete this event and all its check-in history? This cannot be undone."
                  onConfirm={deleteEvent}
                />
              }
            />
          ) : null}
        </>
      ) : (
        <div className="space-y-5">
          <div className="hidden print:block">
            <h1 className="text-2xl font-bold text-stone-900">{event.title}</h1>
            <p className="mt-1 text-sm text-stone-600">
              Meeting report · starts {formatAdminDateTime(event.startAt)}
              {event.endAt ? ` · ends ${formatAdminDateTime(event.endAt)}` : ""}
            </p>
          </div>

          <AdminSection
            icon={<FileText className="h-4 w-4" />}
            title="Meeting report"
            description="Attendance summary, chronological log, and linked poll results."
            actions={
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <Button type="button" size="sm" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Print report
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={exporting !== null}
                  onClick={() => void downloadTimelineCsv()}
                >
                  <Download className="h-4 w-4" />
                  {exporting === "timeline" ? "Exporting..." : "Timeline CSV"}
                </Button>
                {permissions.canViewPolls ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={exporting !== null}
                    onClick={() => void downloadPollsCsv()}
                  >
                    <Download className="h-4 w-4" />
                    {exporting === "polls" ? "Exporting..." : "Polls CSV"}
                  </Button>
                ) : null}
              </div>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[var(--border)] bg-stone-50/70 p-4 dark:bg-stone-900/40">
                <p className="text-xs font-medium text-stone-500">
                  {report.hasEndAt ? "Present at end" : "Present at last change"}
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-stone-900 dark:text-stone-100">
                  {report.presentAtEnd}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-stone-50/70 p-4 dark:bg-stone-900/40">
                <p className="text-xs font-medium text-stone-500">Peak present</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-stone-900 dark:text-stone-100">
                  {report.peakPresent}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-stone-50/70 p-4 dark:bg-stone-900/40">
                <p className="text-xs font-medium text-stone-500">Ever present</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-stone-900 dark:text-stone-100">
                  {report.everPresent}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-stone-50/70 p-4 dark:bg-stone-900/40">
                <p className="text-xs font-medium text-stone-500">Recorded changes</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-stone-900 dark:text-stone-100">
                  {report.changeCount}
                </p>
              </div>
            </div>
          </AdminSection>

          <AdminSection
            icon={<FileText className="h-4 w-4" />}
            title="Polls breakdown"
            description="Linked meeting polls with ballot totals, voter counts, and share percentages."
          >
            {report.hiddenPolls ? (
              <p className="text-sm text-stone-500">
                This meeting has linked polls, but poll view permission is required to inspect their
                results.
              </p>
            ) : report.polls.length === 0 ? (
              <p className="text-sm text-stone-500">No polls are linked to this meeting.</p>
            ) : (
              <div className="space-y-5">
                {report.polls.map((poll) => (
                  <div
                    key={poll.questionId}
                    className="overflow-hidden rounded-xl border border-[var(--border)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-stone-50/80 px-4 py-3 dark:bg-stone-900/40">
                      <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                        {poll.question}
                      </h3>
                      <p className="text-xs tabular-nums text-stone-500">
                        {poll.ballots} ballots · {poll.voters} voters · {poll.presentAtEnd} present
                        at end
                      </p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-[var(--border)] text-xs text-stone-500">
                            <th className="px-4 py-2 font-medium">Choice</th>
                            <th className="px-4 py-2 text-right font-medium">Votes</th>
                            <th className="px-4 py-2 text-right font-medium">Share (%)</th>
                            <th className="px-4 py-2 text-right font-medium">Ballots</th>
                            <th className="px-4 py-2 text-right font-medium">Voters</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)]">
                          {poll.choices.map((choice) => (
                            <tr key={choice.id}>
                              <td className="px-4 py-2 font-medium">{choice.label}</td>
                              <td className="px-4 py-2 text-right tabular-nums">{choice.votes}</td>
                              <td className="px-4 py-2 text-right tabular-nums">
                                {choice.percentage.toFixed(1)}%
                              </td>
                              <td className="px-4 py-2 text-right tabular-nums">{poll.ballots}</td>
                              <td className="px-4 py-2 text-right tabular-nums">{poll.voters}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </AdminSection>

          <AdminSection
            icon={<Clock className="h-4 w-4" />}
            title="Chronological timeline"
            description={
              report.timelineTruncated
                ? `Showing the first ${report.timeline.length} of ${report.timelineTotal} recorded changes. Download Timeline CSV for the full log.`
                : `${report.timelineTotal} recorded ${report.timelineTotal === 1 ? "change" : "changes"} in chronological order.`
            }
          >
            {report.timeline.length === 0 ? (
              <p className="text-sm text-stone-500">
                No attendance changes have been recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-xs text-stone-500">
                      <th className="px-3 py-2 font-medium">Time (Helsinki)</th>
                      <th className="px-3 py-2 font-medium">Attendee</th>
                      <th className="px-3 py-2 font-medium">Change</th>
                      <th className="px-3 py-2 font-medium">Type</th>
                      {permissions.canEditChanges ? (
                        <th className="px-3 py-2 text-right font-medium print:hidden">Actions</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {report.timeline.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2 text-xs tabular-nums">
                          {editingTimeId === row.id ? (
                            <div className="flex flex-wrap items-center gap-1.5 print:hidden">
                              <DateTimePicker
                                aria-label="Edit Helsinki timestamp"
                                value={editingTimeValue}
                                onChange={setEditingTimeValue}
                                className="h-8 w-auto text-xs"
                              />
                              <Button
                                type="button"
                                size="sm"
                                disabled={editingTimeBusy}
                                onClick={() => void saveTimelineTimestamp(row.id)}
                              >
                                Save
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={editingTimeBusy}
                                onClick={() => setEditingTimeId(null)}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            formatAdminDateTime(row.timestamp)
                          )}
                        </td>
                        <td className="px-3 py-2 font-medium">{row.attendee}</td>
                        <td className="px-3 py-2">
                          <AdminStatusBadge tone={row.action === "ENTER" ? "success" : "warning"}>
                            {row.action === "ENTER" ? "Entered" : "Left"}
                          </AdminStatusBadge>
                        </td>
                        <td className="px-3 py-2 text-xs text-stone-600">
                          {row.kind === "member" ? "Member" : "Non-member"}
                        </td>
                        {permissions.canEditChanges ? (
                          <td className="px-3 py-2 text-right print:hidden">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingTimeId(row.id);
                                setEditingTimeValue(toAdminDateTimeInput(row.timestamp));
                              }}
                            >
                              <Clock className="h-3.5 w-3.5" />
                              Edit time
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminSection>
        </div>
      )}
    </div>
  );
}
