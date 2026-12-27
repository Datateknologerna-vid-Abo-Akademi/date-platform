import { eq, or } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isForeignKeyConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { getFeatureFlags } from "@/platform/features-server";
import { eventAttendees } from "../schema";
import { eventRequiresAuthForManagement, getManagedRegistration } from "./management";
import {
  captureReserveWaitlistSnapshot,
  notifyPromotedReserveAttendeesBestEffort,
} from "./reserve-promotion";
import { getEventSlugById, notifyEventRoomInvalidated, purgeEventPublicCache } from "./shared";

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
  const reserveSnapshot = await captureReserveWaitlistSnapshot(env, storageEventId, now);

  let deletedRows: Array<{ id: string; email: string }>;
  try {
    deletedRows = await db
      .delete(eventAttendees)
      .where(
        or(
          eq(eventAttendees.id, state.attendee.id),
          eq(eventAttendees.avecForId, state.attendee.id),
        ),
      )
      .returning({ id: eventAttendees.id, email: eventAttendees.email });
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "invoiced_cannot_cancel" };
    }
    throw error;
  }

  if (deletedRows.length === 0) {
    return { ok: false, code: "invalid_or_expired" };
  }

  const parentSlug = state.event.parentEventId
    ? await getEventSlugById(env, state.event.parentEventId)
    : null;
  await notifyPromotedReserveAttendeesBestEffort(env, reserveSnapshot, { now });
  await purgeEventPublicCache(env, [slug, parentSlug], false);
  await notifyEventRoomInvalidated(env, storageEventId, [slug, parentSlug]);
  return { ok: true };
}
