import { and, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { agentAccessTokens, agentHandleMappings } from "@/features/agentaccess/schema";
import {
  alumniEmailRecipients,
  alumniSubmissions,
  alumniUpdateTokens,
} from "@/features/alumni/schema";
import { roomBookings } from "@/features/booking/schema";
import { ctfGuesses } from "@/features/ctf/schema";
import { eventAttendees } from "@/features/events/schema";
import { syncEventRoomWithD1 } from "@/features/events/service";
import { feedbackSubmissions } from "@/features/feedback/schema";
import { functionaryAssignments } from "@/features/functionaries/schema";
import {
  account,
  authBackupCodes,
  passkey,
  passkeyCredentials,
  session,
  twoFactor,
  user,
  verification,
} from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  buildOutboxInsertStmt,
  deleteOutboxEntry,
  dispatchOutboxEntriesFastPath,
  type PreparedOutboxEntry,
  prepareOutboxEntry,
  purgeOutboxEntriesForEmail,
} from "@/platform/jobs/outbox";
import { adminAuditLog, memberPermissions, staffGroupMembers } from "@/platform/permissions/schema";
import { PermissionGuardError } from "@/platform/permissions/service";
import { memberProfiles } from "../schema";
import { getAdminMemberDetail } from "./queries";

export interface GdprErasureResult {
  email: string;
  dryRun: boolean;
  usersAffected: number;
  eventRegistrationsAffected: number;
  roomBookingsAffected: number;
  passkeysRevoked: number;
}

/**
 * Case-insensitive GDPR erasure/anonymization matching Django `members/gdpr.py::gdpr_delete`
 * with mandatory `dryRun` support so operators can inspect impact before mutating data.
 * Revokes all sessions, TOTP devices, passkeys, and backup codes while preserving
 * historical accounting counts and room occupancy.
 */
export async function anonymizeGdprDataByEmail(
  env: PlatformEnv,
  rawEmail: string,
  options: { dryRun: boolean },
): Promise<GdprErasureResult> {
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const db = createDb(env.DB);

  const matchedUsers = await db
    .select({ id: user.id })
    .from(user)
    .where(sql`LOWER(${user.email}) = ${normalizedEmail}`);

  const userIds = matchedUsers.map((u) => u.id);

  let eventRegistrations: Array<{ id: string; eventId: string }>;
  let bookings: Array<{ id: string }>;
  let passkeysRevoked = 0;

  if (userIds.length > 0) {
    const [regRows, bookingRows, legacyPasskeyCount, pluginPasskeyCount] = await db.batch([
      db
        .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
        .from(eventAttendees)
        .where(
          or(
            inArray(eventAttendees.userId, userIds),
            sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
          ),
        ),
      db
        .select({ id: roomBookings.id })
        .from(roomBookings)
        .where(
          or(
            inArray(roomBookings.authorId, userIds),
            sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`,
          ),
        ),
      db
        .select({ total: count() })
        .from(passkeyCredentials)
        .where(inArray(passkeyCredentials.userId, userIds)),
      db.select({ total: count() }).from(passkey).where(inArray(passkey.userId, userIds)),
    ]);
    eventRegistrations = regRows;
    bookings = bookingRows;
    passkeysRevoked =
      Number(legacyPasskeyCount[0]?.total ?? 0) + Number(pluginPasskeyCount[0]?.total ?? 0);
  } else {
    const [regRows, bookingRows] = await db.batch([
      db
        .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
        .from(eventAttendees)
        .where(sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`),
      db
        .select({ id: roomBookings.id })
        .from(roomBookings)
        .where(sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`),
    ]);
    eventRegistrations = regRows;
    bookings = bookingRows;
  }

  if (options.dryRun) {
    return {
      email: normalizedEmail,
      dryRun: true,
      usersAffected: matchedUsers.length,
      eventRegistrationsAffected: eventRegistrations.length,
      roomBookingsAffected: bookings.length,
      passkeysRevoked,
    };
  }

  const now = new Date();
  const anonymizedUserIds: string[] = [];

  for (const matchedUser of matchedUsers) {
    const anonEmail = `deleted-${matchedUser.id}@anonymized.invalid`;
    const updated = await db
      .update(user)
      .set({
        name: "Deleted User",
        email: anonEmail,
        emailVerified: false,
        image: null,
        username: null,
        displayUsername: null,
        isActive: false,
        isSuperuser: false,
        twoFactorEnabled: false,
        updatedAt: now,
      })
      .where(
        and(
          eq(user.id, matchedUser.id),
          sql`(${user.isSuperuser} = 0 OR ${user.isActive} = 0 OR (SELECT COUNT(*) FROM ${user} AS u2 WHERE u2.is_superuser = 1 AND u2.is_active = 1 AND u2.id != ${user.id}) > 0)`,
        ),
      )
      .returning({ id: user.id });

    if (updated.length === 0) {
      const stillExists = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, matchedUser.id))
        .limit(1);
      if (stillExists.length > 0) {
        throw new PermissionGuardError(
          "last_superuser",
          "The last active superuser cannot be demoted or deactivated.",
        );
      }
      continue;
    }

    anonymizedUserIds.push(matchedUser.id);

    await db.batch([
      db
        .update(memberProfiles)
        .set({
          firstName: "Deleted",
          lastName: "User",
          phone: "",
          address: "",
          postalCode: "",
          city: "",
          country: "",
          yearOfAdmission: null,
          gdprAnonymizedAt: now,
          updatedAt: now,
        })
        .where(eq(memberProfiles.userId, matchedUser.id)),
      db.delete(session).where(eq(session.userId, matchedUser.id)),
      db.delete(account).where(eq(account.userId, matchedUser.id)),
      db.delete(twoFactor).where(eq(twoFactor.userId, matchedUser.id)),
      db.delete(passkeyCredentials).where(eq(passkeyCredentials.userId, matchedUser.id)),
      db.delete(passkey).where(eq(passkey.userId, matchedUser.id)),
      db.delete(authBackupCodes).where(eq(authBackupCodes.userId, matchedUser.id)),
      db.delete(staffGroupMembers).where(eq(staffGroupMembers.userId, matchedUser.id)),
      db.delete(memberPermissions).where(eq(memberPermissions.userId, matchedUser.id)),
      db
        .update(agentAccessTokens)
        .set({ revokedAt: now })
        .where(
          and(eq(agentAccessTokens.userId, matchedUser.id), isNull(agentAccessTokens.revokedAt)),
        ),
      db
        .delete(agentHandleMappings)
        .where(
          or(
            eq(agentHandleMappings.userId, matchedUser.id),
            eq(agentHandleMappings.targetId, matchedUser.id),
          ),
        ),
      db
        .update(functionaryAssignments)
        .set({ displayName: "Deleted member" })
        .where(eq(functionaryAssignments.userId, matchedUser.id)),
      db.delete(ctfGuesses).where(eq(ctfGuesses.userId, matchedUser.id)),
    ]);
  }

  await db.batch([
    db
      .update(alumniSubmissions)
      .set({
        email: sql`'deleted-' || ${alumniSubmissions.id} || '@anonymized.invalid'`,
        fullName: "Deleted User",
        graduationYear: null,
        payloadJson: "{}",
      })
      .where(sql`LOWER(${alumniSubmissions.email}) = ${normalizedEmail}`),
    db
      .delete(alumniUpdateTokens)
      .where(sql`LOWER(${alumniUpdateTokens.email}) = ${normalizedEmail}`),
    db
      .delete(alumniEmailRecipients)
      .where(sql`LOWER(${alumniEmailRecipients.email}) = ${normalizedEmail}`),
    db
      .update(feedbackSubmissions)
      .set({ email: null })
      .where(sql`LOWER(${feedbackSubmissions.email}) = ${normalizedEmail}`),
    db.delete(verification).where(
      anonymizedUserIds.length > 0
        ? or(
            sql`LOWER(${verification.identifier}) = ${normalizedEmail}`,
            inArray(verification.value, anonymizedUserIds),
            inArray(
              verification.identifier,
              anonymizedUserIds.flatMap((id) => [`email-change:${id}`, `session_amr:${id}`]),
            ),
          )
        : sql`LOWER(${verification.identifier}) = ${normalizedEmail}`,
    ),
  ]);

  for (let i = 0; i < bookings.length; i += 25) {
    const chunk = bookings.slice(i, i + 25);
    const stmts = chunk.map((booking) =>
      db
        .update(roomBookings)
        .set({
          authorId: null,
          title: "Deleted booking",
          purpose: "",
          cancelCodeHash: null,
          bookerName: "Deleted User",
          bookerEmail: `deleted-${booking.id}@anonymized.invalid`,
        })
        .where(eq(roomBookings.id, booking.id)),
    );
    if (stmts[0]) {
      await db.batch([stmts[0], ...stmts.slice(1)]);
    }
  }

  const sortedEventRegistrations = [...eventRegistrations].sort((a, b) =>
    a.eventId.localeCompare(b.eventId),
  );
  const reconcileEntriesByEventId = new Map<string, PreparedOutboxEntry[]>();

  for (let i = 0; i < sortedEventRegistrations.length; i += 25) {
    const chunk = sortedEventRegistrations.slice(i, i + 25);
    const stmts = chunk.map((reg) =>
      db
        .update(eventAttendees)
        .set({
          userId: null,
          email: `deleted-${reg.id}@anonymized.invalid`,
          firstName: "Anonym",
          lastName: "",
          anonymous: true,
          idempotencyKeyHash: null,
          preferencesJson: "{}",
          updatedAt: now,
        })
        .where(and(eq(eventAttendees.id, reg.id), eq(eventAttendees.eventId, reg.eventId))),
    );
    const chunkEventIds = Array.from(new Set(chunk.map((reg) => reg.eventId)));
    const chunkReconcileEntries = chunkEventIds.map((storageEventId) =>
      prepareOutboxEntry(
        {
          type: "event.reconcile_room",
          storageEventId,
        },
        { now },
      ),
    );
    const chunkReconcileStmts = chunkReconcileEntries.map((entry) =>
      buildOutboxInsertStmt(db, entry),
    );
    const batchStmts = [...stmts, ...chunkReconcileStmts];
    if (batchStmts[0]) {
      await db.batch([batchStmts[0], ...batchStmts.slice(1)]);
    }
    for (const entry of chunkReconcileEntries) {
      if (entry.job.type !== "event.reconcile_room") continue;
      const existing = reconcileEntriesByEventId.get(entry.job.storageEventId) ?? [];
      existing.push(entry);
      reconcileEntriesByEventId.set(entry.job.storageEventId, existing);
    }
  }

  await purgeOutboxEntriesForEmail(env, normalizedEmail);

  // Immediately reconcile affected EventRegistrationRoom Durable Objects so erased
  // emails are removed from DO SQLite `claimed_emails`; any failed reconcile stays
  // durable in `job_outbox` for automatic queue/cron recovery.
  for (const [storageEventId, entries] of reconcileEntriesByEventId) {
    const synced = await syncEventRoomWithD1(env, storageEventId, {
      scheduleFallbackOnError: false,
      notifyInvalidate: true,
    });
    if (synced) {
      for (const entry of entries) {
        await deleteOutboxEntry(env, entry.id).catch(() => undefined);
      }
    } else {
      const [primaryEntry, ...duplicateEntries] = entries;
      if (primaryEntry) {
        await dispatchOutboxEntriesFastPath(env, [primaryEntry], { now });
      }
      for (const duplicate of duplicateEntries) {
        await deleteOutboxEntry(env, duplicate.id).catch(() => undefined);
      }
    }
  }

  return {
    email: normalizedEmail,
    dryRun: false,
    usersAffected: anonymizedUserIds.length,
    eventRegistrationsAffected: eventRegistrations.length,
    roomBookingsAffected: bookings.length,
    passkeysRevoked,
  };
}

export async function eraseMemberGdprAdmin(
  env: PlatformEnv,
  actorUserId: string,
  memberUserId: string,
  prefetchedEmail?: string,
) {
  let email = prefetchedEmail;
  if (email === undefined) {
    const detail = await getAdminMemberDetail(env, memberUserId);
    if (!detail) return { ok: false as const, code: "not_found" as const };
    email = detail.email;
  }
  let summary: GdprErasureResult;
  try {
    summary = await anonymizeGdprDataByEmail(env, email, { dryRun: false });
  } catch (error) {
    if (error instanceof PermissionGuardError && error.code === "last_superuser") {
      return { ok: false as const, code: "last_superuser" as const };
    }
    throw error;
  }
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.erase",
    targetType: "member",
    targetId: memberUserId,
    summary: "Anonymized and erased personal data for member under GDPR",
    detailsJson: JSON.stringify({
      usersAffected: summary.usersAffected,
      eventRegistrationsAffected: summary.eventRegistrationsAffected,
      roomBookingsAffected: summary.roomBookingsAffected,
      passkeysRevoked: summary.passkeysRevoked,
    }),
    createdAt: new Date(),
  });
  return { ok: true as const, summary };
}

export async function eraseGdprDataByEmailAdmin(
  env: PlatformEnv,
  actorUserId: string,
  email: string,
) {
  let summary: GdprErasureResult;
  try {
    summary = await anonymizeGdprDataByEmail(env, email, { dryRun: false });
  } catch (error) {
    if (error instanceof PermissionGuardError && error.code === "last_superuser") {
      return { ok: false as const, code: "last_superuser" as const };
    }
    throw error;
  }
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.erase_by_email",
    targetType: "gdpr_email",
    targetId: "email-lookup",
    summary: "Anonymized and erased personal data by email lookup under GDPR",
    detailsJson: JSON.stringify({
      usersAffected: summary.usersAffected,
      eventRegistrationsAffected: summary.eventRegistrationsAffected,
      roomBookingsAffected: summary.roomBookingsAffected,
      passkeysRevoked: summary.passkeysRevoked,
    }),
    createdAt: new Date(),
  });
  return { ok: true as const, summary };
}
