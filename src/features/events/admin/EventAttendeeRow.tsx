import { ArrowDown, ArrowUp, Pencil } from "lucide-react";
import * as React from "react";
import { AdminDeleteAction, AdminStatusBadge } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { formatHelsinkiDateTimeDot } from "@/platform/i18n/helsinki-time";
import { parseStoredPreferenceRecord } from "../validation";
import {
  type AttendeeEditDraft,
  type AttendeePairingOption,
  type AttendeeRecord,
  EventAttendeeEditRow,
  type FieldRecord,
} from "./EventAttendeeForms";

export function EventAttendeeRow({
  attendee,
  totalCount,
  maxParticipants,
  query,
  fields,
  pairingOptions,
  canEdit,
  canDelete,
  busy,
  selected,
  isEditing,
  editDraft,
  onToggleRow,
  onStartEdit,
  onCancelEdit,
  onChangeEditDraft,
  onUpdateEditPreference,
  onSaveEdit,
  onMoveAttendee,
  onRemoveAttendee,
}: {
  attendee: AttendeeRecord;
  totalCount: number;
  maxParticipants: number;
  query: string;
  fields: FieldRecord[];
  pairingOptions: AttendeePairingOption[];
  canEdit: boolean;
  canDelete: boolean;
  busy: boolean;
  selected: boolean;
  isEditing: boolean;
  editDraft: AttendeeEditDraft;
  onToggleRow: (attendeeId: string) => void;
  onStartEdit: (attendee: AttendeeRecord) => void;
  onCancelEdit: () => void;
  onChangeEditDraft: React.Dispatch<React.SetStateAction<AttendeeEditDraft>>;
  onUpdateEditPreference: (name: string, value: string | boolean | number) => void;
  onSaveEdit: (attendeeId: string) => Promise<void>;
  onMoveAttendee: (attendeeId: string, direction: "up" | "down") => Promise<void>;
  onRemoveAttendee: (attendeeId: string) => Promise<void>;
}) {
  const isReserve = maxParticipants > 0 && attendee.position >= maxParticipants;
  const answerEntries = Object.entries(
    parseStoredPreferenceRecord(attendee.preferencesJson),
  ).filter(([, value]) => value !== "" && value !== false);

  return (
    <React.Fragment>
      <tr className="hover:bg-stone-50/80">
        {canDelete ? (
          <td className="px-4 py-3">
            <input
              type="checkbox"
              aria-label={`${attendee.firstName} ${attendee.lastName}`}
              checked={selected}
              onChange={() => onToggleRow(attendee.id)}
              className="h-4 w-4 rounded border-stone-300"
            />
          </td>
        ) : null}
        <td className="px-4 py-3 font-mono text-xs text-stone-500">
          <div>#{attendee.attendeeNr}</div>
          <div className="mt-0.5 text-[11px] font-normal text-stone-400">
            {formatHelsinkiDateTimeDot(attendee.createdAt, { includeSeconds: true })}
          </div>
        </td>
        <td className="px-4 py-3">
          {isEditing ? (
            <div className="flex flex-wrap gap-2">
              <Input
                value={editDraft.firstName}
                onChange={(event) =>
                  onChangeEditDraft((current) => ({
                    ...current,
                    firstName: event.target.value,
                  }))
                }
                aria-label={translateAdminPhrase("First name")}
              />
              <Input
                value={editDraft.lastName}
                onChange={(event) =>
                  onChangeEditDraft((current) => ({
                    ...current,
                    lastName: event.target.value,
                  }))
                }
                aria-label={translateAdminPhrase("Last name")}
              />
              <div className="w-full md:hidden">
                <Input
                  type="email"
                  value={editDraft.email}
                  onChange={(event) =>
                    onChangeEditDraft((current) => ({
                      ...current,
                      email: event.target.value,
                    }))
                  }
                  aria-label={translateAdminPhrase("Email")}
                />
              </div>
            </div>
          ) : (
            <>
              <span className="font-medium text-stone-900">
                {attendee.firstName} {attendee.lastName}
              </span>
              <p className="mt-0.5 text-xs text-stone-500 md:hidden">{attendee.email}</p>
              {answerEntries.length > 0 ? (
                <dl className="mt-1 space-y-0.5 text-xs text-stone-600 lg:hidden">
                  {answerEntries.map(([key, value]) => (
                    <div key={key} className="flex flex-wrap gap-1">
                      <dt className="font-medium text-stone-500">{key}:</dt>
                      <dd className="break-words">{String(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </>
          )}
        </td>
        <td className="hidden px-4 py-3 text-stone-600 md:table-cell">
          {isEditing ? (
            <Input
              type="email"
              value={editDraft.email}
              onChange={(event) =>
                onChangeEditDraft((current) => ({
                  ...current,
                  email: event.target.value,
                }))
              }
              aria-label={translateAdminPhrase("Email")}
            />
          ) : (
            attendee.email
          )}
        </td>
        <td className="hidden px-4 py-3 text-xs text-stone-600 lg:table-cell">
          {answerEntries.length > 0 ? (
            <dl className="space-y-0.5">
              {answerEntries.map(([key, value]) => (
                <div key={key} className="flex flex-wrap gap-1">
                  <dt className="font-medium text-stone-500">{key}:</dt>
                  <dd className="break-words text-stone-700">{String(value)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <span className="text-stone-400">-</span>
          )}
        </td>
        <td className="px-4 py-3">
          {isEditing ? (
            <label className="flex items-center gap-1.5 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={editDraft.anonymous}
                onChange={(event) =>
                  onChangeEditDraft((current) => ({
                    ...current,
                    anonymous: event.target.checked,
                  }))
                }
              />
              {translateAdminPhrase("Anonymous")}
            </label>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {attendee.anonymous ? (
                <AdminStatusBadge tone="neutral">
                  {translateAdminPhrase("Anonymous")}
                </AdminStatusBadge>
              ) : null}
              {attendee.avecForId ? (
                <AdminStatusBadge tone="info">
                  {attendee.avecForName
                    ? `${translateAdminPhrase("Avec")}: ${attendee.avecForName}`
                    : translateAdminPhrase("Avec")}
                </AdminStatusBadge>
              ) : null}
              {isReserve ? (
                <AdminStatusBadge tone="warning">
                  {translateAdminPhrase("Reserve")}
                </AdminStatusBadge>
              ) : null}
              {attendee.hasInvoice ? (
                <AdminStatusBadge tone="danger">
                  {translateAdminPhrase("Invoiced")}
                </AdminStatusBadge>
              ) : null}
              {!attendee.anonymous && !attendee.avecForId && !isReserve && !attendee.hasInvoice ? (
                <span className="text-xs text-stone-400">-</span>
              ) : null}
            </div>
          )}
        </td>
        <td className="px-4 py-3">
          <div className="flex flex-wrap items-center justify-end gap-1">
            {isEditing ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void onSaveEdit(attendee.id)}
                >
                  {translateAdminPhrase("Save")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={onCancelEdit}
                >
                  {translateAdminPhrase("Cancel")}
                </Button>
              </>
            ) : (
              <>
                {canEdit ? (
                  <>
                    <button
                      type="button"
                      disabled={busy || attendee.position === 0}
                      aria-label={translateAdminPhrase("Move {name} up").replace(
                        "{name}",
                        `${attendee.firstName} ${attendee.lastName}`,
                      )}
                      title={translateAdminPhrase("Move up")}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                      onClick={() => void onMoveAttendee(attendee.id, "up")}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || (!query && attendee.position >= totalCount - 1)}
                      aria-label={translateAdminPhrase("Move {name} down").replace(
                        "{name}",
                        `${attendee.firstName} ${attendee.lastName}`,
                      )}
                      title={translateAdminPhrase("Move down")}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                      onClick={() => void onMoveAttendee(attendee.id, "down")}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => onStartEdit(attendee)}
                    >
                      <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit")}
                    </Button>
                  </>
                ) : null}
                {canDelete ? (
                  <AdminDeleteAction
                    layout="inline"
                    label={translateAdminPhrase("Delete")}
                    confirmLabel={
                      attendee.hasInvoice
                        ? translateAdminPhrase("Delete with invoice")
                        : translateAdminPhrase("Confirm")
                    }
                    prompt={
                      attendee.hasInvoice
                        ? translateAdminPhrase(
                            "Attendee has an invoice that will also be deleted. Delete?",
                          )
                        : translateAdminPhrase("Delete?")
                    }
                    disabled={busy}
                    onConfirm={() => onRemoveAttendee(attendee.id)}
                  />
                ) : null}
              </>
            )}
          </div>
        </td>
      </tr>
      {isEditing ? (
        <EventAttendeeEditRow
          attendee={attendee}
          fields={fields}
          pairingOptions={pairingOptions}
          canDelete={canDelete}
          editDraft={editDraft}
          onChangeAvecForId={(avecForId) =>
            onChangeEditDraft((current) => ({ ...current, avecForId }))
          }
          onUpdatePreference={onUpdateEditPreference}
        />
      ) : null}
    </React.Fragment>
  );
}
