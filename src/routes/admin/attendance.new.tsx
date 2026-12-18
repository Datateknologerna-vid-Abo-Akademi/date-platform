import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ClipboardCheck } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type AttendanceEventDraft,
  AttendanceEventFields,
  emptyAttendanceEventDraft,
  validateAttendanceEventDraft,
} from "@/features/attendance/AttendanceEventFields";
import { AttendanceSectionNav } from "@/features/attendance/AttendanceSectionNav";
import { createAttendanceEventAdminFn } from "@/features/attendance/server-fns";

const attendanceRouteApi = getRouteApi("/admin/attendance");

export const Route = createFileRoute("/admin/attendance/new")({
  loader: ({ context }) => ({
    canAdd: context.adminAccess.permissions.includes("attendance.event.add"),
    nowMs: Date.now(),
  }),
  component: AdminAttendanceNewPage,
});

function AdminAttendanceNewPage() {
  const { canAdd, nowMs } = Route.useLoaderData();
  const attendanceAccess = attendanceRouteApi.useLoaderData();
  const navigate = useNavigate();
  const [slug, setSlug] = React.useState("");
  const [draft, setDraft] = React.useState<AttendanceEventDraft>(() =>
    emptyAttendanceEventDraft(nowMs),
  );
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<AttendanceEventDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const normalizedSlug = slug.trim().toLowerCase();
    if (!/^[a-z0-9-]{2,100}$/.test(normalizedSlug)) {
      setError("Use 2 to 100 lowercase letters, digits, and hyphens for the slug.");
      return;
    }
    const validation = validateAttendanceEventDraft(draft);
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setBusy(true);
    try {
      const result = await createAttendanceEventAdminFn({
        data: {
          slug: normalizedSlug,
          title: draft.title,
          description: draft.description.trim() || undefined,
          startAt: validation.startIso,
          endAt: validation.endIso,
          allowNonMembers: draft.allowNonMembers,
          codeValiditySeconds: Math.round(validation.minutes * 60),
        },
      });
      if (!result.ok) {
        setError(
          result.code === "duplicate_slug"
            ? "An attendance event with this slug already exists."
            : result.code === "end_not_after_start"
              ? "The end time must be after the start time."
              : "Could not create the attendance event. Review the fields and try again.",
        );
        return;
      }
      await navigate({
        to: "/admin/attendance/$eventId",
        params: { eventId: result.id },
      });
    } catch {
      setError(
        "Could not create the attendance event. Check that the slug is unique and review the fields.",
      );
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/attendance"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Attendance")}
    </Link>
  );

  if (!canAdd) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Workspace"
          icon={<ClipboardCheck className="h-7 w-7" />}
          title="New attendance event"
          back={back}
        />
        <AdminNotice tone="error">
          You do not have permission to create attendance events.
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<ClipboardCheck className="h-7 w-7" />}
        title="New attendance event"
        description="Create a meeting event with a check-in code and optional guest check-ins."
        back={back}
      />
      <AttendanceSectionNav active="events" {...attendanceAccess} />

      <form onSubmit={create}>
        <AdminSection
          icon={<ClipboardCheck className="h-4 w-4" />}
          title="Event details"
          description="Meeting title, schedule, code validity, and guest check-in access."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/attendance" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create attendance event"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <label className="admin-label mb-5 block max-w-sm" htmlFor="new-attendance-slug">
            {translateAdminPhrase("Slug")}
            <Input
              id="new-attendance-slug"
              required
              maxLength={100}
              value={slug}
              onChange={(event) => {
                setSlug(event.target.value);
                setError(null);
              }}
              placeholder="hostmote-2026"
            />
            <span className="admin-help">
              Used in the check-in URL: /attendance/&lt;slug&gt;. Lowercase letters, digits, and
              hyphens.
            </span>
          </label>
          <AttendanceEventFields value={draft} onChange={patchDraft} idPrefix="new-attendance" />
        </AdminSection>
      </form>
    </div>
  );
}
