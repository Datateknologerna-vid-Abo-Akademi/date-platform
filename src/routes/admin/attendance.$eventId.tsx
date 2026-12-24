import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { ClipboardCheck, ExternalLink, FileText } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { AttendanceSectionNav } from "@/components/admin/admin-section-navs";
import { AdminNotice, AdminPageHeader, AdminStatusBadge } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { AttendanceEventSettingsSection } from "@/features/attendance/admin/AttendanceEventSettingsSection";
import { AttendanceManualEntryPanel } from "@/features/attendance/admin/AttendanceManualEntryPanel";
import { AttendanceMeetingReportPanel } from "@/features/attendance/admin/AttendanceMeetingReportPanel";
import type { AttendanceEventData } from "@/features/attendance/admin/attendance-admin-types";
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
  notFoundComponent: createAdminNotFound({
    title: "Attendance event not found",
    description: "This event may have been deleted or the link is out of date.",
    backTo: "/admin/attendance",
    backLabel: "Attendance",
  }),
});

function AdminAttendanceEventPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <AdminAccessDenied
        eyebrow="Workspace"
        icon={<ClipboardCheck className="h-7 w-7" />}
        title="Attendance event"
        back={<AdminBackLink to="/admin/attendance" label="Attendance" />}
        message="You do not have permission to view attendance events."
      />
    );
  }
  return <AttendanceEventDetailView data={data} />;
}

function AttendanceEventDetailView({ data }: { data: AttendanceEventData }) {
  const { event, report, permissions } = data;
  const attendanceAccess = attendanceRouteApi.useLoaderData();
  const [activeTab, setActiveTab] = React.useState<"settings" | "report">("settings");
  const { notice, setNotice, error, setError, run } = useAdminFormAction();
  const [exporting, setExporting] = React.useState<null | "timeline" | "polls">(null);

  async function downloadTimelineCsv() {
    setExporting("timeline");
    await run(
      async () => {
        const csv = await exportAttendanceTimelineCsvAdminFn({ data: { eventId: event.id } });
        if (!csv) {
          setError("Could not export the attendance timeline CSV.");
          return;
        }
        downloadCsvFile(csv, `narvaro-${event.slug}.csv`);
      },
      {
        trackBusy: false,
        errorMessage: "Could not export the attendance timeline CSV.",
        onAfter: () => setExporting(null),
      },
    );
  }

  async function downloadPollsCsv() {
    setExporting("polls");
    await run(
      async () => {
        const csv = await exportAttendancePollsCsvAdminFn({ data: { eventId: event.id } });
        if (!csv) {
          setError("Could not export the attendance polls CSV.");
          return;
        }
        downloadCsvFile(csv, `omrostning-${event.slug}.csv`);
      },
      {
        trackBusy: false,
        errorMessage: "Could not export the attendance polls CSV.",
        onAfter: () => setExporting(null),
      },
    );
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
          back={<AdminBackLink to="/admin/attendance" label="Attendance" />}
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
