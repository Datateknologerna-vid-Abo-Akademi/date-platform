import { describe, expect, it } from "vitest";
import {
  attendeeKey,
  attendeeLabel,
  buildAttendanceChangeToken,
  generateAttendanceTotp,
  getAttendanceEventStatus,
  isAttendanceEventListed,
  isSafeAttendanceNextUrl,
  timeUntilNextAttendanceCode,
  validateAttendanceEventTimes,
  verifyAttendanceTotp,
} from "@/features/attendance/validation";

describe("Attendance parity (TOTP drift, identity, listing windows, open-redirect guard)", () => {
  it("accepts current and drift=-1 TOTP codes, rejecting drift=-2 and future drift=+1", async () => {
    const secret = "attendance-secret-key";
    const nowMs = 1_760_000_015_000; // mid-window for 30s step

    const current = await generateAttendanceTotp(secret, 30, nowMs, 0);
    const prev1 = await generateAttendanceTotp(secret, 30, nowMs, -1);
    const prev2 = await generateAttendanceTotp(secret, 30, nowMs, -2);
    const next1 = await generateAttendanceTotp(secret, 30, nowMs, 1);

    expect(await verifyAttendanceTotp(secret, current, 30, nowMs)).toBe(true);
    expect(await verifyAttendanceTotp(secret, prev1, 30, nowMs)).toBe(true);
    expect(await verifyAttendanceTotp(secret, prev2, 30, nowMs)).toBe(false);
    expect(await verifyAttendanceTotp(secret, next1, 30, nowMs)).toBe(false);
    expect(await verifyAttendanceTotp(secret, "abcdef", 30, nowMs)).toBe(false);
  });

  it("computes remaining seconds until next TOTP step", () => {
    expect(timeUntilNextAttendanceCode(30, 30_000)).toBe(30);
    expect(timeUntilNextAttendanceCode(30, 42_000)).toBe(18);
    expect(timeUntilNextAttendanceCode(30, 59_000)).toBe(1);
  });

  it("namespaces member and non-member keys and preserves untranslated labels", () => {
    expect(attendeeKey({ kind: "user", id: "42" })).toBe("user-42");
    expect(attendeeKey({ kind: "non-member", id: "42" })).toBe("non-member-42");
    expect(attendeeLabel({ kind: "user", id: "42", displayName: "Ada Lovelace" })).toBe(
      "Ada Lovelace",
    );
    expect(attendeeLabel({ kind: "non-member", id: "7", name: "  Gäst  " })).toBe("Gäst");

    const ts = new Date("2026-11-11T16:30:00.123Z");
    expect(buildAttendanceChangeToken(ts, "chg-9")).toEqual({
      timestamp: "2026-11-11T16:30:00.123Z",
      changeId: "chg-9",
    });
  });

  it("validates event times, status, and 24-hour no-end public listing window", () => {
    const start = new Date("2026-11-11T16:00:00Z");
    const end = new Date("2026-11-11T18:00:00Z");

    expect(validateAttendanceEventTimes(start, end, 30)).toEqual({ ok: true });
    expect(validateAttendanceEventTimes(start, start, 30)).toEqual({
      ok: false,
      code: "end_not_after_start",
    });
    expect(validateAttendanceEventTimes(start, null, 0)).toEqual({
      ok: false,
      code: "invalid_code_validity",
    });

    expect(
      getAttendanceEventStatus({ startAt: start, endAt: end }, new Date("2026-11-11T15:00:00Z")),
    ).toBe("not_started");
    expect(
      getAttendanceEventStatus({ startAt: start, endAt: end }, new Date("2026-11-11T17:00:00Z")),
    ).toBe("ongoing");
    expect(
      getAttendanceEventStatus({ startAt: start, endAt: end }, new Date("2026-11-11T18:00:01Z")),
    ).toBe("ended");

    // Events with endAt stay listed until endAt
    expect(
      isAttendanceEventListed({ startAt: start, endAt: end }, new Date("2026-11-11T18:00:00Z")),
    ).toBe(true);
    expect(
      isAttendanceEventListed({ startAt: start, endAt: end }, new Date("2026-11-11T18:00:01Z")),
    ).toBe(false);

    // Events with no endAt stay listed for 24h after startAt
    expect(
      isAttendanceEventListed({ startAt: start, endAt: null }, new Date("2026-11-12T15:59:59Z")),
    ).toBe(true);
    expect(
      isAttendanceEventListed({ startAt: start, endAt: null }, new Date("2026-11-12T16:00:00Z")),
    ).toBe(false);
  });

  it("blocks open redirects in ?next= while allowing safe local and same-origin paths", () => {
    const origin = "https://datateknologerna.org";
    expect(isSafeAttendanceNextUrl("/polls/7/", origin)).toBe("/polls/7/");
    expect(isSafeAttendanceNextUrl("https://datateknologerna.org/polls/7/?x=1", origin)).toBe(
      "/polls/7/?x=1",
    );
    expect(isSafeAttendanceNextUrl("//evil.example/polls/7/", origin)).toBeNull();
    expect(isSafeAttendanceNextUrl("https://evil.example/polls/7/", origin)).toBeNull();
    expect(isSafeAttendanceNextUrl("javascript:alert(1)", origin)).toBeNull();
    expect(isSafeAttendanceNextUrl("/\\evil.example", origin)).toBeNull();
  });
});
