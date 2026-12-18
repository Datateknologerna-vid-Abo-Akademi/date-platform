import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { attendanceChanges, attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import { generateAttendancePollsReportCsv } from "@/features/attendance/service";
import { eventInvoices } from "@/features/billing/schema";
import { eventAttendees, events } from "@/features/events/schema";
import { adminBulkDeleteEventAttendees } from "@/features/events/service";
import { pollChoices, pollQuestions, pollVotes } from "@/features/polls/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const ATTENDANCE_ENTER = 0;

describe("Admin workflow ergonomics: attendance polls CSV and bulk attendee removal", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db
      .insert(user)
      .values([
        {
          id: "ergo_voter_1",
          name: "Voter One",
          email: "ergo-voter-1@example.invalid",
          username: "ergo_voter_1",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "ergo_voter_2",
          name: "Voter Two",
          email: "ergo-voter-2@example.invalid",
          username: "ergo_voter_2",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();
  });

  it("exports formula-safe attendance polls CSV with votes, percentages, voters, and headcount", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const startAt = new Date(now.getTime() - 3_600_000);
    const endAt = new Date(now.getTime() - 60_000);

    await db.insert(attendanceEvents).values({
      id: "ergo_meeting_1",
      slug: "ergo-meeting-1",
      title: "Autumn Meeting",
      description: "",
      startAt,
      endAt,
      allowNonMembers: false,
      codeSecret: "secret-123",
      codeValiditySeconds: 30,
      createdAt: startAt,
    });

    await db.insert(attendanceChanges).values([
      {
        id: "ergo_chg_1",
        eventId: "ergo_meeting_1",
        userId: "ergo_voter_1",
        changeType: ATTENDANCE_ENTER,
        timestamp: new Date(startAt.getTime() + 60_000),
      },
      {
        id: "ergo_chg_2",
        eventId: "ergo_meeting_1",
        userId: "ergo_voter_2",
        changeType: ATTENDANCE_ENTER,
        timestamp: new Date(startAt.getTime() + 120_000),
      },
    ]);

    await db.insert(pollQuestions).values({
      id: "ergo_poll_1",
      questionSv: '=HYPERLINK("bad")',
      restriction: "voting_members",
      allowMultiple: false,
      showResults: true,
      ended: true,
      createdAt: startAt,
    });
    await db.insert(attendancePolls).values({
      id: "ergo_link_1",
      questionId: "ergo_poll_1",
      eventId: "ergo_meeting_1",
    });
    await db.insert(pollChoices).values([
      {
        id: "ergo_choice_yes",
        questionId: "ergo_poll_1",
        labelSv: "Ja",
        votes: 2,
        sortOrder: 0,
      },
      {
        id: "ergo_choice_no",
        questionId: "ergo_poll_1",
        labelSv: "+Nej",
        votes: 0,
        sortOrder: 1,
      },
    ]);
    await db.insert(pollVotes).values([
      {
        id: "ergo_vote_1",
        questionId: "ergo_poll_1",
        choiceId: "ergo_choice_yes",
        userId: "ergo_voter_1",
        createdAt: startAt,
      },
      {
        id: "ergo_vote_2",
        questionId: "ergo_poll_1",
        choiceId: "ergo_choice_yes",
        userId: "ergo_voter_2",
        createdAt: startAt,
      },
    ]);

    const csv = await generateAttendancePollsReportCsv(testEnv, "ergo_meeting_1");
    expect(csv).not.toBeNull();
    expect(csv?.startsWith("\ufeff")).toBe(true);
    const lines = (csv ?? "").slice(1).trim().split("\n");
    expect(lines[0]).toBe("Fråga;Val;Röster;Andel (%);Röstsedlar;Röstande;Närvarande vid slutet");
    expect(lines[1]).toContain("'=HYPERLINK");
    expect(lines[1]).toContain(";Ja;2;100.0;2;2;2");
    expect(lines[2]).toContain(";'+Nej;0;0.0;2;2;2");
  });

  it("bulk deletes event attendees while skipping invoiced attendees safely", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const eventStart = new Date(now.getTime() + 86_400_000);
    const eventEnd = new Date(now.getTime() + 90_000_000);

    await db.insert(events).values({
      id: "ergo_event_1",
      slug: "ergo-event-1",
      titleSv: "Bulk Delete Test",
      eventDateStart: eventStart,
      eventDateEnd: eventEnd,
      signUpEnabled: true,
      signUpMaxParticipants: 50,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(eventAttendees).values([
      {
        id: "ergo_att_1",
        eventId: "ergo_event_1",
        firstName: "Free",
        lastName: "One",
        email: "free1@example.invalid",
        attendeeNr: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "ergo_att_2",
        eventId: "ergo_event_1",
        firstName: "Free",
        lastName: "Two",
        email: "free2@example.invalid",
        attendeeNr: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "ergo_att_invoiced",
        eventId: "ergo_event_1",
        firstName: "Paid",
        lastName: "Three",
        email: "paid3@example.invalid",
        attendeeNr: 3,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(eventInvoices).values({
      id: "ergo_inv_1",
      eventId: "ergo_event_1",
      attendeeId: "ergo_att_invoiced",
      invoiceNumber: "INV-ERGO-001",
      referenceNumber: "1234567890",
      amountCents: 1500,
      invoiceDate: now,
      dueDate: eventStart,
      createdAt: now,
    });

    const result = await adminBulkDeleteEventAttendees(
      testEnv,
      "ergo_event_1",
      ["ergo_att_1", "ergo_att_2", "ergo_att_invoiced", "ergo_att_missing"],
      "ergo_voter_1",
    );
    expect(result).toEqual({
      deletedCount: 2,
      skippedInvoicedCount: 1,
      skippedMissingCount: 1,
    });

    const remaining = await db
      .select({ id: eventAttendees.id })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, "ergo_event_1"));
    expect(remaining.map((r) => r.id)).toEqual(["ergo_att_invoiced"]);
  });
});
