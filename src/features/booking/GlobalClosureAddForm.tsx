import * as React from "react";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import { createRoomClosureFn } from "./server-fns";

export function GlobalClosureAddForm({
  rooms,
  initialRoomId,
  onAdded,
  onCancel,
  onError,
}: {
  rooms: ReadonlyArray<{ id: string; nameSv: string }>;
  initialRoomId: string;
  onAdded: () => Promise<void>;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [roomId, setRoomId] = React.useState(initialRoomId);
  const [startsAt, setStartsAt] = React.useState("");
  const [endsAt, setEndsAt] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!roomId) {
      onError("Choose a room.");
      return;
    }
    if (!startsAt || !endsAt) {
      onError("Enter both the start and end of the closure.");
      return;
    }
    const startsAtIso = helsinkiLocalToIso(startsAt);
    const endsAtIso = helsinkiLocalToIso(endsAt);
    if (
      !startsAtIso ||
      !endsAtIso ||
      new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()
    ) {
      onError("Closed until must be later than closed from.");
      return;
    }
    setBusy(true);
    try {
      const result = await createRoomClosureFn({
        data: { roomId, startsAt: startsAtIso, endsAt: endsAtIso, description },
      });
      if (!result.ok) {
        onError(
          result.code === "room_not_found"
            ? "The room could not be found."
            : "Closed until must be later than closed from.",
        );
        return;
      }
      await onAdded();
    } catch {
      onError("Could not add the closure.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="admin-section space-y-4 p-5">
      <h2 className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("New closure")}
      </h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="admin-label" htmlFor="global-closure-room">
          {translateAdminPhrase("Room")}
          <select
            id="global-closure-room"
            className="admin-input"
            value={roomId}
            onChange={(event) => setRoomId(event.target.value)}
            required
          >
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.nameSv}
              </option>
            ))}
          </select>
        </label>
        <label className="admin-label" htmlFor="global-closure-start">
          Closed from
          <DateTimePicker
            variant="admin"
            id="global-closure-start"
            value={startsAt}
            onChange={setStartsAt}
            required
          />
        </label>
        <label className="admin-label" htmlFor="global-closure-end">
          Closed until
          <DateTimePicker
            variant="admin"
            id="global-closure-end"
            value={endsAt}
            onChange={setEndsAt}
            required
          />
        </label>
      </div>
      <label className="admin-label" htmlFor="global-closure-reason">
        Reason
        <Input
          id="global-closure-reason"
          maxLength={255}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Holiday, renovation, or other reason"
        />
      </label>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {translateAdminPhrase("Cancel")}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? translateAdminPhrase("Adding...") : translateAdminPhrase("Add closure")}
        </Button>
      </div>
    </form>
  );
}
