import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { ArrowLeft, ClipboardCheck, ExternalLink, FileText } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { AdminNotice, AdminPageHeader, AdminStatusBadge } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { AttendanceSectionNav } from "@/features/attendance/AttendanceSectionNav";
import { AttendanceEventSettingsSection } from "@/features/attendance/admin/AttendanceEventSettingsSection";
import { AttendanceManualEntryPanel } from "@/features/attendance/admin/AttendanceManualEntryPanel";
import { AttendanceMeetingReportPanel } from "@/features/attendance/admin/AttendanceMeetingReportPanel";
import type {
  AttendanceAdminNotice,
  AttendanceEventData,
} from "@/features/attendance/admin/attendance-admin-types";
import {
  exportAttendancePollsCsvAdminFn,
  exportAttendanceTimelineCsvAdminFn,
  getAttendanceEventAdminFn,
  getAttendanceMeetingReportAdminFn,
} from "@/features/attendance/server-fns";
import { downloadCsvFile } from "@/lib/csv-download";

const attendanceRouteApi = getRouteApi("/admin/attendance");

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
  const [activeTab, setActiveTab] = React.useState<"settings" | "report">("settings");
  const [notice, setNotice] = React.useState<AttendanceAdminNotice | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState<null | "timeline" | "polls">(null);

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
        <AttendanceEventSettingsSection
          event={event}
          permissions={permissions}
          exporting={exporting}
          onOpenReport={() => setActiveTab("report")}
          onDownloadTimelineCsv={downloadTimelineCsv}
          onDownloadPollsCsv={downloadPollsCsv}
          onNotice={setNotice}
          onError={setError}
          manualEntryPanel={
            permissions.canEditChanges ? (
              <AttendanceManualEntryPanel
                eventId={event.id}
                onNotice={setNotice}
                onError={setError}
              />
            ) : null
          }
        />
      ) : (
        <AttendanceMeetingReportPanel
          event={event}
          report={report}
          permissions={permissions}
          exporting={exporting}
          onDownloadTimelineCsv={downloadTimelineCsv}
          onDownloadPollsCsv={downloadPollsCsv}
          onNotice={setNotice}
          onError={setError}
        />
      )}
    </div>
  );
}
