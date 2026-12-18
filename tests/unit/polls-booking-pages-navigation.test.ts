import { describe, expect, it } from "vitest";
import { minutesToTimeValue, timeValueToMinutes } from "@/features/booking/BookingRoomFields";
import {
  bookingRangeFromIso,
  bookingRangeLocals,
  EMPTY_BOOKING_RANGE,
} from "@/features/booking/time-range-helpers";
import { validateBookingWindow } from "@/features/booking/validation";
import {
  isReservedLuciaSlug,
  isSafeLuciaUrl,
  toSafeRenderedLuciaUrl,
} from "@/features/lucia/validation";
import {
  buildNavigationTree,
  extractPublicMediaStorageKey,
  isSafeOptionalHttpOrRelativeUrl,
  isValidStaticPageBackgroundImageKey,
  resolveStaticPageBackgroundImageUrlFromConfig,
  StaticPageInputSchema,
  toSafeCssBackgroundUrl,
} from "@/features/pages/validation";
import { getPollAdminStatus, isPollClosed, validatePollVote } from "@/features/polls/validation";
import type { AuthActor } from "@/platform/permissions";
import type { B2StorageConfig } from "@/platform/storage";

const ordinaryMember: AuthActor = {
  id: "u-ord",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: false,
};

const fakeB2Env: B2StorageConfig = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-public",
  B2_PRIVATE_BUCKET: "date-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/private",
  B2_PUBLIC_CUSTOM_DOMAIN: "media.datateknologerna.org",
};

describe("Polls, booking boundaries, static page backgrounds, and navigation safety", () => {
  describe("Polls voting and status semantics", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    const anyoneQuestion = {
      id: "q-anyone",
      restriction: "anyone",
      allowMultiple: false,
      requiredMultipleChoices: null,
      ended: false,
      publishedAt: new Date("2026-12-17T10:00:00Z"),
      closesAt: new Date("2026-12-17T18:00:00Z"),
    };
    const validChoices = new Set(["c-1", "c-2"]);

    it("enforces authentication and single-vote uniqueness on attendance-linked polls even when restriction is anyone", () => {
      expect(
        validatePollVote({
          question: anyoneQuestion,
          validChoiceIds: validChoices,
          selectedChoiceIds: ["c-1"],
          actor: null,
          hasAlreadyVoted: false,
          requiresRoomPresence: true,
          isPresentInRoom: false,
          now,
        }),
      ).toEqual({ ok: false, code: "not_authorized" });

      expect(
        validatePollVote({
          question: anyoneQuestion,
          validChoiceIds: validChoices,
          selectedChoiceIds: ["c-1"],
          actor: ordinaryMember,
          hasAlreadyVoted: true,
          requiresRoomPresence: true,
          isPresentInRoom: true,
          now,
        }),
      ).toEqual({ ok: false, code: "already_voted" });

      expect(
        validatePollVote({
          question: anyoneQuestion,
          validChoiceIds: validChoices,
          selectedChoiceIds: ["c-1"],
          actor: ordinaryMember,
          hasAlreadyVoted: false,
          requiresRoomPresence: true,
          isPresentInRoom: false,
          now,
        }),
      ).toEqual({ ok: false, code: "not_present" });

      expect(
        validatePollVote({
          question: anyoneQuestion,
          validChoiceIds: validChoices,
          selectedChoiceIds: ["c-1"],
          actor: ordinaryMember,
          hasAlreadyVoted: false,
          requiresRoomPresence: true,
          isPresentInRoom: true,
          now,
        }),
      ).toEqual({ ok: true, normalizedChoiceIds: ["c-1"] });
    });

    it("treats closesAt <= now as closed and distinguishes Draft, Scheduled, Open, and Ended", () => {
      expect(isPollClosed({ ended: false, closesAt: new Date("2026-12-17T12:00:00Z") }, now)).toBe(
        true,
      );
      expect(isPollClosed({ ended: false, closesAt: new Date("2026-12-17T12:00:01Z") }, now)).toBe(
        false,
      );
      expect(
        validatePollVote({
          question: { ...anyoneQuestion, closesAt: now },
          validChoiceIds: validChoices,
          selectedChoiceIds: ["c-1"],
          actor: null,
          hasAlreadyVoted: false,
          now,
        }),
      ).toEqual({ ok: false, code: "poll_ended" });

      expect(getPollAdminStatus({ publishedAt: null, closesAt: null, ended: false }, now)).toBe(
        "Draft",
      );
      expect(
        getPollAdminStatus(
          { publishedAt: new Date("2026-12-17T13:00:00Z"), closesAt: null, ended: false },
          now,
        ),
      ).toBe("Scheduled");
      expect(
        getPollAdminStatus(
          {
            publishedAt: new Date("2026-12-17T10:00:00Z"),
            closesAt: new Date("2026-12-17T14:00:00Z"),
            ended: false,
          },
          now,
        ),
      ).toBe("Open");
      expect(
        getPollAdminStatus(
          {
            publishedAt: new Date("2026-12-17T10:00:00Z"),
            closesAt: new Date("2026-12-17T11:59:59Z"),
            ended: false,
          },
          now,
        ),
      ).toBe("Ended");
    });
  });

  describe("Booking midnight (1440) and sub-minute boundary enforcement", () => {
    it("rejects bookings with seconds or milliseconds past bookableUntilMinutes", () => {
      // 2026-07-01 in Europe/Helsinki is UTC+3: 18:00 local = 15:00Z, 20:00 local = 17:00Z
      const now = new Date("2026-07-01T10:00:00Z");
      const base = {
        isNew: true,
        title: "Board meeting",
        bookerName: "Alice",
        hasAuthor: true,
        bookableFromMinutes: 8 * 60,
        bookableUntilMinutes: 20 * 60,
        closures: [],
        existingBookings: [],
        now,
      };

      expect(
        validateBookingWindow({
          ...base,
          startsAt: new Date("2026-07-01T15:00:00.000Z"),
          endsAt: new Date("2026-07-01T17:00:00.000Z"),
        }),
      ).toEqual({ ok: true });

      expect(
        validateBookingWindow({
          ...base,
          startsAt: new Date("2026-07-01T15:00:00.000Z"),
          endsAt: new Date("2026-07-01T17:00:30.000Z"),
        }),
      ).toEqual({ ok: false, code: "outside_bookable_hours" });

      expect(
        validateBookingWindow({
          ...base,
          startsAt: new Date("2026-07-01T15:00:00.000Z"),
          endsAt: new Date("2026-07-01T17:00:00.001Z"),
        }),
      ).toEqual({ ok: false, code: "outside_bookable_hours" });
    });

    it("allows bookings ending exactly at next-day 00:00 when bookableUntilMinutes is 1440 and rejects past midnight", () => {
      // 2026-07-01 21:00 Helsinki = 18:00Z; 2026-07-02 00:00 Helsinki = 2026-07-01T21:00:00.000Z
      const now = new Date("2026-07-01T10:00:00Z");
      const base = {
        isNew: true,
        title: "Evening session",
        bookerName: "Alice",
        hasAuthor: true,
        bookableFromMinutes: 8 * 60,
        bookableUntilMinutes: 1440,
        closures: [],
        existingBookings: [],
        now,
      };

      expect(
        validateBookingWindow({
          ...base,
          startsAt: new Date("2026-07-01T18:00:00.000Z"),
          endsAt: new Date("2026-07-01T21:00:00.000Z"),
        }),
      ).toEqual({ ok: true });

      expect(
        validateBookingWindow({
          ...base,
          startsAt: new Date("2026-07-01T18:00:00.000Z"),
          endsAt: new Date("2026-07-01T21:00:01.000Z"),
        }),
      ).toEqual({ ok: false, code: "outside_bookable_hours" });

      expect(minutesToTimeValue(1440)).toBe("24:00");
      expect(timeValueToMinutes("24:00")).toBe(1440);
      expect(
        bookingRangeLocals({
          ...EMPTY_BOOKING_RANGE,
          date: "2026-07-01",
          startTime: "21:00",
          endTime: "24:00",
        }),
      ).toEqual({
        startsAtLocal: "2026-07-01T21:00",
        endsAtLocal: "2026-07-02T00:00",
      });
      expect(bookingRangeFromIso("2026-07-01T18:00:00Z", "2026-07-01T21:00:00Z")).toMatchObject({
        date: "2026-07-01",
        startTime: "21:00",
        endTime: "00:00",
        overnight: true,
        multiDay: false,
      });
    });
  });

  describe("Static page background image validation and CSS URL safety", () => {
    it("accepts safe storage keys, safe root-relative paths, and clean http(s) URLs", () => {
      expect(isValidStaticPageBackgroundImageKey("")).toBe(true);
      expect(isValidStaticPageBackgroundImageKey("pages/hero.jpg")).toBe(true);
      expect(isValidStaticPageBackgroundImageKey("editor/banner.png")).toBe(true);
      expect(isValidStaticPageBackgroundImageKey("/images/bg.webp")).toBe(true);
      expect(isValidStaticPageBackgroundImageKey("https://cdn.example.org/bg.jpg")).toBe(true);
      expect(
        StaticPageInputSchema.safeParse({
          slug: "about",
          titleSv: "Om oss",
          backgroundImageKey: "pages/about.jpg",
        }).success,
      ).toBe(true);
    });

    it("rejects CSS injection, protocol-relative URLs, traversal, schemes, and control chars", () => {
      const badInputs = [
        'https://example.org/a.jpg") ; background: red; url("',
        "https://example.org/a.jpg) no-repeat",
        "//evil.example/bg.jpg",
        "/\\evil.example/bg.jpg",
        "/pages/../secret.jpg",
        "../secret.jpg",
        "pages/foo/../bar.jpg",
        "javascript:alert(1)",
        "javascript:foo",
        "data:image/svg+xml,<svg/>",
        "https://example.org/bg.jpg\nfoo",
      ];
      for (const bad of badInputs) {
        expect(isValidStaticPageBackgroundImageKey(bad), `expected reject: ${bad}`).toBe(false);
        expect(
          StaticPageInputSchema.safeParse({
            slug: "about",
            titleSv: "Om oss",
            backgroundImageKey: bad,
          }).success,
        ).toBe(false);
        expect(resolveStaticPageBackgroundImageUrlFromConfig(fakeB2Env, bad)).toBeNull();
      }
      expect(toSafeCssBackgroundUrl("javascript:alert(1)")).toBeNull();
      expect(toSafeCssBackgroundUrl("//evil.example/a.png")).toBeNull();
      expect(toSafeCssBackgroundUrl('https://example.org/a"b(c).png')).toBe(
        "https://example.org/a%22b%28c%29.png",
      );
    });
  });

  describe("Navigation cycles, URL validation, Lucia slug, and B2 key extraction", () => {
    it("breaks cycles in buildNavigationTree without infinite recursion", () => {
      const cyclicItems = [
        {
          id: "root",
          parentKey: null,
          labelSv: "Root",
          labelEn: null,
          labelFi: null,
          href: "",
          sortOrder: 1,
          membersOnly: false,
        },
        {
          id: "a",
          parentKey: "root",
          labelSv: "A",
          labelEn: null,
          labelFi: null,
          href: "/a",
          sortOrder: 1,
          membersOnly: false,
        },
        {
          id: "b",
          parentKey: "a",
          labelSv: "B",
          labelEn: null,
          labelFi: null,
          href: "/b",
          sortOrder: 1,
          membersOnly: false,
        },
        // Cycle back into root's child graph and self-cycle
        {
          id: "a",
          parentKey: "b",
          labelSv: "A dup",
          labelEn: null,
          labelFi: null,
          href: "/a",
          sortOrder: 2,
          membersOnly: false,
        },
        {
          id: "self",
          parentKey: "self",
          labelSv: "Self",
          labelEn: null,
          labelFi: null,
          href: "/self",
          sortOrder: 3,
          membersOnly: false,
        },
      ];
      const tree = buildNavigationTree(cyclicItems);
      expect(tree).toHaveLength(1);
      expect(tree[0]?.item.id).toBe("root");
      expect(tree[0]?.children.map((c) => c.item.id)).toEqual(["a"]);
      expect(tree[0]?.children[0]?.children.map((c) => c.item.id)).toEqual(["b"]);
      expect(tree[0]?.children[0]?.children[0]?.children).toEqual([]);
    });

    it("rejects // and /\\ in Ad banner and Lucia URLs and reserves the candidates slug", () => {
      for (const validator of [isSafeOptionalHttpOrRelativeUrl, isSafeLuciaUrl]) {
        expect(validator("")).toBe(true);
        expect(validator("https://example.org/vote")).toBe(true);
        expect(validator("/polls/abc")).toBe(true);
        expect(validator("//evil.example/phish")).toBe(false);
        expect(validator("/\\evil.example/phish")).toBe(false);
        expect(validator("javascript:alert(1)")).toBe(false);
        expect(validator("https://example.org/vote\r\n")).toBe(false);
      }

      expect(toSafeRenderedLuciaUrl("https://example.org/vote")).toBe("https://example.org/vote");
      expect(toSafeRenderedLuciaUrl("/polls/abc")).toBe("/polls/abc");
      expect(toSafeRenderedLuciaUrl("//evil.example")).toBeNull();
      expect(toSafeRenderedLuciaUrl("/\\evil.example")).toBeNull();
      expect(toSafeRenderedLuciaUrl("javascript:alert(1)")).toBeNull();

      expect(isReservedLuciaSlug("candidates")).toBe(true);
      expect(isReservedLuciaSlug("Candidates")).toBe(true);
      expect(isReservedLuciaSlug("kandidat-1")).toBe(false);
    });

    it("extracts safe relative B2 storage keys only for own public bucket URLs or raw safe keys", () => {
      expect(extractPublicMediaStorageKey(fakeB2Env, "pages/bg.jpg")).toBe("pages/bg.jpg");
      expect(
        extractPublicMediaStorageKey(
          fakeB2Env,
          "https://media.datateknologerna.org/date/public/editor/sponsor-1.png",
        ),
      ).toBe("editor/sponsor-1.png");
      expect(
        extractPublicMediaStorageKey(
          fakeB2Env,
          "https://s3.eu-central-003.backblazeb2.com/date-public/date/public/editor/lucia-1.jpg",
        ),
      ).toBe("editor/lucia-1.jpg");
      expect(extractPublicMediaStorageKey(fakeB2Env, "https://other.example/logo.png")).toBeNull();
      expect(extractPublicMediaStorageKey(fakeB2Env, "../escape.png")).toBeNull();
    });
  });
});
