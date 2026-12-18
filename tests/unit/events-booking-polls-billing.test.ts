import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { isValidFinnishReferenceNumber } from "@/features/billing/reference";
import {
  billingConfigDraftPayload,
  isValidSelectionPricesJson,
  parseBillingBasePriceEur,
  parseBillingDueDate,
} from "@/features/billing/validation";
import { timeValueToMinutes } from "@/features/booking/BookingRoomFields";
import {
  BOOKING_ATTEMPT_LIMIT,
  deriveBookingCancelCode,
  hashBookingCancelCode,
  validateRoomBookableHours,
} from "@/features/booking/validation";
import {
  EVENT_PASSCODE_ATTEMPT_LIMIT,
  EVENT_PASSCODE_LOCKOUT_SECONDS,
  eventPasscodeAttemptKey,
} from "@/features/events/service";
import {
  filterStoredPreferenceAnswers,
  parseStoredPreferenceRecord,
  sanitizeDynamicRegistrationPreferences,
} from "@/features/events/validation";
import {
  ANYONE_POLL_VOTE_LIMIT,
  ANYONE_POLL_VOTE_WINDOW_SECONDS,
  anyonePollVoteRateLimitKey,
} from "@/features/polls/validation";
import type { PlatformEnv } from "@/platform/env";
import { resolvePreviewEnv } from "@/platform/env";

describe("Events, booking, polls, and billing regressions", () => {
  it("drops unknown or stored-extra dynamic registration preference keys", () => {
    const fields = [
      {
        name: "diet",
        fieldType: "select",
        required: true,
        choices: ["Normal", "Vegan"],
      },
      { name: "photo_consent", fieldType: "checkbox", required: false },
    ];

    expect(
      sanitizeDynamicRegistrationPreferences(
        fields,
        JSON.stringify({ diet: "Normal", photo_consent: true, forged: "admin" }),
        { extra_key: "ignored" },
      ),
    ).toEqual({
      ok: true,
      cleaned: { diet: "Normal", photo_consent: true },
    });

    expect(
      sanitizeDynamicRegistrationPreferences([], JSON.stringify({ extra_key: "ignored" }), {
        another_extra: true,
      }),
    ).toEqual({ ok: true, cleaned: {} });
    expect(
      filterStoredPreferenceAnswers(fields, JSON.stringify({ diet: "Normal", forged: "admin" })),
    ).toEqual({ diet: "Normal" });

    expect(parseStoredPreferenceRecord("not json")).toEqual({});
    expect(parseStoredPreferenceRecord(JSON.stringify({ nested: { a: 1 }, plain: "ok" }))).toEqual({
      plain: "ok",
    });
  });

  it("shares one normalized event passcode bucket across verification paths", () => {
    expect(EVENT_PASSCODE_ATTEMPT_LIMIT).toBe(5);
    expect(EVENT_PASSCODE_LOCKOUT_SECONDS).toBe(15 * 60);
    expect(eventPasscodeAttemptKey("sitz", "203.0.113.7")).toBe(
      eventPasscodeAttemptKey("sitz", " 203.0.113.7 "),
    );
    expect(eventPasscodeAttemptKey("sitz", undefined)).toBe("event:passcode:attempts:sitz:unknown");
  });

  it("bounds anyone poll votes per client identity with exposed constants", () => {
    expect(ANYONE_POLL_VOTE_LIMIT).toBe(10);
    expect(ANYONE_POLL_VOTE_WINDOW_SECONDS).toBe(10 * 60);
    expect(anyonePollVoteRateLimitKey("poll-1", "user-1", "203.0.113.7")).toBe(
      "poll:anyone-vote:poll-1:user:user-1",
    );
    expect(anyonePollVoteRateLimitKey("poll-1", null, "203.0.113.7")).toBe(
      "poll:anyone-vote:poll-1:ip:203.0.113.7",
    );
  });

  it("validates merged room bookable hours and strict time inputs", () => {
    expect(validateRoomBookableHours(480, 1440)).toEqual({ ok: true });
    expect(validateRoomBookableHours(1440, 1440)).toEqual({
      ok: false,
      code: "invalid_bookable_hours",
    });
    expect(validateRoomBookableHours(480.5, 1200)).toEqual({
      ok: false,
      code: "invalid_bookable_hours",
    });
    expect(validateRoomBookableHours(480, 1500)).toEqual({
      ok: false,
      code: "invalid_bookable_hours",
    });

    expect(timeValueToMinutes("08:30")).toBe(510);
    expect(timeValueToMinutes("24:00")).toBe(1440);
    expect(timeValueToMinutes("")).toBeNull();
    expect(timeValueToMinutes("25:90")).toBeUndefined();
    expect(timeValueToMinutes("12:60")).toBeUndefined();
    expect(timeValueToMinutes("12abc")).toBeUndefined();
  });

  it("hashes cancel codes for indexed lookup while preserving derivation", async () => {
    expect(BOOKING_ATTEMPT_LIMIT).toBe(5);
    const cancelCode = await deriveBookingCancelCode("booking-secret", "booking-1");
    expect(cancelCode).toMatch(/^[0-9a-f]{12}$/);
    const hashed = await hashBookingCancelCode(` ${cancelCode.toUpperCase()} `);
    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashBookingCancelCode(cancelCode)).toBe(hashed);
    expect(hashed).not.toBe(await hashBookingCancelCode("different-code"));
  });

  it("rejects malformed billing form prices, dates, and JSON shapes", () => {
    expect(parseBillingBasePriceEur("15,50")).toEqual({ ok: true, cents: 1550 });
    expect(parseBillingBasePriceEur("15.5")).toEqual({ ok: true, cents: 1550 });
    expect(parseBillingBasePriceEur("15abc").ok).toBe(false);
    expect(parseBillingBasePriceEur("1,234.56").ok).toBe(false);
    expect(parseBillingBasePriceEur("-5").ok).toBe(false);
    expect(parseBillingBasePriceEur("100000.01")).toEqual({
      ok: false,
      error: "Base price is too large.",
    });

    expect(parseBillingDueDate("2026-02-30").ok).toBe(false);
    expect(parseBillingDueDate("").ok).toBe(false);
    expect(parseBillingDueDate("2026-12-31")).toEqual({
      ok: true,
      iso: "2026-12-31T23:59:59.000Z",
    });
    expect(isValidSelectionPricesJson('{"Vegan":2000}')).toBe(true);
    expect(isValidSelectionPricesJson('{"Vegan":"2000"}')).toBe(false);
    expect(isValidSelectionPricesJson("[1]")).toBe(false);

    const baseDraft = {
      eventId: "event-1",
      integrationType: "invoice" as const,
      basePriceEur: "15,00",
      currency: "eur",
      dueDate: "2026-12-31",
      priceSelector: "diet",
      selectionPricesJson: '{"Vegan":2000}',
    };
    const payload = billingConfigDraftPayload(baseDraft);
    expect(payload).toEqual({
      ok: true,
      eventId: "event-1",
      integrationType: "invoice",
      dueDate: "2026-12-31T23:59:59.000Z",
      basePriceCents: 1500,
      priceSelector: "diet",
      selectionPricesJson: '{"Vegan":2000}',
      currency: "EUR",
    });
    expect(billingConfigDraftPayload({ ...baseDraft, dueDate: "" }).ok).toBe(false);
    expect(billingConfigDraftPayload({ ...baseDraft, basePriceEur: "15abc" }).ok).toBe(false);
    expect(isValidFinnishReferenceNumber("0000")).toBe(false);
  });

  it("allows preview association switching only for exact local hostnames", () => {
    const baseEnv = { ASSOCIATION_ID: "date" } as unknown as PlatformEnv;
    const evil = new Headers({ host: "localhost.evil.example" });
    expect(resolvePreviewEnv(baseEnv, evil, "kk")).toBe(baseEnv);
    const spoofedIp = new Headers({ host: "127.0.0.1.evil.example" });
    expect(resolvePreviewEnv(baseEnv, spoofedIp, "kk")).toBe(baseEnv);

    const local = new Headers({ host: "localhost:5173" });
    expect(resolvePreviewEnv(baseEnv, local, "kk").ASSOCIATION_ID).toBe("kk");
    const ipv6 = new Headers({ host: "[::1]:8787" });
    expect(resolvePreviewEnv(baseEnv, ipv6, "kk").ASSOCIATION_ID).toBe("kk");
  });
});
