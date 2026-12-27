import { Search, Users } from "lucide-react";
import * as React from "react";
import {
  AdminFilterBar,
  AdminNotice,
  AdminPagination,
  AdminSection,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  adminDeleteEventAttendeeFn,
  adminUpdateEventAttendeeFn,
  reorderEventAttendeeAdminFn,
} from "../server-fns";
import { parseStoredPreferenceRecord } from "../validation";
import {
  EventAttendeeCopyEmailsPanel,
  EventAttendeeToolbarActions,
  useEventAttendeeCopyEmails,
} from "./EventAttendeeCopyEmails";
import {
  type AttendeeEditDraft,
  type AttendeePageResponse,
  type AttendeeRecord,
  EventAttendeeAddForm,
  type FieldRecord,
  type PanelNotice,
} from "./EventAttendeeForms";
import { EventAttendeeTable } from "./EventAttendeeTable";

export function EventAttendeesPanel({
  eventId,
  maxParticipants,
  fields = [],
  data,
  query,
  onSearch,
  onPageChange,
  onChanged,
}: {
  eventId: string;
  maxParticipants: number;
  fields?: FieldRecord[];
  data: AttendeePageResponse;
  query: string;
  onSearch: (query: string) => void;
  onPageChange: (page: number) => void;
  onChanged: () => Promise<void>;
}) {
  const { directory, pairingOptions, canAdd, canEdit, canDelete } = data;
  const [queryInput, setQueryInput] = React.useState(query);
  const [notice, setNotice] = React.useState<PanelNotice | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const copyEmails = useEventAttendeeCopyEmails({ eventId, onNotice: setNotice });

  const handleAttendeesChanged = React.useCallback(async () => {
    copyEmails.reset();
    await onChanged();
  }, [copyEmails.reset, onChanged]);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState<AttendeeEditDraft>({
    firstName: "",
    lastName: "",
    email: "",
    anonymous: false,
    avecForId: "",
    preferences: {},
  });

  React.useEffect(() => {
    setQueryInput(query);
  }, [query]);

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch(queryInput.trim());
  }

  function clearSearch() {
    setQueryInput("");
    onSearch("");
  }

  function startEdit(attendee: AttendeeRecord) {
    setNotice(null);
    setAdding(false);
    setEditingId(attendee.id);
    setEditDraft({
      firstName: attendee.firstName,
      lastName: attendee.lastName,
      email: attendee.email,
      anonymous: attendee.anonymous,
      avecForId: attendee.avecForId ?? "",
      preferences: parseStoredPreferenceRecord(attendee.preferencesJson),
    });
  }

  function cancelEdit() {
    setEditingId(null);
  }

  function updateEditPreference(name: string, value: string | boolean | number) {
    setEditDraft((current) => ({
      ...current,
      preferences: {
        ...current.preferences,
        [name]: value,
      },
    }));
  }

  async function moveAttendee(attendeeId: string, direction: "up" | "down") {
    setNotice(null);
    setBusy(true);
    try {
      const result = await reorderEventAttendeeAdminFn({
        data: { eventId, attendeeId, direction },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("Could not reorder attendee."),
        });
        return;
      }
      await handleAttendeesChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : translateAdminPhrase("Could not reorder attendee."),
      });
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(attendeeId: string) {
    setNotice(null);
    setBusy(true);
    try {
      const result = await adminUpdateEventAttendeeFn({
        data: {
          eventId,
          attendeeId,
          firstName: editDraft.firstName,
          lastName: editDraft.lastName,
          email: editDraft.email,
          anonymous: editDraft.anonymous,
          avecForId: editDraft.avecForId || null,
          preferences: editDraft.preferences,
        },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "duplicate_email"
              ? translateAdminPhrase("Another attendee on this event already uses that email.")
              : result.code === "invalid_avec"
                ? translateAdminPhrase("Invalid avec pairing selection.")
                : result.code === "invalid_preferences"
                  ? translateAdminPhrase("Invalid registration answers.")
                  : translateAdminPhrase("Attendee not found."),
        });
        return;
      }
      setEditingId(null);
      await handleAttendeesChanged();
      setNotice({ tone: "success", message: translateAdminPhrase("Attendee updated.") });
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : translateAdminPhrase("Could not update attendee."),
      });
    } finally {
      setBusy(false);
    }
  }

  async function removeAttendee(attendeeId: string) {
    setNotice(null);
    setBusy(true);
    try {
      const result = await adminDeleteEventAttendeeFn({
        data: { eventId, attendeeId, deleteInvoice: true },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "has_invoice"
              ? translateAdminPhrase(
                  "Cannot delete attendee because an invoice has already been issued.",
                )
              : translateAdminPhrase("Could not delete attendee."),
        });
        return;
      }
      if (editingId === attendeeId) setEditingId(null);
      await handleAttendeesChanged();
      setNotice({
        tone: "success",
        message:
          result.deletedInvoiceCount && result.deletedInvoiceCount > 0
            ? translateAdminPhrase("Attendee and linked invoice removed.")
            : translateAdminPhrase("Attendee removed."),
      });
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : translateAdminPhrase("Could not delete attendee."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-admin-tour="event-attendees" className="space-y-5">
      <AdminFilterBar
        search={
          <form
            onSubmit={submitSearch}
            data-admin-search-form="true"
            className="flex items-center gap-2"
          >
            <label className="sr-only" htmlFor="attendee-search">
              {translateAdminPhrase("Search attendee")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="attendee-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search name, email, or number")}
                className="pl-8"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0">
              {translateAdminPhrase("Search")}
            </Button>
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} attendee" : "{count} attendees",
        ).replace("{count}", String(directory.totalCount))}
        activeFilters={
          query
            ? [
                {
                  key: "q",
                  label: translateAdminPhrase("Search: {query}").replace("{query}", query),
                  onRemove: clearSearch,
                },
              ]
            : []
        }
        onClearFilters={clearSearch}
      />

      <AdminSection
        icon={<Users className="h-4 w-4" />}
        title={translateAdminPhrase(
          maxParticipants > 0 ? "Attendees ({count} / {max})" : "Attendees ({count})",
        )
          .replace("{count}", String(directory.totalCount))
          .replace("{max}", String(maxParticipants))}
        description="View, add, edit, or remove registrations. Changes sync with the live room seat count."
        actions={
          <EventAttendeeToolbarActions
            eventId={eventId}
            hasAttendees={directory.totalCount > 0}
            canAdd={canAdd}
            adding={adding}
            busy={busy}
            copyLoading={copyEmails.loading}
            onBusyChange={setBusy}
            onNotice={setNotice}
            onCopyEmails={() => void copyEmails.triggerCopy()}
            onStartAdding={() => {
              setAdding(true);
              setEditingId(null);
              setNotice(null);
            }}
          />
        }
      >
        {notice ? (
          <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.message}
          </AdminNotice>
        ) : null}

        {copyEmails.panelOpen && copyEmails.data ? (
          <EventAttendeeCopyEmailsPanel
            data={copyEmails.data}
            copiedGroup={copyEmails.copiedGroup}
            fallbackText={copyEmails.fallbackText}
            onCopyGroup={(group) => void copyEmails.copyGroup(group)}
            onClose={copyEmails.closePanel}
          />
        ) : null}

        {adding ? (
          <EventAttendeeAddForm
            eventId={eventId}
            busy={busy}
            onBusyChange={setBusy}
            onNotice={setNotice}
            onAdded={async () => {
              setAdding(false);
              await handleAttendeesChanged();
            }}
            onCancel={() => setAdding(false)}
          />
        ) : null}

        <div className="mt-4">
          <EventAttendeeTable
            eventId={eventId}
            items={directory.items}
            totalCount={directory.totalCount}
            maxParticipants={maxParticipants}
            query={query}
            fields={fields}
            pairingOptions={pairingOptions}
            canAdd={canAdd}
            canEdit={canEdit}
            canDelete={canDelete}
            adding={adding}
            busy={busy}
            editingId={editingId}
            editDraft={editDraft}
            onBusyChange={setBusy}
            onNotice={setNotice}
            onChanged={handleAttendeesChanged}
            onClearSearch={clearSearch}
            onStartAdding={() => setAdding(true)}
            onStartEdit={startEdit}
            onCancelEdit={cancelEdit}
            onChangeEditDraft={setEditDraft}
            onUpdateEditPreference={updateEditPreference}
            onSaveEdit={saveEdit}
            onMoveAttendee={moveAttendee}
            onRemoveAttendee={removeAttendee}
          />
          <AdminPagination
            page={directory.page}
            totalPages={directory.totalPages}
            totalCount={directory.totalCount}
            itemLabel={translateAdminPhrase("attendees")}
            embedded
            onPrevious={() => onPageChange(directory.page - 1)}
            onNext={() => onPageChange(directory.page + 1)}
          />
        </div>
      </AdminSection>
    </div>
  );
}
