import { useRouter } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import * as React from "react";
import { AdminSection } from "@/components/admin/admin-ui";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addManualAttendanceChangeAdminFn } from "@/features/attendance/server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import type { AttendanceAdminNotice } from "./attendance-admin-types";

export function AttendanceManualEntryPanel({
  eventId,
  onNotice,
  onError,
}: {
  eventId: string;
  onNotice: (notice: AttendanceAdminNotice | null) => void;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const [manualKind, setManualKind] = React.useState<"member" | "guest">("member");
  const [manualAttendee, setManualAttendee] = React.useState("");
  const [manualType, setManualType] = React.useState<"ENTER" | "LEAVE">("ENTER");
  const [manualTimestamp, setManualTimestamp] = React.useState("");
  const [manualSaving, setManualSaving] = React.useState(false);

  async function addManualEntry(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    onNotice(null);
    onError(null);
    const trimmedAttendee = manualAttendee.trim();
    if (!trimmedAttendee) {
      onError(
        manualKind === "member" ? "Enter a member email or username." : "Enter a guest name.",
      );
      return;
    }
    let timestampIso: string | undefined;
    if (manualTimestamp.trim()) {
      const converted = helsinkiLocalToIso(manualTimestamp);
      if (!converted) {
        onError("Choose a valid Helsinki date and time.");
        return;
      }
      timestampIso = converted;
    }
    setManualSaving(true);
    try {
      const result = await addManualAttendanceChangeAdminFn({
        data: {
          eventId,
          type: manualType,
          ...(manualKind === "member"
            ? { memberIdentifier: trimmedAttendee }
            : { nonMemberName: trimmedAttendee }),
          ...(timestampIso ? { timestamp: timestampIso } : {}),
        },
      });
      if (!result.ok) {
        onError(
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
      onNotice({ tone: "success", message: "Manual attendance entry recorded." });
    } catch {
      onError("Could not record the manual attendance entry.");
    } finally {
      setManualSaving(false);
    }
  }

  return (
    <AdminSection
      tourId="attendance-manual-entry"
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
              onChange={(event) => setManualKind(event.target.value as "member" | "guest")}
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
              onChange={(event) => setManualAttendee(event.target.value)}
              placeholder={manualKind === "member" ? "member@example.org" : "Guest Full Name"}
              maxLength={manualKind === "member" ? 200 : 120}
            />
          </label>
          <label className="admin-label" htmlFor="manual-type">
            Change
            <select
              id="manual-type"
              className="admin-input"
              value={manualType}
              onChange={(event) => setManualType(event.target.value as "ENTER" | "LEAVE")}
            >
              <option value="ENTER">Enter</option>
              <option value="LEAVE">Leave</option>
            </select>
          </label>
          <label className="admin-label" htmlFor="manual-timestamp">
            Timestamp (optional)
            <DateTimePicker
              variant="admin"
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
  );
}
