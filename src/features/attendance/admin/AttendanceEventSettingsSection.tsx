import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ClipboardCheck, Download, FileText, KeyRound } from "lucide-react";
import * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminSection,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  type AttendanceEventDraft,
  AttendanceEventFields,
  validateAttendanceEventDraft,
} from "@/features/attendance/AttendanceEventFields";
import {
  deleteAttendanceEventAdminFn,
  rotateAttendanceCodeSecretAdminFn,
  updateAttendanceEventAdminFn,
} from "@/features/attendance/server-fns";
import type {
  AttendanceAdminNotice,
  AttendanceEventAdmin,
  AttendanceEventPermissions,
} from "./attendance-admin-types";

export function AttendanceEventSettingsSection({
  event,
  permissions,
  exporting,
  onOpenReport,
  onDownloadTimelineCsv,
  onDownloadPollsCsv,
  onNotice,
  onError,
  manualEntryPanel,
}: {
  event: AttendanceEventAdmin;
  permissions: AttendanceEventPermissions;
  exporting: null | "timeline" | "polls";
  onOpenReport: () => void;
  onDownloadTimelineCsv: () => Promise<void>;
  onDownloadPollsCsv: () => Promise<void>;
  onNotice: (notice: AttendanceAdminNotice | null) => void;
  onError: (error: string | null) => void;
  manualEntryPanel?: React.ReactNode;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<AttendanceEventDraft>(() => ({
    title: event.title,
    description: event.description,
    startAt: toAdminDateTimeInput(event.startAt),
    endAt: event.endAt ? toAdminDateTimeInput(event.endAt) : "",
    codeValidityMinutes: String(event.codeValiditySeconds / 60),
    allowNonMembers: event.allowNonMembers,
  }));
  const [saving, setSaving] = React.useState(false);
  const [rotatingSecret, setRotatingSecret] = React.useState(false);

  function patchDraft(patch: Partial<AttendanceEventDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    onError(null);
  }

  async function save(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    onNotice(null);
    onError(null);
    const validation = validateAttendanceEventDraft(draft);
    if (!validation.ok) {
      onError(validation.error);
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
        onError(
          result.code === "end_not_after_start"
            ? "The end time must be after the start time."
            : result.code === "invalid_code_validity"
              ? "Code validity must be at least 1 second."
              : "The attendance event could not be found.",
        );
        return;
      }
      await router.invalidate();
      onNotice({ tone: "success", message: "Attendance event saved." });
    } catch {
      onError("Could not save the attendance event.");
    } finally {
      setSaving(false);
    }
  }

  async function rotateSecret() {
    onNotice(null);
    onError(null);
    setRotatingSecret(true);
    try {
      const result = await rotateAttendanceCodeSecretAdminFn({ data: { id: event.id } });
      if (!result.ok) {
        onError("The attendance event could not be found.");
        return;
      }
      await router.invalidate();
      onNotice({
        tone: "success",
        message: "Code secret rotated. Previously shared check-in codes are no longer valid.",
      });
    } catch {
      onError("Could not rotate the attendance code secret.");
    } finally {
      setRotatingSecret(false);
    }
  }

  async function deleteEvent() {
    onNotice(null);
    onError(null);
    try {
      const result = await deleteAttendanceEventAdminFn({ data: { id: event.id } });
      if (!result.ok) {
        onError(
          result.code === "has_linked_polls"
            ? "This event cannot be deleted while polls are still linked to it. Unlink the polls first."
            : "The attendance event could not be found.",
        );
        return;
      }
      await navigate({ to: "/admin/attendance" });
    } catch {
      onError("Could not delete the attendance event.");
    }
  }

  return (
    <>
      {!permissions.canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with attendance event change permission to
          edit this event.
        </AdminNotice>
      ) : null}

      <form onSubmit={save}>
        <AdminSection
          tourId="attendance-event-settings"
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
          tourId="attendance-code-secret"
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

      {manualEntryPanel}

      <AdminSection
        tourId="attendance-reports-export"
        icon={<Download className="h-4 w-4" />}
        title="Meeting reports"
        description="Open the printable HTML meeting report or export Excel-safe CSV reports."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={onOpenReport}>
            <FileText className="h-4 w-4" />
            Open meeting report
          </Button>
          <Button
            type="button"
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
              variant="outline"
              disabled={exporting !== null}
              onClick={() => void onDownloadPollsCsv()}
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
  );
}
