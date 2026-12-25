import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  adminAddEventAttendeeFn,
  type listAdminEventAttendeesPageFn,
  type listEventRegistrationFieldsAdminFn,
} from "../server-fns";

export type AttendeePageResponse = Awaited<ReturnType<typeof listAdminEventAttendeesPageFn>>;
export type AttendeeRecord = AttendeePageResponse["directory"]["items"][number];
export type AttendeePairingOption = AttendeePageResponse["pairingOptions"][number];
export type FieldRecord = Awaited<ReturnType<typeof listEventRegistrationFieldsAdminFn>>[number];
export type PanelNotice = { tone: "success" | "error"; message: string };

export type AttendeeEditDraft = {
  firstName: string;
  lastName: string;
  email: string;
  anonymous: boolean;
  avecForId: string;
  preferences: Record<string, string | boolean | number>;
};

const EMPTY_ADD_DRAFT = {
  firstName: "",
  lastName: "",
  email: "",
  anonymous: false,
};

export function EventAttendeeAddForm({
  eventId,
  busy,
  onBusyChange,
  onNotice,
  onAdded,
  onCancel,
}: {
  eventId: string;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: PanelNotice | null) => void;
  onAdded: () => Promise<void>;
  onCancel: () => void;
}) {
  const [addDraft, setAddDraft] = React.useState(EMPTY_ADD_DRAFT);

  async function addAttendee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onNotice(null);
    onBusyChange(true);
    try {
      const result = await adminAddEventAttendeeFn({
        data: {
          eventId,
          firstName: addDraft.firstName,
          lastName: addDraft.lastName,
          email: addDraft.email,
          anonymous: addDraft.anonymous,
        },
      });
      if (!result.ok) {
        onNotice({
          tone: "error",
          message:
            result.code === "duplicate_email"
              ? translateAdminPhrase("That email is already registered for this event.")
              : translateAdminPhrase("Could not add attendee."),
        });
        return;
      }
      setAddDraft(EMPTY_ADD_DRAFT);
      await onAdded();
      onNotice({ tone: "success", message: translateAdminPhrase("Attendee added.") });
    } catch (error) {
      onNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : translateAdminPhrase("Could not add attendee."),
      });
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <form
      onSubmit={addAttendee}
      className="mt-4 space-y-4 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
    >
      <h3 className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("New attendee")}
      </h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor="attendee-first-name">
          {translateAdminPhrase("First name")}
          <Input
            id="attendee-first-name"
            required
            maxLength={120}
            value={addDraft.firstName}
            onChange={(event) =>
              setAddDraft((current) => ({ ...current, firstName: event.target.value }))
            }
          />
        </label>
        <label className="admin-label" htmlFor="attendee-last-name">
          {translateAdminPhrase("Last name")}
          <Input
            id="attendee-last-name"
            required
            maxLength={120}
            value={addDraft.lastName}
            onChange={(event) =>
              setAddDraft((current) => ({ ...current, lastName: event.target.value }))
            }
          />
        </label>
        <label className="admin-label" htmlFor="attendee-email">
          {translateAdminPhrase("Email")}
          <Input
            id="attendee-email"
            type="email"
            required
            value={addDraft.email}
            onChange={(event) =>
              setAddDraft((current) => ({ ...current, email: event.target.value }))
            }
          />
        </label>
        <label className="mt-5 flex items-center gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={addDraft.anonymous}
            onChange={(event) =>
              setAddDraft((current) => ({ ...current, anonymous: event.target.checked }))
            }
          />
          {translateAdminPhrase("Hide name from the public attendee list")}
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setAddDraft(EMPTY_ADD_DRAFT);
            onCancel();
          }}
        >
          {translateAdminPhrase("Cancel")}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? translateAdminPhrase("Adding...") : translateAdminPhrase("Add attendee")}
        </Button>
      </div>
    </form>
  );
}

export function EventAttendeeEditRow({
  attendee,
  fields,
  pairingOptions,
  canDelete,
  editDraft,
  onChangeAvecForId,
  onUpdatePreference,
}: {
  attendee: AttendeeRecord;
  fields: FieldRecord[];
  pairingOptions: AttendeePairingOption[];
  canDelete: boolean;
  editDraft: AttendeeEditDraft;
  onChangeAvecForId: (avecForId: string) => void;
  onUpdatePreference: (name: string, value: string | boolean | number) => void;
}) {
  const configuredFieldNames = new Set(fields.map((field) => field.name));
  const extraPreferenceKeys = Object.keys(editDraft.preferences).filter(
    (key) => !configuredFieldNames.has(key),
  );
  const availablePairingTargets = pairingOptions.filter((option) => option.id !== attendee.id);
  const hasCurrentAvecOption =
    !editDraft.avecForId ||
    availablePairingTargets.some((option) => option.id === editDraft.avecForId);

  return (
    <tr className="bg-stone-50/70">
      <td colSpan={canDelete ? 7 : 6} className="px-4 py-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <label className="admin-label" htmlFor={`edit-avec-${attendee.id}`}>
            {translateAdminPhrase("Avec for")}
            <select
              id={`edit-avec-${attendee.id}`}
              className="admin-input"
              value={editDraft.avecForId}
              onChange={(event) => onChangeAvecForId(event.target.value)}
            >
              <option value="">{translateAdminPhrase("None (primary attendee)")}</option>
              {!hasCurrentAvecOption && editDraft.avecForId ? (
                <option value={editDraft.avecForId}>
                  {attendee.avecForName || editDraft.avecForId}
                </option>
              ) : null}
              {availablePairingTargets.map((option) => (
                <option key={option.id} value={option.id}>
                  #{option.attendeeNr} {option.firstName} {option.lastName} ({option.email})
                </option>
              ))}
            </select>
          </label>

          {fields.map((field) => {
            const fieldInputId = `edit-pref-${attendee.id}-${field.id}`;
            const rawVal = editDraft.preferences[field.name];
            if (field.fieldType === "checkbox") {
              return (
                <label
                  key={field.id}
                  htmlFor={fieldInputId}
                  className="flex items-center gap-2 self-end pb-2 text-xs font-medium text-stone-700"
                >
                  <input
                    id={fieldInputId}
                    type="checkbox"
                    checked={Boolean(rawVal)}
                    onChange={(event) => onUpdatePreference(field.name, event.target.checked)}
                  />
                  <span>{field.labelSv}</span>
                </label>
              );
            }
            const choices = field.choiceList
              ? field.choiceList
                  .split(",")
                  .map((item) => item.trim())
                  .filter(Boolean)
              : [];
            const strVal = rawVal === undefined ? "" : String(rawVal);
            if (
              (field.fieldType === "choice" || field.fieldType === "select") &&
              choices.length > 0
            ) {
              const displayChoices =
                strVal && !choices.includes(strVal) ? [...choices, strVal] : choices;
              return (
                <label key={field.id} className="admin-label" htmlFor={fieldInputId}>
                  {field.labelSv}
                  <select
                    id={fieldInputId}
                    className="admin-input"
                    value={strVal}
                    onChange={(event) => onUpdatePreference(field.name, event.target.value)}
                  >
                    <option value="">--</option>
                    {displayChoices.map((choice) => (
                      <option key={choice} value={choice}>
                        {choice}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            return (
              <label key={field.id} className="admin-label" htmlFor={fieldInputId}>
                {field.labelSv}
                <Input
                  id={fieldInputId}
                  type={field.fieldType === "number" ? "number" : "text"}
                  value={strVal}
                  onChange={(event) => onUpdatePreference(field.name, event.target.value)}
                />
              </label>
            );
          })}

          {extraPreferenceKeys.map((key) => {
            const rawVal = editDraft.preferences[key];
            const extraInputId = `edit-extra-pref-${attendee.id}-${key}`;
            return (
              <label key={key} className="admin-label" htmlFor={extraInputId}>
                {key}
                <Input
                  id={extraInputId}
                  value={rawVal === undefined ? "" : String(rawVal)}
                  onChange={(event) => onUpdatePreference(key, event.target.value)}
                />
              </label>
            );
          })}
        </div>
      </td>
    </tr>
  );
}
