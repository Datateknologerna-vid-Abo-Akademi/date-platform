import { useRouter } from "@tanstack/react-router";
import { Clock, Download, FileText, Printer } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import { AdminSection, AdminStatusBadge } from "@/components/admin/admin-ui";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { correctAttendanceChangeFn } from "@/features/attendance/server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import type {
  AttendanceAdminNotice,
  AttendanceEventAdmin,
  AttendanceEventPermissions,
  AttendanceMeetingReportAdmin,
} from "./attendance-admin-types";

export function AttendanceMeetingReportPanel({
  event,
  report,
  permissions,
  exporting,
  onDownloadTimelineCsv,
  onDownloadPollsCsv,
  onNotice,
  onError,
}: {
  event: AttendanceEventAdmin;
  report: AttendanceMeetingReportAdmin;
  permissions: AttendanceEventPermissions;
  exporting: null | "timeline" | "polls";
  onDownloadTimelineCsv: () => Promise<void>;
  onDownloadPollsCsv: () => Promise<void>;
  onNotice: (notice: AttendanceAdminNotice | null) => void;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const [editingTimeId, setEditingTimeId] = React.useState<string | null>(null);
  const [editingTimeValue, setEditingTimeValue] = React.useState("");
  const [editingTimeBusy, setEditingTimeBusy] = React.useState(false);

  async function saveTimelineTimestamp(changeId: string) {
    onError(null);
    onNotice(null);
    const iso = helsinkiLocalToIso(editingTimeValue);
    if (!iso) {
      onError("Choose a valid Helsinki date and time.");
      return;
    }
    setEditingTimeBusy(true);
    try {
      const result = await correctAttendanceChangeFn({
        data: { changeId, timestamp: iso },
      });
      if (!result.ok) {
        onError("Attendance change not found.");
        return;
      }
      setEditingTimeId(null);
      await router.invalidate();
      onNotice({ tone: "success", message: "Attendance timestamp updated." });
    } catch {
      onError("Could not update the attendance timestamp.");
    } finally {
      setEditingTimeBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="hidden print:block">
        <h1 className="text-2xl font-bold text-stone-900">{event.title}</h1>
        <p className="mt-1 text-sm text-stone-600">
          Meeting report · starts {formatAdminDateTime(event.startAt)}
          {event.endAt ? ` · ends ${formatAdminDateTime(event.endAt)}` : ""}
        </p>
      </div>

      <AdminSection
        tourId="attendance-meeting-report"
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
              onClick={() => void onDownloadTimelineCsv()}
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
                onClick={() => void onDownloadPollsCsv()}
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
                    {poll.ballots} ballots · {poll.voters} voters · {poll.presentAtEnd} present at
                    end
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
          <p className="text-sm text-stone-500">No attendance changes have been recorded yet.</p>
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
                            variant="admin"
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
  );
}
