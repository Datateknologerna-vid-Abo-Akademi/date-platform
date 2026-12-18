import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  attendanceChanges,
  attendanceEvents,
  attendanceNonMembers,
  attendancePolls,
} from "@/features/attendance/schema";
import {
  addManualAttendanceChangeAdmin,
  deleteAttendanceEventAdmin,
  generateAttendancePollsReportCsv,
  generateAttendanceReportCsv,
  getAttendanceEventAdmin,
  getAttendanceMeetingReportAdmin,
  linkAttendancePollAdmin,
  listAttendanceEventsAdminPage,
  listAttendanceNonMembersAdminPage,
  rotateAttendanceCodeSecretAdmin,
  unlinkAttendancePollAdmin,
} from "@/features/attendance/service";
import { generateAttendanceTotp, verifyAttendanceTotp } from "@/features/attendance/validation";
import { pollChoices, pollQuestions, pollVotes } from "@/features/polls/schema";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Attendance admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(attendanceEvents).values([
      {
        id: "att_open_early",
        slug: "open-meeting",
        title: "Open meeting",
        description: "First meeting",
        startAt: new Date(now + day),
        endAt: new Date(now + day + 2 * 3_600_000),
        allowNonMembers: true,
        codeSecret: "SECRET1",
        codeValiditySeconds: 30,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "att_members_early",
        slug: "members-meeting",
        title: "Members meeting",
        description: "",
        startAt: new Date(now + 2 * day),
        allowNonMembers: false,
        codeSecret: "SECRET2",
        codeValiditySeconds: 60,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "att_open_late",
        slug: "open-later",
        title: "Open Later",
        description: "Later open meeting",
        startAt: new Date(now + 3 * day),
        allowNonMembers: true,
        codeSecret: "SECRET3",
        codeValiditySeconds: 30,
        createdAt: new Date(now - day),
      },
      {
        id: "att_members_late",
        slug: "members-later",
        title: "Members Later",
        description: "",
        startAt: new Date(now + 4 * day),
        allowNonMembers: false,
        codeSecret: "SECRET4",
        codeValiditySeconds: 30,
        createdAt: new Date(now),
      },
    ]);
    await db.insert(attendanceNonMembers).values([
      { id: "guest_alice", name: "Alice Guest", normalizedName: "alice guest" },
      { id: "guest_bob", name: "Bob Guest", normalizedName: "bob guest" },
      { id: "guest_charlie", name: "Charlie Guest", normalizedName: "charlie guest" },
    ]);
    await db.insert(attendanceChanges).values([
      {
        id: "chg_1",
        eventId: "att_open_early",
        nonMemberId: "guest_alice",
        changeType: 0,
        timestamp: new Date(now + day),
      },
      {
        id: "chg_2",
        eventId: "att_open_early",
        nonMemberId: "guest_alice",
        changeType: 1,
        timestamp: new Date(now + day + 60_000),
      },
      {
        id: "chg_3",
        eventId: "att_open_early",
        nonMemberId: "guest_bob",
        changeType: 0,
        timestamp: new Date(now + day + 120_000),
      },
    ]);
  });

  it("pages, searches, and filters attendance events", async () => {
    const page = await listAttendanceEventsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["att_members_late", "att_open_late"]);

    const secondPage = await listAttendanceEventsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual([
      "att_members_early",
      "att_open_early",
    ]);
    expect(secondPage.items.map((item) => item.participantCount)).toEqual([0, 2]);

    const byTitle = await listAttendanceEventsAdminPage(testEnv, { query: "OPEN" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["att_open_late", "att_open_early"]);

    const byDescription = await listAttendanceEventsAdminPage(testEnv, {
      query: "first meeting",
    });
    expect(byDescription.items.map((item) => item.id)).toEqual(["att_open_early"]);

    const bySlug = await listAttendanceEventsAdminPage(testEnv, { query: "members-meeting" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["att_members_early"]);

    const guestsAllowed = await listAttendanceEventsAdminPage(testEnv, { guests: "allowed" });
    expect(guestsAllowed.items.map((item) => item.id)).toEqual(["att_open_late", "att_open_early"]);

    const membersOnly = await listAttendanceEventsAdminPage(testEnv, { guests: "members_only" });
    expect(membersOnly.items.map((item) => item.id)).toEqual([
      "att_members_late",
      "att_members_early",
    ]);

    const clamped = await listAttendanceEventsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one event without its code secret and pages non-member guests", async () => {
    const event = await getAttendanceEventAdmin(testEnv, "att_open_early");
    expect(event?.title).toBe("Open meeting");
    expect(event?.allowNonMembers).toBe(true);
    expect("codeSecret" in (event ?? {})).toBe(false);
    expect(await getAttendanceEventAdmin(testEnv, "missing-event")).toBeNull();

    const page = await listAttendanceNonMembersAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["guest_alice", "guest_bob"]);

    const secondPage = await listAttendanceNonMembersAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual(["guest_charlie"]);

    const byName = await listAttendanceNonMembersAdminPage(testEnv, { query: "BOB" });
    expect(byName.items.map((item) => item.id)).toEqual(["guest_bob"]);

    const byNormalized = await listAttendanceNonMembersAdminPage(testEnv, {
      query: "charlie guest",
    });
    expect(byNormalized.items.map((item) => item.id)).toEqual(["guest_charlie"]);

    const missing = await listAttendanceNonMembersAdminPage(testEnv, { query: "nobody" });
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);
  });

  it("computes printable meeting report stats, timeline, and poll breakdown", async () => {
    const db = createDb(testEnv.DB);
    const start = new Date("2026-06-15T11:00:00.000Z"); // 14:00 Helsinki (UTC+3)
    const end = new Date("2026-06-15T12:00:00.000Z"); // 15:00 Helsinki (UTC+3)

    await db.insert(authUsers).values({
      id: "att_report_member",
      name: "Ada Member",
      email: "ada-report@example.invalid",
      username: "ada_report",
      isActive: true,
      createdAt: start,
      updatedAt: start,
    });
    await db.insert(attendanceEvents).values({
      id: "att_report_event",
      slug: "report-meeting",
      title: "Report Meeting",
      description: "Meeting for report testing",
      startAt: start,
      endAt: end,
      allowNonMembers: true,
      codeSecret: "JBSWY3DPEHPK3PXP",
      codeValiditySeconds: 30,
      createdAt: start,
    });
    await db.insert(attendanceNonMembers).values({
      id: "att_report_guest",
      name: "Guest; Special",
      normalizedName: "guest; special",
    });
    await db.insert(attendanceChanges).values([
      {
        id: "rpt_chg_1",
        eventId: "att_report_event",
        userId: "att_report_member",
        changeType: 0,
        timestamp: new Date("2026-06-15T11:05:00.000Z"),
      },
      {
        id: "rpt_chg_2",
        eventId: "att_report_event",
        nonMemberId: "att_report_guest",
        changeType: 0,
        timestamp: new Date("2026-06-15T11:10:00.000Z"),
      },
      {
        id: "rpt_chg_3",
        eventId: "att_report_event",
        nonMemberId: "att_report_guest",
        changeType: 1,
        timestamp: new Date("2026-06-15T11:30:00.000Z"),
      },
      {
        // After endAt: counted in changeCount/everPresent if ENTER, excluded from peak/presentAtEnd
        id: "rpt_chg_4",
        eventId: "att_report_event",
        nonMemberId: "att_report_guest",
        changeType: 0,
        timestamp: new Date("2026-06-15T12:15:00.000Z"),
      },
    ]);
    await db.insert(pollQuestions).values({
      id: "rpt_poll_1",
      questionSv: "Godkänna budgeten?",
      restriction: "voting_members",
      allowMultiple: false,
      showResults: true,
      ended: true,
      createdAt: start,
    });
    await db.insert(pollChoices).values([
      {
        id: "rpt_choice_yes",
        questionId: "rpt_poll_1",
        labelSv: "Ja",
        votes: 3,
        sortOrder: 0,
      },
      {
        id: "rpt_choice_no",
        questionId: "rpt_poll_1",
        labelSv: "Nej",
        votes: 1,
        sortOrder: 1,
      },
    ]);
    await db.insert(pollVotes).values({
      id: "rpt_vote_1",
      questionId: "rpt_poll_1",
      choiceId: null,
      userId: "att_report_member",
      createdAt: start,
    });
    await db.insert(attendancePolls).values({
      id: "rpt_link_1",
      eventId: "att_report_event",
      questionId: "rpt_poll_1",
    });

    const report = await getAttendanceMeetingReportAdmin(testEnv, "att_report_event");
    expect(report).not.toBeNull();
    expect(report?.presentAtEnd).toBe(1);
    expect(report?.peakPresent).toBe(2);
    expect(report?.everPresent).toBe(2);
    expect(report?.changeCount).toBe(4);
    expect(report?.timelineTruncated).toBe(false);
    expect(report?.timeline.map((row) => row.id)).toEqual([
      "rpt_chg_1",
      "rpt_chg_2",
      "rpt_chg_3",
      "rpt_chg_4",
    ]);
    expect(report?.polls).toHaveLength(1);
    expect(report?.polls[0]).toEqual({
      questionId: "rpt_poll_1",
      question: "Godkänna budgeten?",
      ended: true,
      ballots: 4,
      voters: 1,
      presentAtEnd: 1,
      choices: [
        { id: "rpt_choice_yes", label: "Ja", votes: 3, percentage: 75 },
        { id: "rpt_choice_no", label: "Nej", votes: 1, percentage: 25 },
      ],
    });

    const restrictedReport = await getAttendanceMeetingReportAdmin(testEnv, "att_report_event", {
      includePolls: false,
    });
    expect(restrictedReport?.polls).toEqual([]);
    expect(restrictedReport?.hiddenPolls).toBe(true);

    // Excel-safe CSV exports: UTF-8 BOM, semicolon delimiter, Helsinki YYYY-MM-DD HH:MM, Swedish headers
    const timelineCsv = await generateAttendanceReportCsv(testEnv, "att_report_event");
    expect(timelineCsv?.startsWith("\ufeff")).toBe(true);
    const timelineLines = (timelineCsv ?? "").slice(1).trim().split("\n");
    expect(timelineLines[0]).toBe("Tid;Deltagare;Ändring;Typ");
    expect(timelineLines[1]).toBe("2026-06-15 14:05;Ada Member;Anlände;Medlem");
    expect(timelineLines[2]).toBe('2026-06-15 14:10;"Guest; Special";Anlände;Icke-medlem');
    expect(timelineLines[3]).toBe('2026-06-15 14:30;"Guest; Special";Lämnade;Icke-medlem');

    const pollsCsv = await generateAttendancePollsReportCsv(testEnv, "att_report_event");
    expect(pollsCsv?.startsWith("\ufeff")).toBe(true);
    const pollLines = (pollsCsv ?? "").slice(1).trim().split("\n");
    expect(pollLines[0]).toBe(
      "Fråga;Val;Röster;Andel (%);Röstsedlar;Röstande;Närvarande vid slutet",
    );
    expect(pollLines[1]).toBe("Godkänna budgeten?;Ja;3;75.0;4;1;1");
    expect(pollLines[2]).toBe("Godkänna budgeten?;Nej;1;25.0;4;1;1");
  });

  it("supports manual attendance entries, secret rotation, and PROTECT delete guard", async () => {
    const db = createDb(testEnv.DB);
    const nowDate = new Date("2026-07-01T15:00:00.000Z");

    await db.insert(authUsers).values({
      id: "att_manual_member",
      name: "Manual Member",
      email: "manual-member@example.invalid",
      username: "manual_user",
      isActive: true,
      createdAt: nowDate,
      updatedAt: nowDate,
    });
    await db.insert(attendanceEvents).values({
      id: "att_ops_event",
      slug: "ops-meeting",
      title: "Ops Meeting",
      description: "",
      startAt: nowDate,
      allowNonMembers: false,
      codeSecret: "INITIALSECRET2345672345672345672",
      codeValiditySeconds: 30,
      createdAt: nowDate,
    });
    await db.insert(pollQuestions).values({
      id: "att_ops_poll",
      questionSv: "Protected poll?",
      createdAt: nowDate,
    });

    const manualMemberRes = await addManualAttendanceChangeAdmin(testEnv, {
      eventId: "att_ops_event",
      type: "ENTER",
      memberIdentifier: "manual_user",
      timestamp: new Date("2026-07-01T15:05:00.000Z"),
    });
    expect(manualMemberRes.ok).toBe(true);

    const manualGuestRes = await addManualAttendanceChangeAdmin(testEnv, {
      eventId: "att_ops_event",
      type: "ENTER",
      nonMemberName: "Manual Guest",
      timestamp: new Date("2026-07-01T15:10:00.000Z"),
    });
    expect(manualGuestRes.ok).toBe(true);

    expect(
      await addManualAttendanceChangeAdmin(testEnv, {
        eventId: "att_ops_event",
        type: "ENTER",
        memberIdentifier: "missing-user",
      }),
    ).toEqual({ ok: false, code: "member_not_found" });

    expect(
      await addManualAttendanceChangeAdmin(testEnv, {
        eventId: "att_ops_event",
        type: "ENTER",
      }),
    ).toEqual({ ok: false, code: "attendee_required" });

    // Secret rotation immediately invalidates prior TOTP codes
    const beforeRow = await db.query.attendanceEvents.findFirst({
      where: eq(attendanceEvents.id, "att_ops_event"),
    });
    expect(beforeRow).toBeDefined();
    const oldSecret = beforeRow?.codeSecret ?? "";
    const oldCode = await generateAttendanceTotp(oldSecret, 30, nowDate.getTime());

    const rotated = await rotateAttendanceCodeSecretAdmin(testEnv, "att_ops_event");
    expect(rotated).toEqual({ ok: true });
    const afterRow = await db.query.attendanceEvents.findFirst({
      where: eq(attendanceEvents.id, "att_ops_event"),
    });
    expect(afterRow?.codeSecret).toBeTruthy();
    expect(afterRow?.codeSecret).not.toBe(oldSecret);
    expect(
      await verifyAttendanceTotp(afterRow?.codeSecret ?? "", oldCode, 30, nowDate.getTime()),
    ).toBe(false);
    expect(await rotateAttendanceCodeSecretAdmin(testEnv, "missing-event")).toEqual({
      ok: false,
      code: "not_found",
    });

    // PROTECT guard blocks deleting event while a poll is linked
    const linked = await linkAttendancePollAdmin(testEnv, {
      eventId: "att_ops_event",
      questionId: "att_ops_poll",
    });
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;

    expect(await deleteAttendanceEventAdmin(testEnv, "att_ops_event")).toEqual({
      ok: false,
      code: "has_linked_polls",
    });
    expect(await getAttendanceEventAdmin(testEnv, "att_ops_event")).not.toBeNull();

    // Unlinking allows deletion
    expect(await unlinkAttendancePollAdmin(testEnv, linked.id)).toEqual({ ok: true });
    expect(await deleteAttendanceEventAdmin(testEnv, "att_ops_event")).toEqual({ ok: true });
    expect(await deleteAttendanceEventAdmin(testEnv, "att_ops_event")).toEqual({
      ok: false,
      code: "not_found",
    });
  });
});
