import { and, count, eq, inArray, or, sql } from "drizzle-orm";
import { eraseAgentAccessGdprData } from "@/features/agentaccess/gdpr";
import { anonymizeAlumniGdprData } from "@/features/alumni/gdpr";
import { anonymizeBookingGdprData } from "@/features/booking/gdpr";
import { eraseCtfGdprData } from "@/features/ctf/gdpr";
import { anonymizeEventGdprData } from "@/features/events/gdpr";
import { anonymizeFeedbackGdprData } from "@/features/feedback/gdpr";
import { anonymizeFunctionariesGdprData } from "@/features/functionaries/gdpr";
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
  buildAnonymizedEmail,
  chunkGdprValues,
  type GdprErasureContext,
} from "@/platform/gdpr/types";
import { purgeOutboxEntriesForEmail } from "@/platform/jobs/outbox";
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
  const userIdChunks = chunkGdprValues(userIds, 50);

  let passkeysRevoked = 0;
  if (userIdChunks.length > 0) {
    const counts = await Promise.all(
      userIdChunks.map(async (chunk) => {
        const [legacyPasskeyCount, pluginPasskeyCount] = await db.batch([
          db
            .select({ total: count() })
            .from(passkeyCredentials)
            .where(inArray(passkeyCredentials.userId, chunk)),
          db.select({ total: count() }).from(passkey).where(inArray(passkey.userId, chunk)),
        ]);
        return (
          Number(legacyPasskeyCount[0]?.total ?? 0) + Number(pluginPasskeyCount[0]?.total ?? 0)
        );
      }),
    );
    passkeysRevoked = counts.reduce((sum, n) => sum + n, 0);
  }

  const now = new Date();

  if (options.dryRun) {
    const dryRunCtx: GdprErasureContext = {
      env,
      db,
      normalizedEmail,
      userIds,
      dryRun: true,
      now,
      anonymizedEmail: buildAnonymizedEmail,
    };
    const [eventDryRun, bookingDryRun] = await Promise.all([
      anonymizeEventGdprData(dryRunCtx),
      anonymizeBookingGdprData(dryRunCtx),
    ]);
    return {
      email: normalizedEmail,
      dryRun: true,
      usersAffected: matchedUsers.length,
      eventRegistrationsAffected: eventDryRun.affectedCount,
      roomBookingsAffected: bookingDryRun.affectedCount,
      passkeysRevoked,
    };
  }

  const anonymizedUserIds: string[] = [];

  for (const matchedUser of matchedUsers) {
    const anonEmail = buildAnonymizedEmail(matchedUser.id);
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
    ]);
  }

  const verificationIdChunks = chunkGdprValues(anonymizedUserIds, 15);
  if (verificationIdChunks.length === 0) {
    await db
      .delete(verification)
      .where(sql`LOWER(${verification.identifier}) = ${normalizedEmail}`);
  } else {
    await db
      .delete(verification)
      .where(sql`LOWER(${verification.identifier}) = ${normalizedEmail}`);
    for (const chunk of verificationIdChunks) {
      await db.delete(verification).where(
        or(
          inArray(verification.value, chunk),
          inArray(
            verification.identifier,
            chunk.flatMap((id) => [`email-change:${id}`, `session_amr:${id}`]),
          ),
        ),
      );
    }
  }

  const erasureCtx: GdprErasureContext = {
    env,
    db,
    normalizedEmail,
    userIds: anonymizedUserIds,
    dryRun: false,
    now,
    anonymizedEmail: buildAnonymizedEmail,
  };

  await eraseAgentAccessGdprData(erasureCtx);
  await anonymizeFunctionariesGdprData(erasureCtx);
  await eraseCtfGdprData(erasureCtx);
  await anonymizeAlumniGdprData(erasureCtx);
  await anonymizeFeedbackGdprData(erasureCtx);
  const bookingResult = await anonymizeBookingGdprData(erasureCtx);
  const eventResult = await anonymizeEventGdprData(erasureCtx);

  await purgeOutboxEntriesForEmail(env, normalizedEmail);

  return {
    email: normalizedEmail,
    dryRun: false,
    usersAffected: anonymizedUserIds.length,
    eventRegistrationsAffected: eventResult.affectedCount,
    roomBookingsAffected: bookingResult.affectedCount,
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
