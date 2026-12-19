import { inArray, or, sql } from "drizzle-orm";
import { alumniEmailRecipients, alumniSubmissions } from "@/features/alumni/schema";
import { attendanceChanges } from "@/features/attendance/schema";
import { eventInvoices } from "@/features/billing/schema";
import { roomBookings } from "@/features/booking/schema";
import { ctfGuesses } from "@/features/ctf/schema";
import { eventAttendees, events } from "@/features/events/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { functionaryAssignments } from "@/features/functionaries/schema";
import { newsPosts } from "@/features/pages/schema";
import { pollVotes } from "@/features/polls/schema";
import { passkey, passkeyCredentials, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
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
  eventRegistrations: Array<{
    id: string;
    eventId: string;
    email: string;
    firstName: string;
    lastName: string;
    attendeeNr: number;
    preferencesJson: string;
    createdAt: Date;
  }>;
  billingInvoices: Array<{
    id: string;
    attendeeId: string;
    invoiceNumber: string;
    referenceNumber: string;
    amountCents: number;
    currency: string;
    dueDate: Date;
  }>;
  roomBookings: Array<{
    id: string;
    roomId: string;
    title: string;
    bookerName: string;
    bookerEmail: string;
    startsAt: Date;
    endsAt: Date;
  }>;
  expenseClaims: Array<{
    id: string;
    recipientName: string;
    amountCents: number;
    status: string;
    createdAt: Date;
  }>;
  attendanceChanges: Array<{
    id: string;
    eventId: string;
    changeType: number;
    timestamp: Date;
  }>;
  pollVotesCount: number;
  functionaryAssignments: Array<{
    id: string;
    roleId: string;
    year: number;
  }>;
  passkeys: Array<{
    id: string;
    name: string;
    algorithm: string;
    createdAt: Date;
    lastUsedAt: Date | null;
  }>;
  authoredEvents: Array<{
    id: string;
    slug: string;
    titleSv: string;
    eventDateStart: Date;
  }>;
  authoredNews: Array<{
    id: string;
    slug: string;
    titleSv: string;
    publishedAt: Date | null;
    createdAt: Date;
  }>;
  ctfGuesses: Array<{
    id: string;
    ctfId: string;
    flagId: string;
    guess: string;
    correct: boolean;
    createdAt: Date;
  }>;
  alumniSubmissions: Array<{
    id: string;
    email: string;
    fullName: string;
    graduationYear: number | null;
    operation: string;
    payloadJson: string;
    createdAt: Date;
  }>;
  alumniEmailRecipients: Array<{
    id: string;
    email: string;
  }>;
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

  const [profiles, payments, registrations, bookingsByEmail] = await Promise.all([
    userIds.length > 0
      ? db.select().from(memberProfiles).where(inArray(memberProfiles.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db.select().from(subscriptionPayments).where(inArray(subscriptionPayments.userId, userIds))
      : Promise.resolve([]),
    db
      .select({
        id: eventAttendees.id,
        eventId: eventAttendees.eventId,
        email: eventAttendees.email,
        firstName: eventAttendees.firstName,
        lastName: eventAttendees.lastName,
        attendeeNr: eventAttendees.attendeeNr,
        preferencesJson: eventAttendees.preferencesJson,
        createdAt: eventAttendees.createdAt,
      })
      .from(eventAttendees)
      .where(
        userIds.length > 0
          ? or(
              inArray(eventAttendees.userId, userIds),
              sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
            )
          : sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
      ),
    db
      .select({
        id: roomBookings.id,
        roomId: roomBookings.roomId,
        title: roomBookings.title,
        bookerName: roomBookings.bookerName,
        bookerEmail: roomBookings.bookerEmail,
        startsAt: roomBookings.startsAt,
        endsAt: roomBookings.endsAt,
      })
      .from(roomBookings)
      .where(sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`),
  ]);

  const attendeeIds = registrations.map((r) => r.id);

  const loadInvoicesChunked = async () => {
    if (attendeeIds.length === 0) return [];
    const chunks = Array.from({ length: Math.ceil(attendeeIds.length / 50) }, (_, index) =>
      attendeeIds.slice(index * 50, index * 50 + 50),
    );
    const chunkResults = await Promise.all(
      chunks.map((chunk) =>
        db
          .select({
            id: eventInvoices.id,
            attendeeId: eventInvoices.attendeeId,
            invoiceNumber: eventInvoices.invoiceNumber,
            referenceNumber: eventInvoices.referenceNumber,
            amountCents: eventInvoices.amountCents,
            currency: eventInvoices.currency,
            dueDate: eventInvoices.dueDate,
          })
          .from(eventInvoices)
          .where(inArray(eventInvoices.attendeeId, chunk)),
      ),
    );
    return chunkResults.flat();
  };

  const [
    invoices,
    bookingsByAuthor,
    expenses,
    attendance,
    votes,
    funcRows,
    legacyPasskeys,
    pluginPasskeys,
    authoredEvents,
    authoredNews,
    ctfGuessRows,
    alumniSubmissionRows,
    alumniRecipientRows,
  ] = await Promise.all([
    attendeeIds.length > 0 ? loadInvoicesChunked() : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: roomBookings.id,
            roomId: roomBookings.roomId,
            title: roomBookings.title,
            bookerName: roomBookings.bookerName,
            bookerEmail: roomBookings.bookerEmail,
            startsAt: roomBookings.startsAt,
            endsAt: roomBookings.endsAt,
          })
          .from(roomBookings)
          .where(inArray(roomBookings.authorId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: expenseClaims.id,
            recipientName: expenseClaims.recipientName,
            amountCents: expenseClaims.amountCents,
            status: expenseClaims.status,
            createdAt: expenseClaims.createdAt,
          })
          .from(expenseClaims)
          .where(inArray(expenseClaims.submittedById, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: attendanceChanges.id,
            eventId: attendanceChanges.eventId,
            changeType: attendanceChanges.changeType,
            timestamp: attendanceChanges.timestamp,
          })
          .from(attendanceChanges)
          .where(inArray(attendanceChanges.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db.select({ id: pollVotes.id }).from(pollVotes).where(inArray(pollVotes.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: functionaryAssignments.id,
            roleId: functionaryAssignments.roleId,
            year: functionaryAssignments.year,
          })
          .from(functionaryAssignments)
          .where(inArray(functionaryAssignments.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: passkeyCredentials.id,
            name: passkeyCredentials.name,
            algorithm: passkeyCredentials.algorithm,
            createdAt: passkeyCredentials.createdAt,
            lastUsedAt: passkeyCredentials.lastUsedAt,
          })
          .from(passkeyCredentials)
          .where(inArray(passkeyCredentials.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: passkey.id,
            name: passkey.name,
            createdAt: passkey.createdAt,
            lastUsedAt: passkey.lastUsedAt,
          })
          .from(passkey)
          .where(inArray(passkey.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: events.id,
            slug: events.slug,
            titleSv: events.titleSv,
            eventDateStart: events.eventDateStart,
          })
          .from(events)
          .where(inArray(events.authorId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: newsPosts.id,
            slug: newsPosts.slug,
            titleSv: newsPosts.titleSv,
            publishedAt: newsPosts.publishedAt,
            createdAt: newsPosts.createdAt,
          })
          .from(newsPosts)
          .where(inArray(newsPosts.authorId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: ctfGuesses.id,
            ctfId: ctfGuesses.ctfId,
            flagId: ctfGuesses.flagId,
            guess: ctfGuesses.guess,
            correct: ctfGuesses.correct,
            createdAt: ctfGuesses.createdAt,
          })
          .from(ctfGuesses)
          .where(inArray(ctfGuesses.userId, userIds))
      : Promise.resolve([]),
    db
      .select({
        id: alumniSubmissions.id,
        email: alumniSubmissions.email,
        fullName: alumniSubmissions.fullName,
        graduationYear: alumniSubmissions.graduationYear,
        operation: alumniSubmissions.operation,
        payloadJson: alumniSubmissions.payloadJson,
        createdAt: alumniSubmissions.createdAt,
      })
      .from(alumniSubmissions)
      .where(sql`LOWER(${alumniSubmissions.email}) = ${normalizedEmail}`),
    db
      .select({
        id: alumniEmailRecipients.id,
        email: alumniEmailRecipients.email,
      })
      .from(alumniEmailRecipients)
      .where(sql`LOWER(${alumniEmailRecipients.email}) = ${normalizedEmail}`),
  ]);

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

  const bookingMap = new Map<string, (typeof bookingsByEmail)[number]>();
  for (const b of [...bookingsByEmail, ...bookingsByAuthor]) {
    bookingMap.set(b.id, b);
  }

  return {
    email: normalizedEmail,
    exportedAt: new Date().toISOString(),
    users: matchedUsers,
    profiles,
    subscriptionPayments: payments,
    eventRegistrations: registrations,
    billingInvoices: invoices,
    roomBookings: Array.from(bookingMap.values()),
    expenseClaims: expenses,
    attendanceChanges: attendance,
    pollVotesCount: votes.length,
    functionaryAssignments: funcRows,
    passkeys,
    authoredEvents,
    authoredNews,
    ctfGuesses: ctfGuessRows,
    alumniSubmissions: alumniSubmissionRows,
    alumniEmailRecipients: alumniRecipientRows,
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
