import { CalendarDays, Plus } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminNotice,
  AdminSection,
} from "@/components/admin/admin-ui";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import {
  createRoomClosureFn,
  deleteRoomClosureFn,
  type getBookableRoomAdminFn,
} from "./server-fns";

type ClosureRecord = NonNullable<
  Awaited<ReturnType<typeof getBookableRoomAdminFn>>
>["closures"][number];
type PanelNotice = { tone: "success" | "error"; message: string };

export function RoomClosuresPanel({
  roomId,
  closures,
  canAdd,
  canDelete,
  onChanged,
}: {
  roomId: string;
  closures: ClosureRecord[];
  canAdd: boolean;
  canDelete: boolean;
  onChanged: () => Promise<void>;
}) {
  const [notice, setNotice] = React.useState<PanelNotice | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [startsAt, setStartsAt] = React.useState("");
  const [endsAt, setEndsAt] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState<string | null>(null);

  function closeForm() {
    setAdding(false);
    setStartsAt("");
    setEndsAt("");
    setDescription("");
  }

  async function addClosure(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    if (!startsAt || !endsAt) {
      setNotice({ tone: "error", message: "Enter both the start and end of the closure." });
      return;
    }
    const startsAtIso = helsinkiLocalToIso(startsAt);
    const endsAtIso = helsinkiLocalToIso(endsAt);
    const startsDate = new Date(startsAtIso);
    const endsDate = new Date(endsAtIso);
    if (
      !startsAtIso ||
      !endsAtIso ||
      Number.isNaN(startsDate.getTime()) ||
      Number.isNaN(endsDate.getTime()) ||
      endsDate.getTime() <= startsDate.getTime()
    ) {
      setNotice({ tone: "error", message: "Closed until must be later than closed from." });
      return;
    }
    setBusy(true);
    try {
      const result = await createRoomClosureFn({
        data: {
          roomId,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          description,
        },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "room_not_found"
              ? "The room could not be found."
              : "Closed until must be later than closed from.",
        });
        return;
      }
      closeForm();
      await onChanged();
      setNotice({ tone: "success", message: "Closure added." });
    } catch {
      setNotice({ tone: "error", message: "Could not add the closure." });
    } finally {
      setBusy(false);
    }
  }

  async function removeClosure(closure: ClosureRecord) {
    setNotice(null);
    setDeleting(closure.id);
    try {
      const result = await deleteRoomClosureFn({ data: { closureId: closure.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "The closure could not be found." });
        return;
      }
      await onChanged();
      setNotice({ tone: "success", message: "Closure deleted." });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the closure." });
    } finally {
      setDeleting(null);
    }
  }

  return (
    <AdminSection
      tourId="booking-room-closures"
      icon={<CalendarDays className="h-4 w-4" />}
      title="Closures"
      description="Block dates when the room cannot be booked, such as holidays or renovations."
      actions={
        canAdd && !adding ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setAdding(true);
              setNotice(null);
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Add closure
          </Button>
        ) : null
      }
    >
      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      {adding ? (
        <form
          onSubmit={addClosure}
          className="mt-4 space-y-4 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
        >
          <h3 className="text-sm font-semibold text-stone-900">New closure</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="admin-label" htmlFor="closure-start">
              Closed from
              <DateTimePicker
                variant="admin"
                id="closure-start"
                value={startsAt}
                onChange={setStartsAt}
                required
              />
            </label>
            <label className="admin-label" htmlFor="closure-end">
              Closed until
              <DateTimePicker
                variant="admin"
                id="closure-end"
                value={endsAt}
                onChange={setEndsAt}
                required
              />
            </label>
          </div>
          <label className="admin-label" htmlFor="closure-description">
            Reason
            <Input
              id="closure-description"
              maxLength={255}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Holiday, renovation, or other reason"
            />
            <span className="admin-help">
              Optional. Helps other staff understand why the room is closed.
            </span>
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={closeForm}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Adding..." : "Add closure"}
            </Button>
          </div>
        </form>
      ) : null}

      <div className="mt-4">
        {closures.length === 0 ? (
          <AdminEmptyState
            icon={<CalendarDays className="h-5 w-5" />}
            title="No closures yet"
            description="Add a closure when the room is unavailable for a holiday, renovation, or other reason."
            action={
              canAdd && !adding ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add closure
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-left text-sm md:min-w-[620px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-4 py-3">
                    Closed
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Reason
                  </th>
                  {canDelete ? (
                    <th scope="col" className="px-4 py-3 text-right">
                      Actions
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {closures.map((closure) => (
                  <tr key={closure.id} className="hover:bg-stone-50/80">
                    <td className="px-4 py-3">
                      <p className="font-medium text-stone-900">
                        {formatAdminDateTime(closure.startsAt)}
                      </p>
                      <p className="text-xs text-stone-500">
                        until {formatAdminDateTime(closure.endsAt)}
                      </p>
                      {closure.description ? (
                        <p className="mt-1 text-xs text-stone-500 md:hidden">
                          {closure.description}
                        </p>
                      ) : null}
                    </td>
                    <td className="hidden px-4 py-3 text-stone-600 md:table-cell">
                      {closure.description || "-"}
                    </td>
                    {canDelete ? (
                      <td className="px-4 py-3">
                        <div className="flex justify-end">
                          <AdminDeleteAction
                            layout="inline"
                            label="Delete"
                            confirmLabel="Confirm"
                            prompt="Delete?"
                            disabled={deleting !== null}
                            onConfirm={() => removeClosure(closure)}
                          />
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminSection>
  );
}
