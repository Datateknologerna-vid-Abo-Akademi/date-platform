import { UserPlus, Users } from "lucide-react";
import * as React from "react";
import { AdminDeleteAction, AdminEmptyState } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { adminBulkDeleteEventAttendeesFn } from "../server-fns";
import type {
  AttendeeEditDraft,
  AttendeePairingOption,
  AttendeeRecord,
  FieldRecord,
  PanelNotice,
} from "./EventAttendeeForms";
import { EventAttendeeRow } from "./EventAttendeeRow";

export function EventAttendeeTable({
  eventId,
  items,
  totalCount,
  maxParticipants,
  query,
  fields,
  pairingOptions,
  canAdd,
  canEdit,
  canDelete,
  adding,
  busy,
  editingId,
  editDraft,
  onBusyChange,
  onNotice,
  onChanged,
  onClearSearch,
  onStartAdding,
  onStartEdit,
  onCancelEdit,
  onChangeEditDraft,
  onUpdateEditPreference,
  onSaveEdit,
  onMoveAttendee,
  onRemoveAttendee,
}: {
  eventId: string;
  items: AttendeeRecord[];
  totalCount: number;
  maxParticipants: number;
  query: string;
  fields: FieldRecord[];
  pairingOptions: AttendeePairingOption[];
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  adding: boolean;
  busy: boolean;
  editingId: string | null;
  editDraft: AttendeeEditDraft;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: PanelNotice | null) => void;
  onChanged: () => Promise<void>;
  onClearSearch: () => void;
  onStartAdding: () => void;
  onStartEdit: (attendee: AttendeeRecord) => void;
  onCancelEdit: () => void;
  onChangeEditDraft: React.Dispatch<React.SetStateAction<AttendeeEditDraft>>;
  onUpdateEditPreference: (name: string, value: string | boolean | number) => void;
  onSaveEdit: (attendeeId: string) => Promise<void>;
  onMoveAttendee: (attendeeId: string, direction: "up" | "down") => Promise<void>;
  onRemoveAttendee: (attendeeId: string) => Promise<void>;
}) {
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  const pageAttendeeKey = items.map((item) => item.id).join(",");
  React.useEffect(() => {
    const valid = new Set(pageAttendeeKey ? pageAttendeeKey.split(",") : []);
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }, [pageAttendeeKey]);

  const allVisibleSelected =
    items.length > 0 && items.every((item) => selectedIds.includes(item.id));

  function toggleRow(attendeeId: string) {
    setSelectedIds((prev) =>
      prev.includes(attendeeId) ? prev.filter((id) => id !== attendeeId) : [...prev, attendeeId],
    );
  }

  function toggleAllVisible() {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((item) => item.id));
    }
  }

  async function removeSelectedAttendees() {
    if (selectedIds.length === 0) return;
    onNotice(null);
    onBusyChange(true);
    try {
      const result = await adminBulkDeleteEventAttendeesFn({
        data: { eventId, attendeeIds: selectedIds },
      });
      setSelectedIds([]);
      await onChanged();
      if (result.deletedCount === 0 && result.skippedInvoicedCount > 0) {
        onNotice({
          tone: "error",
          message: `Skipped ${result.skippedInvoicedCount} invoiced ${result.skippedInvoicedCount === 1 ? "attendee" : "attendees"}.`,
        });
        return;
      }
      onNotice({
        tone: "success",
        message:
          result.skippedInvoicedCount > 0
            ? `Removed ${result.deletedCount} ${result.deletedCount === 1 ? "attendee" : "attendees"} (${result.skippedInvoicedCount} invoiced skipped).`
            : `Removed ${result.deletedCount} ${result.deletedCount === 1 ? "attendee" : "attendees"}.`,
      });
    } catch (error) {
      onNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : translateAdminPhrase("Could not delete attendee."),
      });
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <>
      {canDelete && selectedIds.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-stone-50/70 px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
            <span>
              {selectedIds.length} {selectedIds.length === 1 ? "attendee" : "attendees"} selected
            </span>
            <button
              type="button"
              className="font-normal text-stone-500 underline hover:text-stone-800"
              onClick={() => setSelectedIds([])}
            >
              Clear selection
            </button>
          </div>
          <AdminDeleteAction
            layout="inline"
            label="Remove selected"
            confirmLabel="Confirm remove"
            prompt={`Remove ${selectedIds.length} selected ${selectedIds.length === 1 ? "attendee" : "attendees"}?`}
            disabled={busy}
            onConfirm={removeSelectedAttendees}
          />
        </div>
      ) : null}

      {items.length === 0 ? (
        <AdminEmptyState
          icon={<Users className="h-5 w-5" />}
          title={query ? "No attendees match this search" : "No attendees yet"}
          description={
            query
              ? "Try a different name, email, or attendee number."
              : "Add the first attendee, or share the public event page to open registration."
          }
          action={
            query ? (
              <Button type="button" size="sm" variant="outline" onClick={onClearSearch}>
                {translateAdminPhrase("Clear search")}
              </Button>
            ) : canAdd && !adding ? (
              <Button type="button" size="sm" variant="outline" onClick={onStartAdding}>
                <UserPlus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add attendee")}
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
          <table className="w-full text-left text-sm md:min-w-[720px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                {canDelete ? (
                  <th scope="col" className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all attendees on this page"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                  </th>
                ) : null}
                <th scope="col" className="px-4 py-3">
                  #
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Name")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Email")}
                </th>
                <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                  {translateAdminPhrase("Details")}
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Status")}
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  {translateAdminPhrase("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {items.map((attendee) => (
                <EventAttendeeRow
                  key={attendee.id}
                  attendee={attendee}
                  totalCount={totalCount}
                  maxParticipants={maxParticipants}
                  query={query}
                  fields={fields}
                  pairingOptions={pairingOptions}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  busy={busy}
                  selected={selectedIds.includes(attendee.id)}
                  isEditing={editingId === attendee.id}
                  editDraft={editDraft}
                  onToggleRow={toggleRow}
                  onStartEdit={onStartEdit}
                  onCancelEdit={onCancelEdit}
                  onChangeEditDraft={onChangeEditDraft}
                  onUpdateEditPreference={onUpdateEditPreference}
                  onSaveEdit={onSaveEdit}
                  onMoveAttendee={onMoveAttendee}
                  onRemoveAttendee={onRemoveAttendee}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
