import { describe, expect, it } from "vitest";
import {
  evaluateRegistrationState,
  hasCommodoreGroup,
  isRegistrationOpen,
} from "@/features/events/validation";

describe("Event registration parity: commodore bypass and hidden attendee window", () => {
  const baseEvent = {
    publishedAt: new Date("2026-01-01T00:00:00Z"),
    eventDateEnd: new Date("2026-03-01T22:00:00Z"),
    signUpEnabled: true,
    signUpMembersOnly: false,
    signUpOpenMembers: new Date("2026-02-01T12:00:00Z"),
    signUpOpenOthers: new Date("2026-02-05T12:00:00Z"),
    signUpDeadline: new Date("2026-02-20T12:00:00Z"),
    signUpCancelling: true,
    signUpCancellingDeadline: null,
    signUpMaxParticipants: 100,
    parentEventId: null,
  };

  it("matches the commodore staff group case-insensitively", () => {
    expect(hasCommodoreGroup(["commodore"])).toBe(true);
    expect(hasCommodoreGroup(["Commodore"])).toBe(true);
    expect(hasCommodoreGroup(["  COMMODORE  ", "styrelsen"])).toBe(true);
    expect(hasCommodoreGroup(["styrelsen", "event-admins"])).toBe(false);
    expect(hasCommodoreGroup([])).toBe(false);
    expect(hasCommodoreGroup(null)).toBe(false);
    expect(hasCommodoreGroup(undefined)).toBe(false);
  });

  it("allows commodore early access before member and other signup open times", () => {
    const beforeOpen = new Date("2026-01-20T12:00:00Z");

    expect(isRegistrationOpen(baseEvent, { isMember: true, now: beforeOpen })).toBe(false);
    expect(isRegistrationOpen(baseEvent, { isMember: false, now: beforeOpen })).toBe(false);
    expect(
      isRegistrationOpen(baseEvent, { isMember: false, isCommodore: true, now: beforeOpen }),
    ).toBe(true);

    const commodoreState = evaluateRegistrationState(baseEvent, {
      isMember: false,
      isLoggedIn: true,
      isCommodore: true,
      now: beforeOpen,
    });
    expect(commodoreState.canRegisterNow).toBe(true);
    expect(commodoreState.nextSignupTime).toBeNull();
    expect(commodoreState.membersOnlyBlocked).toBe(false);
  });

  it("allows commodore on members-only events before open time, but respects deadline and disabled signup", () => {
    const membersOnlyEvent = { ...baseEvent, signUpMembersOnly: true };
    const beforeOpen = new Date("2026-01-20T12:00:00Z");
    const afterDeadline = new Date("2026-02-21T12:00:00Z");

    expect(
      isRegistrationOpen(membersOnlyEvent, {
        isMember: false,
        isCommodore: true,
        now: beforeOpen,
      }),
    ).toBe(true);

    const state = evaluateRegistrationState(membersOnlyEvent, {
      isMember: false,
      isLoggedIn: true,
      isCommodore: true,
      now: beforeOpen,
    });
    expect(state.canRegisterNow).toBe(true);
    expect(state.membersOnlyBlocked).toBe(false);

    expect(
      isRegistrationOpen(membersOnlyEvent, {
        isMember: false,
        isCommodore: true,
        now: afterDeadline,
      }),
    ).toBe(false);

    expect(
      isRegistrationOpen(
        { ...membersOnlyEvent, signUpEnabled: false },
        { isMember: true, isCommodore: true, now: beforeOpen },
      ),
    ).toBe(false);
  });

  it("hides attendee list for events past the cutoff window", () => {
    const thirtyFiveDaysAfter = new Date(
      baseEvent.eventDateEnd.getTime() + 35 * 24 * 60 * 60 * 1000,
    );
    const pastState = evaluateRegistrationState(baseEvent, {
      isMember: true,
      now: thirtyFiveDaysAfter,
    });
    expect(pastState.showAttendeeList).toBe(false);
  });
});
