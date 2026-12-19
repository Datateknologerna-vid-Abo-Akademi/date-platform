import { asc, count, eq, inArray, or } from "drizzle-orm";
import { pollChoices, pollQuestions, pollVotes } from "@/features/polls/schema";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { helsinkiParts } from "@/platform/i18n/helsinki-time";
import {
  attendanceChanges,
  attendanceEvents,
  attendanceNonMembers,
  attendancePolls,
} from "../schema";
import { attendeeKey } from "../validation";
import {
  ATTENDANCE_ENTER,
  ATTENDANCE_LEAVE,
  getPresentAtEnd,
  notifyAttendanceRoomChange,
  type PublicAttendanceEvent,
  projectPublicAttendanceEvent,
} from "./shared";

const ATTENDANCE_CSV_BOM = "\ufeff";
const ATTENDANCE_CSV_DELIMITER = ";";
const ATTENDANCE_REPORT_TIMELINE_LIMIT = 1000;

function formatHelsinkiCsvTimestamp(value: Date): string {
  const parts = helsinkiParts(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

function escapeSemicolonCsvCell(value: string): string {
  const trimmedLeading = value.replace(/^[ \t\r\n]+/, "");
  const safe = /^[=+\-@\t\r]/.test(value) || /^[=+\-@]/.test(trimmedLeading) ? `'${value}` : value;
  if (/[";\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export interface AttendanceMeetingReportTimelineEntry {
  id: string;
  timestamp: string;
  attendee: string;
  kind: "member" | "non-member";
  action: "ENTER" | "LEAVE";
  changeType: 0 | 1;
}

export interface AttendanceMeetingReportPollChoice {
  id: string;
  label: string;
  votes: number;
  percentage: number;
}

export interface AttendanceMeetingReportPoll {
  questionId: string;
  question: string;
  ended: boolean;
  ballots: number;
  voters: number;
  presentAtEnd: number;
  choices: AttendanceMeetingReportPollChoice[];
}

export interface AttendanceMeetingReport {
  event: PublicAttendanceEvent;
  hasEndAt: boolean;
  presentAtEnd: number;
  peakPresent: number;
  everPresent: number;
  changeCount: number;
  timelineTotal: number;
  timelineTruncated: boolean;
  timeline: AttendanceMeetingReportTimelineEntry[];
  polls: AttendanceMeetingReportPoll[];
  hiddenPolls: boolean;
}

/**
 * Staff manual attendance entry helper: records an ENTER or LEAVE change for a
 * member (by userId, username, or email) or guest name, with optional custom
 * timestamp, and broadcasts a live update to the meeting room.
 */
export async function addManualAttendanceChangeAdmin(
  env: PlatformEnv,
  input: {
    eventId: string;
    type: "ENTER" | "LEAVE";
    userId?: string | null;
    memberIdentifier?: string | null;
    nonMemberName?: string | null;
    timestamp?: Date;
    allowEmailLookup?: boolean;
  },
): Promise<
  | { ok: true; changeId: string }
  | { ok: false; code: "event_not_found" | "member_not_found" | "attendee_required" }
> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, input.eventId),
  });
  if (!event) {
    return { ok: false, code: "event_not_found" };
  }

  let resolvedUserId: string | null = null;
  let resolvedNonMemberId: string | null = null;
  let displayName = "";

  const rawUserId = input.userId?.trim() ?? "";
  const rawMemberIdentifier = input.memberIdentifier?.trim() ?? "";
  const rawGuestName = input.nonMemberName?.trim() ?? "";

  if (rawUserId) {
    const member = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(eq(authUsers.id, rawUserId))
      .limit(1);
    if (!member[0]) {
      return { ok: false, code: "member_not_found" };
    }
    resolvedUserId = member[0].id;
    displayName = member[0].name;
  } else if (rawMemberIdentifier) {
    const lowerIdentifier = rawMemberIdentifier.toLowerCase();
    const allowEmailLookup = input.allowEmailLookup ?? false;
    const member = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(
        allowEmailLookup
          ? or(
              eq(authUsers.id, rawMemberIdentifier),
              eq(authUsers.username, rawMemberIdentifier),
              eq(authUsers.email, rawMemberIdentifier),
              eq(authUsers.email, lowerIdentifier),
            )
          : or(eq(authUsers.id, rawMemberIdentifier), eq(authUsers.username, rawMemberIdentifier)),
      )
      .limit(1);
    if (!member[0]) {
      return { ok: false, code: "member_not_found" };
    }
    resolvedUserId = member[0].id;
    displayName = member[0].name;
  } else if (rawGuestName) {
    const normalized = rawGuestName.toLowerCase();
    const existingGuest = await db.query.attendanceNonMembers.findFirst({
      where: eq(attendanceNonMembers.normalizedName, normalized),
    });
    if (existingGuest) {
      resolvedNonMemberId = existingGuest.id;
      displayName = existingGuest.name;
    } else {
      const candidateId = crypto.randomUUID();
      await db
        .insert(attendanceNonMembers)
        .values({
          id: candidateId,
          name: rawGuestName,
          normalizedName: normalized,
        })
        .onConflictDoNothing({ target: attendanceNonMembers.normalizedName });
      const resolvedGuest = await db.query.attendanceNonMembers.findFirst({
        where: eq(attendanceNonMembers.normalizedName, normalized),
      });
      resolvedNonMemberId = resolvedGuest?.id ?? candidateId;
      displayName = resolvedGuest?.name ?? rawGuestName;
    }
  } else {
    return { ok: false, code: "attendee_required" };
  }

  const timestamp = input.timestamp ?? new Date();
  const changeId = crypto.randomUUID();
  const changeType = input.type === "ENTER" ? ATTENDANCE_ENTER : ATTENDANCE_LEAVE;

  await db.insert(attendanceChanges).values({
    id: changeId,
    eventId: event.id,
    userId: resolvedUserId,
    nonMemberId: resolvedNonMemberId,
    changeType,
    timestamp,
  });

  await notifyAttendanceRoomChange(env, event.slug, {
    key: resolvedUserId
      ? attendeeKey({ kind: "user", id: resolvedUserId })
      : attendeeKey({ kind: "non-member", id: resolvedNonMemberId ?? "" }),
    name: displayName,
    type: input.type,
    present: input.type === "ENTER",
    timestamp: timestamp.toISOString(),
    changeId,
  });

  return { ok: true, changeId };
}

/**
 * Computes the printable HTML meeting report matching `attendance/admin.py::report`.
 */
export async function getAttendanceMeetingReportAdmin(
  env: PlatformEnv,
  eventId: string,
  options?: { includePolls?: boolean },
): Promise<AttendanceMeetingReport | null> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (!event) return null;

  const includePolls = options?.includePolls ?? true;

  const [changeRows, linkedPollRows] = await Promise.all([
    db
      .select({
        id: attendanceChanges.id,
        timestamp: attendanceChanges.timestamp,
        changeType: attendanceChanges.changeType,
        userId: attendanceChanges.userId,
        userName: authUsers.name,
        nonMemberId: attendanceChanges.nonMemberId,
        nonMemberName: attendanceNonMembers.name,
      })
      .from(attendanceChanges)
      .leftJoin(authUsers, eq(attendanceChanges.userId, authUsers.id))
      .leftJoin(attendanceNonMembers, eq(attendanceChanges.nonMemberId, attendanceNonMembers.id))
      .where(eq(attendanceChanges.eventId, eventId))
      .orderBy(asc(attendanceChanges.timestamp), asc(attendanceChanges.id)),
    includePolls
      ? db
          .select({
            questionId: pollQuestions.id,
            questionSv: pollQuestions.questionSv,
            questionEn: pollQuestions.questionEn,
            ended: pollQuestions.ended,
          })
          .from(attendancePolls)
          .innerJoin(pollQuestions, eq(attendancePolls.questionId, pollQuestions.id))
          .where(eq(attendancePolls.eventId, eventId))
          .orderBy(asc(pollQuestions.createdAt), asc(pollQuestions.id))
      : db
          .select({
            questionId: attendancePolls.questionId,
          })
          .from(attendancePolls)
          .where(eq(attendancePolls.eventId, eventId))
          .limit(1),
  ]);

  const endCutoffMs = event.endAt ? event.endAt.getTime() : null;
  const presentSet = new Set<string>();
  const everPresentSet = new Set<string>();
  let peakPresent = 0;

  for (const row of changeRows) {
    const key = row.userId
      ? attendeeKey({ kind: "user", id: row.userId })
      : attendeeKey({ kind: "non-member", id: row.nonMemberId ?? "" });
    if (row.changeType === ATTENDANCE_ENTER) {
      everPresentSet.add(key);
    }
    if (endCutoffMs !== null && row.timestamp.getTime() > endCutoffMs) {
      continue;
    }
    if (row.changeType === ATTENDANCE_ENTER) {
      presentSet.add(key);
    } else {
      presentSet.delete(key);
    }
    if (presentSet.size > peakPresent) {
      peakPresent = presentSet.size;
    }
  }

  const presentAtEnd = presentSet.size;
  const timeline: AttendanceMeetingReportTimelineEntry[] = changeRows
    .slice(0, ATTENDANCE_REPORT_TIMELINE_LIMIT)
    .map((row) => ({
      id: row.id,
      timestamp: row.timestamp.toISOString(),
      attendee: row.userId ? (row.userName ?? row.userId) : (row.nonMemberName ?? "Guest"),
      kind: row.userId ? "member" : "non-member",
      action: row.changeType === ATTENDANCE_ENTER ? "ENTER" : "LEAVE",
      changeType: row.changeType === ATTENDANCE_ENTER ? ATTENDANCE_ENTER : ATTENDANCE_LEAVE,
    }));

  const polls: AttendanceMeetingReportPoll[] = [];
  let hiddenPolls = false;

  if (!includePolls) {
    hiddenPolls = linkedPollRows.length > 0;
  } else {
    const fullLinkedPolls = linkedPollRows as Array<{
      questionId: string;
      questionSv: string;
      questionEn: string | null;
      ended: boolean;
    }>;
    const questionIds = fullLinkedPolls.map((row) => row.questionId);
    const choicesByQuestion = new Map<
      string,
      Array<{ id: string; label: string; votes: number }>
    >();
    const votersByQuestion = new Map<string, number>();

    for (let i = 0; i < questionIds.length; i += 50) {
      const chunk = questionIds.slice(i, i + 50);
      const [choiceRows, voterRows] = await db.batch([
        db
          .select({
            id: pollChoices.id,
            questionId: pollChoices.questionId,
            labelSv: pollChoices.labelSv,
            labelEn: pollChoices.labelEn,
            votes: pollChoices.votes,
          })
          .from(pollChoices)
          .where(inArray(pollChoices.questionId, chunk))
          .orderBy(asc(pollChoices.sortOrder), asc(pollChoices.id)),
        db
          .select({
            questionId: pollVotes.questionId,
            voters: count(),
          })
          .from(pollVotes)
          .where(inArray(pollVotes.questionId, chunk))
          .groupBy(pollVotes.questionId),
      ]);
      for (const c of choiceRows) {
        const list = choicesByQuestion.get(c.questionId) ?? [];
        list.push({ id: c.id, label: c.labelSv || c.labelEn || "", votes: c.votes });
        choicesByQuestion.set(c.questionId, list);
      }
      for (const v of voterRows) {
        votersByQuestion.set(v.questionId, Number(v.voters ?? 0));
      }
    }

    for (const poll of fullLinkedPolls) {
      const rawChoices = choicesByQuestion.get(poll.questionId) ?? [];
      const ballots = rawChoices.reduce((sum, entry) => sum + entry.votes, 0);
      const voters = votersByQuestion.get(poll.questionId) ?? 0;
      polls.push({
        questionId: poll.questionId,
        question: poll.questionSv || poll.questionEn || poll.questionId,
        ended: poll.ended,
        ballots,
        voters,
        presentAtEnd,
        choices: rawChoices.map((choice) => ({
          id: choice.id,
          label: choice.label,
          votes: choice.votes,
          percentage: ballots > 0 ? Number(((choice.votes / ballots) * 100).toFixed(1)) : 0,
        })),
      });
    }
  }

  return {
    event: projectPublicAttendanceEvent(event),
    hasEndAt: event.endAt !== null,
    presentAtEnd,
    peakPresent,
    everPresent: everPresentSet.size,
    changeCount: changeRows.length,
    timelineTotal: changeRows.length,
    timelineTruncated: changeRows.length > ATTENDANCE_REPORT_TIMELINE_LIMIT,
    timeline,
    polls,
    hiddenPolls,
  };
}

/**
 * Generates an Excel-safe attendance timeline CSV report matching `attendance/admin.py::report_timeline_csv`.
 */
export async function generateAttendanceReportCsv(
  env: PlatformEnv,
  eventId: string,
): Promise<string | null> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (!event) return null;

  const rows = await db
    .select({
      timestamp: attendanceChanges.timestamp,
      changeType: attendanceChanges.changeType,
      userId: attendanceChanges.userId,
      userName: authUsers.name,
      nonMemberName: attendanceNonMembers.name,
    })
    .from(attendanceChanges)
    .leftJoin(authUsers, eq(attendanceChanges.userId, authUsers.id))
    .leftJoin(attendanceNonMembers, eq(attendanceChanges.nonMemberId, attendanceNonMembers.id))
    .where(eq(attendanceChanges.eventId, eventId))
    .orderBy(asc(attendanceChanges.timestamp), asc(attendanceChanges.id));

  const lines = ["Tid;Deltagare;Ändring;Typ"];
  for (const row of rows) {
    const attendee = row.userId ? (row.userName ?? row.userId) : (row.nonMemberName ?? "Gäst");
    const action = row.changeType === ATTENDANCE_ENTER ? "Anlände" : "Lämnade";
    const kind = row.userId ? "Medlem" : "Icke-medlem";
    lines.push(
      [formatHelsinkiCsvTimestamp(row.timestamp), attendee, action, kind]
        .map(escapeSemicolonCsvCell)
        .join(ATTENDANCE_CSV_DELIMITER),
    );
  }
  return `${ATTENDANCE_CSV_BOM}${lines.join("\n")}\n`;
}

/**
 * Generates an Excel-safe linked-polls attendance CSV report matching `attendance/admin.py::report_polls_csv`:
 * one row per poll per choice carrying votes, percentage, ballots, distinct voters, and headcount.
 */
export async function generateAttendancePollsReportCsv(
  env: PlatformEnv,
  eventId: string,
): Promise<string | null> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (!event) return null;

  const [linkedPolls, presentAtEnd] = await Promise.all([
    db
      .select({
        questionId: pollQuestions.id,
        questionSv: pollQuestions.questionSv,
        questionEn: pollQuestions.questionEn,
      })
      .from(attendancePolls)
      .innerJoin(pollQuestions, eq(attendancePolls.questionId, pollQuestions.id))
      .where(eq(attendancePolls.eventId, eventId))
      .orderBy(asc(pollQuestions.createdAt), asc(pollQuestions.id)),
    getPresentAtEnd(env, eventId),
  ]);

  const headcount = presentAtEnd.length;
  const questionIds = linkedPolls.map((row) => row.questionId);
  const choicesByQuestion = new Map<string, Array<{ label: string; votes: number }>>();
  const votersByQuestion = new Map<string, number>();

  for (let i = 0; i < questionIds.length; i += 50) {
    const chunk = questionIds.slice(i, i + 50);
    const [choiceRows, voterRows] = await db.batch([
      db
        .select({
          questionId: pollChoices.questionId,
          labelSv: pollChoices.labelSv,
          labelEn: pollChoices.labelEn,
          votes: pollChoices.votes,
        })
        .from(pollChoices)
        .where(inArray(pollChoices.questionId, chunk))
        .orderBy(asc(pollChoices.sortOrder), asc(pollChoices.id)),
      db
        .select({
          questionId: pollVotes.questionId,
          voters: count(),
        })
        .from(pollVotes)
        .where(inArray(pollVotes.questionId, chunk))
        .groupBy(pollVotes.questionId),
    ]);
    for (const c of choiceRows) {
      const list = choicesByQuestion.get(c.questionId) ?? [];
      list.push({ label: c.labelSv || c.labelEn || "", votes: c.votes });
      choicesByQuestion.set(c.questionId, list);
    }
    for (const v of voterRows) {
      votersByQuestion.set(v.questionId, Number(v.voters ?? 0));
    }
  }

  const lines = ["Fråga;Val;Röster;Andel (%);Röstsedlar;Röstande;Närvarande vid slutet"];
  for (const poll of linkedPolls) {
    const questionLabel = poll.questionSv || poll.questionEn || poll.questionId;
    const choices = choicesByQuestion.get(poll.questionId) ?? [];
    const ballots = choices.reduce((sum, entry) => sum + entry.votes, 0);
    const voters = votersByQuestion.get(poll.questionId) ?? 0;
    for (const choice of choices) {
      const percentage = ballots > 0 ? ((choice.votes / ballots) * 100).toFixed(1) : "0.0";
      lines.push(
        [
          questionLabel,
          choice.label,
          String(choice.votes),
          percentage,
          String(ballots),
          String(voters),
          String(headcount),
        ]
          .map(escapeSemicolonCsvCell)
          .join(ATTENDANCE_CSV_DELIMITER),
      );
    }
  }
  return `${ATTENDANCE_CSV_BOM}${lines.join("\n")}\n`;
}
