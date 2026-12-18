import { ArrowDown, ArrowUp, Download, Pencil, Search, UserPlus, Users } from "lucide-react";
import * as React from "react";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPagination,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { downloadCsvFile } from "@/lib/csv-download";
import {
  adminAddEventAttendeeFn,
  adminBulkDeleteEventAttendeesFn,
  adminDeleteEventAttendeeFn,
  adminUpdateEventAttendeeFn,
  exportAdminEventAttendeesCsvFn,
  type listAdminEventAttendeesPageFn,
  type listEventRegistrationFieldsAdminFn,
  reorderEventAttendeeAdminFn,
} from "../server-fns";
import { parseStoredPreferenceRecord } from "../validation";

type AttendeePageResponse = Awaited<ReturnType<typeof listAdminEventAttendeesPageFn>>;
type AttendeeRecord = AttendeePageResponse["directory"]["items"][number];
type FieldRecord = Awaited<ReturnType<typeof listEventRegistrationFieldsAdminFn>>[number];
type PanelNotice = { tone: "success" | "error"; message: string };

const EMPTY_ADD_DRAFT = {
  firstName: "",
  lastName: "",
  email: "",
  anonymous: false,
};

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
  const [addDraft, setAddDraft] = React.useState(EMPTY_ADD_DRAFT);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState<{
    firstName: string;
    lastName: string;
    email: string;
    anonymous: boolean;
    avecForId: string;
    preferences: Record<string, string | boolean | number>;
  }>({
    firstName: "",
    lastName: "",
    email: "",
    anonymous: false,
    avecForId: "",
    preferences: {},
  });
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  React.useEffect(() => {
    setQueryInput(query);
  }, [query]);

  const pageAttendeeKey = directory.items.map((item) => item.id).join(",");
  React.useEffect(() => {
    const valid = new Set(pageAttendeeKey ? pageAttendeeKey.split(",") : []);
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }, [pageAttendeeKey]);

  const allVisibleSelected =
    directory.items.length > 0 && directory.items.every((item) => selectedIds.includes(item.id));

  function toggleRow(attendeeId: string) {
    setSelectedIds((prev) =>
      prev.includes(attendeeId) ? prev.filter((id) => id !== attendeeId) : [...prev, attendeeId],
    );
  }

  function toggleAllVisible() {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(directory.items.map((item) => item.id));
    }
  }

  async function removeSelectedAttendees() {
    if (selectedIds.length === 0) return;
    setNotice(null);
    setBusy(true);
    try {
      const result = await adminBulkDeleteEventAttendeesFn({
        data: { eventId, attendeeIds: selectedIds },
      });
      setSelectedIds([]);
      await onChanged();
      if (result.deletedCount === 0 && result.skippedInvoicedCount > 0) {
        setNotice({
          tone: "error",
          message: `Skipped ${result.skippedInvoicedCount} invoiced ${result.skippedInvoicedCount === 1 ? "attendee" : "attendees"}.`,
        });
        return;
      }
      setNotice({
        tone: "success",
        message:
          result.skippedInvoicedCount > 0
            ? `Removed ${result.deletedCount} ${result.deletedCount === 1 ? "attendee" : "attendees"} (${result.skippedInvoicedCount} invoiced skipped).`
            : `Removed ${result.deletedCount} ${result.deletedCount === 1 ? "attendee" : "attendees"}.`,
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
      await onChanged();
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

  async function addAttendee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setBusy(true);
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
        setNotice({
          tone: "error",
          message:
            result.code === "duplicate_email"
              ? translateAdminPhrase("That email is already registered for this event.")
              : translateAdminPhrase("Could not add attendee."),
        });
        return;
      }
      setAddDraft(EMPTY_ADD_DRAFT);
      setAdding(false);
      await onChanged();
      setNotice({ tone: "success", message: translateAdminPhrase("Attendee added.") });
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : translateAdminPhrase("Could not add attendee."),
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
      await onChanged();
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
      await onChanged();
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

  async function exportCsv() {
    setNotice(null);
    setBusy(true);
    try {
      const csv = await exportAdminEventAttendeesCsvFn({ data: { eventId } });
      if (!csv) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("Could not export attendee CSV."),
        });
        return;
      }
      downloadCsvFile(csv, `attendees-${eventId}.csv`);
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not export attendee CSV."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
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
          <div className="flex flex-wrap items-center gap-2">
            {directory.totalCount > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void exportCsv()}
              >
                <Download className="h-3.5 w-3.5" /> {translateAdminPhrase("Export CSV")}
              </Button>
            ) : null}
            {canAdd && !adding ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setAdding(true);
                  setEditingId(null);
                  setNotice(null);
                }}
              >
                <UserPlus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add attendee")}
              </Button>
            ) : null}
          </div>
        }
      >
        {notice ? (
          <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.message}
          </AdminNotice>
        ) : null}

        {adding ? (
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
                  setAdding(false);
                  setAddDraft(EMPTY_ADD_DRAFT);
                }}
              >
                {translateAdminPhrase("Cancel")}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? translateAdminPhrase("Adding...") : translateAdminPhrase("Add attendee")}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="mt-4">
          {canDelete && selectedIds.length > 0 ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-stone-50/70 px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
                <span>
                  {selectedIds.length} {selectedIds.length === 1 ? "attendee" : "attendees"}{" "}
                  selected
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

          {directory.items.length === 0 ? (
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
                  <Button type="button" size="sm" variant="outline" onClick={clearSearch}>
                    {translateAdminPhrase("Clear search")}
                  </Button>
                ) : canAdd && !adding ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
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
                  {directory.items.map((attendee) => {
                    const isEditing = editingId === attendee.id;
                    const isReserve = maxParticipants > 0 && attendee.position >= maxParticipants;
                    const answerEntries = Object.entries(
                      parseStoredPreferenceRecord(attendee.preferencesJson),
                    ).filter(([, value]) => value !== "" && value !== false);
                    const configuredFieldNames = new Set(fields.map((field) => field.name));
                    const extraPreferenceKeys = isEditing
                      ? Object.keys(editDraft.preferences).filter(
                          (key) => !configuredFieldNames.has(key),
                        )
                      : [];
                    const availablePairingTargets = pairingOptions.filter(
                      (option) => option.id !== attendee.id,
                    );
                    const hasCurrentAvecOption =
                      !editDraft.avecForId ||
                      availablePairingTargets.some((option) => option.id === editDraft.avecForId);

                    return (
                      <React.Fragment key={attendee.id}>
                        <tr className="hover:bg-stone-50/80">
                          {canDelete ? (
                            <td className="px-4 py-3">
                              <input
                                type="checkbox"
                                aria-label={`${attendee.firstName} ${attendee.lastName}`}
                                checked={selectedIds.includes(attendee.id)}
                                onChange={() => toggleRow(attendee.id)}
                                className="h-4 w-4 rounded border-stone-300"
                              />
                            </td>
                          ) : null}
                          <td className="px-4 py-3 font-mono text-xs text-stone-500">
                            #{attendee.attendeeNr}
                          </td>
                          <td className="px-4 py-3">
                            {isEditing ? (
                              <div className="flex flex-wrap gap-2">
                                <Input
                                  value={editDraft.firstName}
                                  onChange={(event) =>
                                    setEditDraft((current) => ({
                                      ...current,
                                      firstName: event.target.value,
                                    }))
                                  }
                                  aria-label={translateAdminPhrase("First name")}
                                />
                                <Input
                                  value={editDraft.lastName}
                                  onChange={(event) =>
                                    setEditDraft((current) => ({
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
                                      setEditDraft((current) => ({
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
                                <p className="mt-0.5 text-xs text-stone-500 md:hidden">
                                  {attendee.email}
                                </p>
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
                                  setEditDraft((current) => ({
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
                                    setEditDraft((current) => ({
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
                                {!attendee.anonymous &&
                                !attendee.avecForId &&
                                !isReserve &&
                                !attendee.hasInvoice ? (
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
                                    onClick={() => void saveEdit(attendee.id)}
                                  >
                                    {translateAdminPhrase("Save")}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={cancelEdit}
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
                                        onClick={() => void moveAttendee(attendee.id, "up")}
                                      >
                                        <ArrowUp className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={
                                          busy ||
                                          (!query && attendee.position >= directory.totalCount - 1)
                                        }
                                        aria-label={translateAdminPhrase(
                                          "Move {name} down",
                                        ).replace(
                                          "{name}",
                                          `${attendee.firstName} ${attendee.lastName}`,
                                        )}
                                        title={translateAdminPhrase("Move down")}
                                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                                        onClick={() => void moveAttendee(attendee.id, "down")}
                                      >
                                        <ArrowDown className="h-3.5 w-3.5" />
                                      </button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => startEdit(attendee)}
                                      >
                                        <Pencil className="h-3.5 w-3.5" />{" "}
                                        {translateAdminPhrase("Edit")}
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
                                      onConfirm={() => removeAttendee(attendee.id)}
                                    />
                                  ) : null}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isEditing ? (
                          <tr className="bg-stone-50/70">
                            <td colSpan={canDelete ? 7 : 6} className="px-4 py-4">
                              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                                <label className="admin-label" htmlFor={`edit-avec-${attendee.id}`}>
                                  {translateAdminPhrase("Avec for")}
                                  <select
                                    id={`edit-avec-${attendee.id}`}
                                    className="admin-input"
                                    value={editDraft.avecForId}
                                    onChange={(event) =>
                                      setEditDraft((current) => ({
                                        ...current,
                                        avecForId: event.target.value,
                                      }))
                                    }
                                  >
                                    <option value="">
                                      {translateAdminPhrase("None (primary attendee)")}
                                    </option>
                                    {!hasCurrentAvecOption && editDraft.avecForId ? (
                                      <option value={editDraft.avecForId}>
                                        {attendee.avecForName || editDraft.avecForId}
                                      </option>
                                    ) : null}
                                    {availablePairingTargets.map((option) => (
                                      <option key={option.id} value={option.id}>
                                        #{option.attendeeNr} {option.firstName} {option.lastName} (
                                        {option.email})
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
                                          onChange={(event) =>
                                            updateEditPreference(field.name, event.target.checked)
                                          }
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
                                    (field.fieldType === "choice" ||
                                      field.fieldType === "select") &&
                                    choices.length > 0
                                  ) {
                                    const displayChoices =
                                      strVal && !choices.includes(strVal)
                                        ? [...choices, strVal]
                                        : choices;
                                    return (
                                      <label
                                        key={field.id}
                                        className="admin-label"
                                        htmlFor={fieldInputId}
                                      >
                                        {field.labelSv}
                                        <select
                                          id={fieldInputId}
                                          className="admin-input"
                                          value={strVal}
                                          onChange={(event) =>
                                            updateEditPreference(field.name, event.target.value)
                                          }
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
                                    <label
                                      key={field.id}
                                      className="admin-label"
                                      htmlFor={fieldInputId}
                                    >
                                      {field.labelSv}
                                      <Input
                                        id={fieldInputId}
                                        type={field.fieldType === "number" ? "number" : "text"}
                                        value={strVal}
                                        onChange={(event) =>
                                          updateEditPreference(field.name, event.target.value)
                                        }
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
                                        onChange={(event) =>
                                          updateEditPreference(key, event.target.value)
                                        }
                                      />
                                    </label>
                                  );
                                })}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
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
