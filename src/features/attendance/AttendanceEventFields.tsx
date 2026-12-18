import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import { Input } from "@/components/ui/input";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

export type AttendanceEventDraft = {
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  codeValidityMinutes: string;
  allowNonMembers: boolean;
};

export function emptyAttendanceEventDraft(nowMs: number): AttendanceEventDraft {
  return {
    title: "",
    description: "",
    startAt: toAdminDateTimeInput(new Date(nowMs)),
    endAt: "",
    codeValidityMinutes: "0.5",
    allowNonMembers: false,
  };
}

export function validateAttendanceEventDraft(
  draft: AttendanceEventDraft,
):
  | { ok: true; startIso: string; endIso: string | null; minutes: number }
  | { ok: false; error: string } {
  const startIso = helsinkiLocalToIso(draft.startAt);
  if (!startIso) return { ok: false, error: "Choose a valid start time." };
  const endIso = draft.endAt ? helsinkiLocalToIso(draft.endAt) : null;
  if (endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
    return { ok: false, error: "End time must be after the start time." };
  }
  const minutes = Number.parseFloat(draft.codeValidityMinutes);
  if (!Number.isFinite(minutes) || minutes < 0.25 || minutes > 5) {
    return { ok: false, error: "Code validity must be between 0.25 and 5 minutes." };
  }
  return { ok: true, startIso, endIso, minutes };
}

export function AttendanceEventFields({
  value,
  onChange,
  idPrefix = "event",
}: {
  value: AttendanceEventDraft;
  onChange: (patch: Partial<AttendanceEventDraft>) => void;
  idPrefix?: string;
}) {
  return (
    <div className="space-y-5">
      <label className="admin-label" htmlFor={`${idPrefix}-title`}>
        Title
        <Input
          id={`${idPrefix}-title`}
          required
          maxLength={200}
          value={value.title}
          onChange={(event) => onChange({ title: event.target.value })}
          placeholder="Höstmöte 2026"
        />
      </label>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="admin-label" htmlFor={`${idPrefix}-start`}>
          Start time
          <Input
            id={`${idPrefix}-start`}
            type="datetime-local"
            required
            value={value.startAt}
            onChange={(event) => onChange({ startAt: event.target.value })}
          />
          <span className="admin-help">Helsinki time.</span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-end`}>
          End time
          <Input
            id={`${idPrefix}-end`}
            type="datetime-local"
            value={value.endAt}
            onChange={(event) => onChange({ endAt: event.target.value })}
          />
          <span className="admin-help">Optional. Must be after the start time. Helsinki time.</span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-validity`}>
          Code validity (minutes)
          <Input
            id={`${idPrefix}-validity`}
            type="number"
            min={0.25}
            max={5}
            step={0.25}
            required
            value={value.codeValidityMinutes}
            onChange={(event) => onChange({ codeValidityMinutes: event.target.value })}
          />
          <span className="admin-help">Between 0.25 and 5 minutes.</span>
        </label>
      </div>

      <label className="admin-label" htmlFor={`${idPrefix}-description`}>
        Description
        <textarea
          id={`${idPrefix}-description`}
          className="admin-input min-h-20"
          maxLength={1000}
          value={value.description}
          onChange={(event) => onChange({ description: event.target.value })}
          placeholder="Optional details shown with the meeting."
        />
      </label>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">Guest access</legend>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={value.allowNonMembers}
            onChange={(event) => onChange({ allowNonMembers: event.target.checked })}
          />
          <span>
            Allow non-member guest check-ins
            <span className="admin-help block">
              Visitors without a member account can be checked in by name at the attendance page.
            </span>
          </span>
        </label>
      </fieldset>
    </div>
  );
}
