import { inArray, sql } from "drizzle-orm";
import {
  exportAlumniGdprData,
  type GdprAlumniEmailRecipientRow,
  type GdprAlumniSubmissionRow,
} from "@/features/alumni/gdpr";
import { exportAttendanceGdprData, type GdprAttendanceChangeRow } from "@/features/attendance/gdpr";
import { exportBillingGdprData, type GdprBillingInvoiceRow } from "@/features/billing/gdpr";
import { exportBookingGdprData, type GdprRoomBookingRow } from "@/features/booking/gdpr";
import { exportCtfGdprData, type GdprCtfGuessRow } from "@/features/ctf/gdpr";
import {
  exportEventGdprData,
  type GdprAuthoredEventRow,
  type GdprEventRegistrationRow,
} from "@/features/events/gdpr";
import { exportExpensesGdprData, type GdprExpenseClaimRow } from "@/features/expenses/gdpr";
import {
  exportFunctionariesGdprData,
  type GdprFunctionaryAssignmentRow,
} from "@/features/functionaries/gdpr";
import { exportPagesGdprData, type GdprAuthoredNewsRow } from "@/features/pages/gdpr";
import { exportPollsGdprData } from "@/features/polls/gdpr";
import { passkey, passkeyCredentials, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { chunkGdprValues, type GdprExportContext } from "@/platform/gdpr/types";
import { adminAuditLog } from "@/platform/permissions/schema";
import { memberProfiles, subscriptionPayments } from "../schema";
import { getAdminMemberDetail } from "./queries";

export interface GdprExportBundle {
  email: string;
  exportedAt: string;
  users: Array<{
    id: string;
    username: string | null;
    name: string;
    email: string;
    isActive: boolean;
    createdAt: Date;
  }>;
  profiles: Array<typeof memberProfiles.$inferSelect>;
  subscriptionPayments: Array<typeof subscriptionPayments.$inferSelect>;
  eventRegistrations: GdprEventRegistrationRow[];
  billingInvoices: GdprBillingInvoiceRow[];
  roomBookings: GdprRoomBookingRow[];
  expenseClaims: GdprExpenseClaimRow[];
  attendanceChanges: GdprAttendanceChangeRow[];
  pollVotesCount: number;
  functionaryAssignments: GdprFunctionaryAssignmentRow[];
  passkeys: Array<{
    id: string;
    name: string;
    algorithm: string;
    createdAt: Date;
    lastUsedAt: Date | null;
  }>;
  authoredEvents: GdprAuthoredEventRow[];
  authoredNews: GdprAuthoredNewsRow[];
  ctfGuesses: GdprCtfGuessRow[];
  alumniSubmissions: GdprAlumniSubmissionRow[];
  alumniEmailRecipients: GdprAlumniEmailRecipientRow[];
}

/**
 * Case-insensitive GDPR access export matching Django `members/gdpr.py::gdpr_export`
 * across all user-linked tables (never exposing password hashes, TOTP secrets, or raw keys).
 */
export async function exportGdprDataByEmail(
  env: PlatformEnv,
  rawEmail: string,
): Promise<GdprExportBundle> {
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const db = createDb(env.DB);

  const matchedUsers = await db
    .select({
      id: user.id,
      username: user.username,
      name: user.name,
      email: user.email,
      isActive: user.isActive,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(sql`LOWER(${user.email}) = ${normalizedEmail}`);

  const userIds = matchedUsers.map((u) => u.id);
  const userIdChunks = chunkGdprValues(userIds, 50);
  const ctx: GdprExportContext = {
    env,
    db,
    subject: {
      normalizedEmail,
      userIds,
      userIdSet: new Set(userIds),
    },
  };

  const [
    profiles,
    payments,
    legacyPasskeys,
    pluginPasskeys,
    eventData,
    roomBookings,
    expenseClaims,
    attendanceChanges,
    pollsData,
    functionaryAssignments,
    authoredNews,
    ctfGuesses,
    alumniData,
  ] = await Promise.all([
    Promise.all(
      userIdChunks.map((chunk) =>
        db.select().from(memberProfiles).where(inArray(memberProfiles.userId, chunk)),
      ),
    ).then((rows) => rows.flat()),
    Promise.all(
      userIdChunks.map((chunk) =>
        db.select().from(subscriptionPayments).where(inArray(subscriptionPayments.userId, chunk)),
      ),
    ).then((rows) => rows.flat()),
    Promise.all(
      userIdChunks.map((chunk) =>
        db
          .select({
            id: passkeyCredentials.id,
            name: passkeyCredentials.name,
            algorithm: passkeyCredentials.algorithm,
            createdAt: passkeyCredentials.createdAt,
            lastUsedAt: passkeyCredentials.lastUsedAt,
          })
          .from(passkeyCredentials)
          .where(inArray(passkeyCredentials.userId, chunk)),
      ),
    ).then((rows) => rows.flat()),
    Promise.all(
      userIdChunks.map((chunk) =>
        db
          .select({
            id: passkey.id,
            name: passkey.name,
            createdAt: passkey.createdAt,
            lastUsedAt: passkey.lastUsedAt,
          })
          .from(passkey)
          .where(inArray(passkey.userId, chunk)),
      ),
    ).then((rows) => rows.flat()),
    exportEventGdprData(ctx),
    exportBookingGdprData(ctx),
    exportExpensesGdprData(ctx),
    exportAttendanceGdprData(ctx),
    exportPollsGdprData(ctx),
    exportFunctionariesGdprData(ctx),
    exportPagesGdprData(ctx),
    exportCtfGdprData(ctx),
    exportAlumniGdprData(ctx),
  ]);

  const attendeeIds = eventData.eventRegistrations.map((r) => r.id);
  const billingInvoices = await exportBillingGdprData(ctx, attendeeIds);

  const passkeys = [
    ...legacyPasskeys,
    ...pluginPasskeys.map((row) => ({
      id: row.id,
      name: row.name ?? "Passkey",
      algorithm: "ES256",
      createdAt: row.createdAt ?? new Date(0),
      lastUsedAt: row.lastUsedAt,
    })),
  ];

  return {
    email: normalizedEmail,
    exportedAt: new Date().toISOString(),
    users: matchedUsers,
    profiles,
    subscriptionPayments: payments,
    eventRegistrations: eventData.eventRegistrations,
    billingInvoices,
    roomBookings,
    expenseClaims,
    attendanceChanges,
    pollVotesCount: pollsData.pollVotesCount,
    functionaryAssignments,
    passkeys,
    authoredEvents: eventData.authoredEvents,
    authoredNews,
    ctfGuesses,
    alumniSubmissions: alumniData.alumniSubmissions,
    alumniEmailRecipients: alumniData.alumniEmailRecipients,
  };
}

export async function exportMemberGdprAdmin(
  env: PlatformEnv,
  actorUserId: string,
  memberUserId: string,
  prefetchedEmail?: string,
) {
  let email = prefetchedEmail;
  if (email === undefined) {
    const detail = await getAdminMemberDetail(env, memberUserId);
    if (!detail) return null;
    email = detail.email;
  }
  const payload = await exportGdprDataByEmail(env, email);
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.export",
    targetType: "member",
    targetId: memberUserId,
    summary: "Generated GDPR data export for member",
    detailsJson: JSON.stringify({ exportedAt: payload.exportedAt }),
    createdAt: new Date(),
  });
  return payload;
}

export async function exportGdprDataByEmailAdmin(
  env: PlatformEnv,
  actorUserId: string,
  email: string,
) {
  const payload = await exportGdprDataByEmail(env, email);
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.export_by_email",
    targetType: "gdpr_email",
    targetId: "email-lookup",
    summary: "Generated GDPR data export by email lookup",
    detailsJson: JSON.stringify({
      exportedAt: payload.exportedAt,
      usersFound: payload.users.length,
      eventRegistrationsFound: payload.eventRegistrations.length,
      roomBookingsFound: payload.roomBookings.length,
      alumniSubmissionsFound: payload.alumniSubmissions.length,
    }),
    createdAt: new Date(),
  });
  return payload;
}
