import { eq, or } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { getFeatureFlags } from "@/platform/features";
import {
  buildOutboxInsertStmt,
  deleteOutboxEntry,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { eventAttendees } from "../schema";
import { eventRequiresAuthForManagement, getManagedRegistration } from "./management";
import { notifyEventRoomInvalidated } from "./reconciliation";
import { getEventSlugById, isForeignKeyConstraintError, purgeEventPublicCache } from "./shared";

export async function cancelManagedRegistration(
  env: PlatformEnv,
  slug: string,
  token: string,
  now = new Date(),
  options?: { isAuthenticated?: boolean },
): Promise<
  | { ok: true }
  | {
      ok: false;
      code: "auth_required" | "invalid_or_expired" | "cancel_closed" | "invoiced_cannot_cancel";
    }
> {
  if (!getFeatureFlags(env).events) return { ok: false, code: "invalid_or_expired" };
  if (
    options?.isAuthenticated === false &&
    (await eventRequiresAuthForManagement(env, slug, now))
  ) {
    return { ok: false, code: "auth_required" };
  }
  const state = await getManagedRegistration(env, slug, token, now, options);
  if (!state) {
    return { ok: false, code: "invalid_or_expired" };
  }
  if (state.hasInvoice) {
    return { ok: false, code: "invoiced_cannot_cancel" };
  }
  if (!state.canCancel) {
    return { ok: false, code: "cancel_closed" };
  }

  const db = createDb(env.DB);
  const storageEventId = state.event.parentEventId ?? state.event.id;
  const droppedAttendeeNrs = [
    state.attendee.attendeeNr,
    ...(state.avec ? [state.avec.attendeeNr] : []),
  ];
  const reconcileEntry = prepareOutboxEntry(
    {
      type: "event.reconcile_room",
      storageEventId,
      dropAttendeeNrs: droppedAttendeeNrs,
    },
    { now },
  );

  let deletedRows: Array<{ id: string; email: string }>;
  try {
    const [deleted] = await db.batch([
      db
        .delete(eventAttendees)
        .where(
          or(
            eq(eventAttendees.id, state.attendee.id),
            eq(eventAttendees.avecForId, state.attendee.id),
          ),
        )
        .returning({ id: eventAttendees.id, email: eventAttendees.email }),
      buildOutboxInsertStmt(db, reconcileEntry),
    ]);
    deletedRows = deleted;
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "invoiced_cannot_cancel" };
    }
    throw error;
  }

  if (deletedRows.length === 0) {
    await deleteOutboxEntry(env, reconcileEntry.id).catch(() => undefined);
    return { ok: false, code: "invalid_or_expired" };
  }

  try {
    const roomStub = env.EVENT_ROOM.getByName(storageEventId);
    await roomStub.releaseClaimedEmail(
      deletedRows.map((row) => row.email),
      deletedRows.length,
      state.event.parentEventId ? state.event.id : null,
    );
    await deleteOutboxEntry(env, reconcileEntry.id).catch(() => undefined);
  } catch (releaseError) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "registration.cancel_do_release_failed",
        storageEventId,
        attendeeId: state.attendee.id,
        error: releaseError instanceof Error ? releaseError.message : String(releaseError),
      }),
    );
    await dispatchOutboxEntriesFastPath(env, [reconcileEntry], { now });
  }

  const parentSlug = state.event.parentEventId
    ? await getEventSlugById(env, state.event.parentEventId)
    : null;
  await purgeEventPublicCache(env, [slug, parentSlug]);
  await notifyEventRoomInvalidated(env, storageEventId, [slug, parentSlug]);
  return { ok: true };
}
