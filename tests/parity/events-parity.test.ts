import { describe, expect, it } from "vitest";
import { signSignupManagementToken, verifySignupManagementToken } from "@/features/events/service";
import {
  allocateStep10AttendeeNumbers,
  evaluateEventCapacity,
  evaluateRegistrationState,
  formatRelativeDuration,
  getRegistrationCancelDeadline,
  getRegistrationChangeDeadline,
  isRegistrationOpen,
} from "@/features/events/validation";

describe("Events parity contract (DaTe 2.0 -> 3.0)", () => {
  it("allows reserve overflow on standalone/parent events but hard-blocks full child events", () => {
    const standaloneFull = evaluateEventCapacity(
      { signUpMaxParticipants: 50, parentEventId: null },
      50,
      1,
    );
    expect(standaloneFull).toEqual({
      allowed: true,
      isReserveOverflow: true,
      remainingSpots: 0,
    });

    const childFull = evaluateEventCapacity(
      { signUpMaxParticipants: 20, parentEventId: "parent-1" },
      20,
      1,
    );
    expect(childFull).toEqual({
      allowed: false,
      reason: "child_event_full",
      remainingSpots: 0,
    });

    const childFits = evaluateEventCapacity(
      { signUpMaxParticipants: 20, parentEventId: "parent-1" },
      18,
      2,
    );
    expect(childFits).toEqual({
      allowed: true,
      isReserveOverflow: false,
      remainingSpots: 0,
    });
  });

  it("allocates step-10 attendee numbers cleanly past legacy/manual non-step-10 numbers", () => {
    expect(allocateStep10AttendeeNumbers(0, 0, 1)).toEqual({
      nextCounter: 10,
      assignedNumbers: [10],
    });
    expect(allocateStep10AttendeeNumbers(30, 47, 2)).toEqual({
      nextCounter: 60,
      assignedNumbers: [50, 60],
    });
  });

  it("computes change and cancel deadlines matching Django Event model rules", () => {
    const eventEnd = new Date("2026-11-20T22:00:00Z");
    const signupDeadline = new Date("2026-11-18T12:00:00Z");
    const cancelDeadline = new Date("2026-11-15T12:00:00Z");

    expect(
      getRegistrationChangeDeadline({ signUpDeadline: signupDeadline, eventDateEnd: eventEnd }),
    ).toEqual(signupDeadline);

    expect(getRegistrationChangeDeadline({ signUpDeadline: null, eventDateEnd: eventEnd })).toEqual(
      eventEnd,
    );

    expect(
      getRegistrationCancelDeadline({
        signUpCancelling: false,
        signUpCancellingDeadline: cancelDeadline,
        signUpDeadline: signupDeadline,
        eventDateEnd: eventEnd,
      }),
    ).toBeNull();

    expect(
      getRegistrationCancelDeadline({
        signUpCancelling: true,
        signUpCancellingDeadline: cancelDeadline,
        signUpDeadline: signupDeadline,
        eventDateEnd: eventEnd,
      }),
    ).toEqual(cancelDeadline);
  });

  it("enforces member early-access signup windows", () => {
    const event = {
      publishedAt: new Date("2026-10-01T00:00:00Z"),
      eventDateEnd: new Date("2026-11-01T22:00:00Z"),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date("2026-10-10T12:00:00Z"),
      signUpOpenOthers: new Date("2026-10-12T12:00:00Z"),
      signUpDeadline: new Date("2026-10-25T12:00:00Z"),
      signUpCancelling: true,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 100,
      parentEventId: null,
    };

    const duringMemberWindow = new Date("2026-10-11T12:00:00Z");
    expect(isRegistrationOpen(event, { isMember: true, now: duringMemberWindow })).toBe(true);
    expect(isRegistrationOpen(event, { isMember: false, now: duringMemberWindow })).toBe(false);
  });

  it("signs and verifies event management tokens and rejects tampered or expired tokens", async () => {
    const secret = "unit-test-hmac-secret";
    const expiresAtMs = Date.parse("2026-11-18T12:00:00Z");
    const token = await signSignupManagementToken(
      {
        eventId: "evt_1",
        attendeeId: "att_1",
        email: "alice@abo.fi",
        expiresAtMs,
      },
      secret,
    );

    const verified = await verifySignupManagementToken(
      token,
      secret,
      new Date("2026-11-17T12:00:00Z"),
    );
    expect(verified).toEqual({
      eventId: "evt_1",
      attendeeId: "att_1",
      email: "alice@abo.fi",
      expiresAtMs,
    });

    // Expired
    expect(
      await verifySignupManagementToken(token, secret, new Date("2026-11-19T12:00:00Z")),
    ).toBeNull();

    // Tampered
    expect(
      await verifySignupManagementToken(`${token}x`, secret, new Date("2026-11-17T12:00:00Z")),
    ).toBeNull();
  });

  it("evaluates open, closed, not-yet-open, and members-only registration states accurately", () => {
    const baseEvent = {
      publishedAt: new Date("2026-01-01T00:00:00Z"),
      eventDateEnd: new Date("2026-03-01T12:00:00Z"),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date("2026-01-20T10:00:00Z"),
      signUpOpenOthers: new Date("2026-01-25T10:00:00Z"),
      signUpDeadline: new Date("2026-02-01T21:59:00Z"),
      signUpCancelling: true,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 150,
      parentEventId: null,
    };

    // Before member open time
    const beforeOpen = evaluateRegistrationState(baseEvent, {
      isMember: true,
      now: new Date("2026-01-15T10:00:00Z"),
    });
    expect(beforeOpen.canRegisterNow).toBe(false);
    expect(beforeOpen.registrationClosed).toBe(false);
    expect(beforeOpen.nextSignupTime).toEqual(baseEvent.signUpOpenMembers);
    expect(beforeOpen.managementOpen).toBe(true);

    // During member early access: member can register, non-member sees signUpOpenOthers
    const memberEarly = evaluateRegistrationState(baseEvent, {
      isMember: true,
      now: new Date("2026-01-22T10:00:00Z"),
    });
    expect(memberEarly.canRegisterNow).toBe(true);

    const nonMemberEarly = evaluateRegistrationState(baseEvent, {
      isMember: false,
      now: new Date("2026-01-22T10:00:00Z"),
    });
    expect(nonMemberEarly.canRegisterNow).toBe(false);
    expect(nonMemberEarly.nextSignupTime).toEqual(baseEvent.signUpOpenOthers);

    // Past deadline and past event
    const pastEvent = evaluateRegistrationState(baseEvent, {
      isMember: true,
      now: new Date("2026-12-14T16:00:00Z"),
    });
    expect(pastEvent.canRegisterNow).toBe(false);
    expect(pastEvent.registrationClosed).toBe(true);
    expect(pastEvent.managementOpen).toBe(false);
    expect(pastEvent.showAttendeeList).toBe(false);

    // Members-only event blocks non-members while open
    const membersOnly = evaluateRegistrationState(
      { ...baseEvent, signUpMembersOnly: true },
      { isMember: false, now: new Date("2026-01-26T10:00:00Z") },
    );
    expect(membersOnly.canRegisterNow).toBe(false);
    expect(membersOnly.membersOnlyBlocked).toBe(true);
  });

  it("formats relative durations using top two units across sv, en, and fi", () => {
    const tenMonthsOneWeekMs = (10 * 30 + 7) * 24 * 60 * 60 * 1000;
    expect(formatRelativeDuration(tenMonthsOneWeekMs, "sv")).toBe("10 månader, 1 vecka");
    expect(formatRelativeDuration(tenMonthsOneWeekMs, "en")).toBe("10 months, 1 week");
    expect(formatRelativeDuration(tenMonthsOneWeekMs, "fi")).toBe("10 kuukautta, 1 viikko");

    expect(formatRelativeDuration(2 * 60 * 60 * 1000 + 15 * 60 * 1000, "sv")).toBe(
      "2 timmar, 15 minuter",
    );
    expect(formatRelativeDuration(30 * 1000, "sv")).toBe("0 minuter");
  });
});
