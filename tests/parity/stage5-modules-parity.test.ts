import { describe, expect, it } from "vitest";
import {
  buildAlumniAdminNotification,
  buildAlumniUpdateTokenEmail,
  buildAlumniWelcomeEmail,
} from "@/features/alumni/emails";
import {
  buildAlumniCreateRow,
  buildAlumniUpdateCells,
  formatFinnishDate,
  generateAlumniReferenceNumber,
  MEMBER_COLUMNS,
} from "@/features/alumni/mapping";
import { parseAlumniSheetsConfig } from "@/features/alumni/sheets";
import { AlumniUpdateInputSchema } from "@/features/alumni/validation";
import {
  attendanceCode,
  generateAttendanceTotp,
  safeAttendanceReturn,
  scannedAttendanceCode,
  verifyAttendanceTotp,
} from "@/features/attendance/validation";
import { isValidFinnishReferenceNumber } from "@/features/billing/reference";
import {
  BOOKING_MAX_DURATION_MS,
  BOOKING_PAST_GRACE_MS,
  deriveRoomBookingCode,
  validateBookingWindow,
} from "@/features/booking/validation";
import { isCtfEnded, isCtfOpen, isPostMortemVisible } from "@/features/ctf/validation";
import {
  buildReceiptStorageKey,
  canTransitionExpenseStatus,
  ExpenseClaimInputSchema,
  formatIban,
  isValidIban,
} from "@/features/expenses/validation";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

describe("Stage 5: Booking parity rules", () => {
  it("derives deterministic 6-digit HMAC-SHA256 booking codes that change on generation rotation", async () => {
    const code1a = await deriveRoomBookingCode("super-secret", "room-axelia", 1);
    const code1b = await deriveRoomBookingCode("super-secret", "room-axelia", 1);
    const code2 = await deriveRoomBookingCode("super-secret", "room-axelia", 2);
    const otherRoom = await deriveRoomBookingCode("super-secret", "room-kaffis", 1);

    expect(code1a).toMatch(/^\d{6}$/);
    expect(code1a).toBe(code1b);
    expect(code2).not.toBe(code1a);
    expect(otherRoom).not.toBe(code1a);
  });

  it("enforces Django Booking.clean() rules: past grace, 7-day cap, closure before overlap, and touching intervals", () => {
    const now = new Date("2026-11-01T12:00:00Z");
    const validStart = new Date(now.getTime() + 60 * 60_000);
    const validEnd = new Date(validStart.getTime() + 2 * 60 * 60_000);

    expect(
      validateBookingWindow({
        isNew: true,
        title: "Board meeting",
        bookerName: "Alice",
        hasAuthor: false,
        startsAt: validStart,
        endsAt: validEnd,
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: true });

    // 10-minute past grace window is allowed; 11 minutes in past is rejected.
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Just started",
        bookerName: "Alice",
        hasAuthor: false,
        startsAt: new Date(now.getTime() - BOOKING_PAST_GRACE_MS + 1_000),
        endsAt: validEnd,
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: true });

    expect(
      validateBookingWindow({
        isNew: true,
        title: "Too old",
        bookerName: "Alice",
        hasAuthor: false,
        startsAt: new Date(now.getTime() - BOOKING_PAST_GRACE_MS - 60_000),
        endsAt: validEnd,
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: false, code: "start_in_past" });

    // Exceeds 7 days max duration.
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Week-long hackathon",
        bookerName: "Alice",
        hasAuthor: false,
        startsAt: validStart,
        endsAt: new Date(validStart.getTime() + BOOKING_MAX_DURATION_MS + 1_000),
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: false, code: "exceeds_max_duration" });

    // Closure is checked BEFORE overlapping bookings.
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Conflict both",
        bookerName: "Alice",
        hasAuthor: false,
        startsAt: validStart,
        endsAt: validEnd,
        closures: [{ startsAt: validStart, endsAt: validEnd }],
        existingBookings: [{ startsAt: validStart, endsAt: validEnd }],
        now,
      }),
    ).toEqual({ ok: false, code: "room_closed" });

    // Touching intervals (existing ends exactly when new starts) are permitted.
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Back-to-back",
        bookerName: "Alice",
        hasAuthor: false,
        startsAt: validEnd,
        endsAt: new Date(validEnd.getTime() + 60 * 60_000),
        closures: [],
        existingBookings: [{ startsAt: validStart, endsAt: validEnd }],
        now,
      }),
    ).toEqual({ ok: true });
  });
});

describe("Stage 5: Expenses parity rules", () => {
  it("validates and formats ISO 13616 IBANs accurately", () => {
    expect(isValidIban("FI21 1234 5600 0007 85")).toBe(true);
    expect(isValidIban("fi2112345600000785")).toBe(true);
    expect(formatIban("fi2112345600000785")).toBe("FI21 1234 5600 0007 85");
    expect(isValidIban("FI00 1234 5600 0007 85")).toBe(false);
    expect(isValidIban("NOT-AN-IBAN")).toBe(false);
  });

  it("generates opaque receipt B2 keys without leaking original filenames or unsafe extensions", () => {
    const safePdf = buildReceiptStorageKey("sensitive-person-name-receipt.PDF", 2026);
    expect(safePdf).toMatch(/^expenses\/receipts\/2026\/[0-9a-f-]{36}\.pdf$/);
    expect(safePdf).not.toContain("sensitive");

    const unsafeExe = buildReceiptStorageKey("malware.exe", 2026);
    expect(unsafeExe).toMatch(/^expenses\/receipts\/2026\/[0-9a-f-]{36}$/);
    expect(unsafeExe).not.toContain(".exe");
  });

  it("requires valid IBAN for bank claims, allows empty bankAccount for cash, and locks signed claims", () => {
    expect(
      ExpenseClaimInputSchema.safeParse({
        recipientName: "Alice",
        description: "Coffee for board",
        amountCents: 1250,
        paymentMethod: "bank",
        bankAccount: "",
      }).success,
    ).toBe(false);

    expect(
      ExpenseClaimInputSchema.safeParse({
        recipientName: "Alice",
        description: "Coffee for board",
        amountCents: 1250,
        paymentMethod: "bank",
        bankAccount: "FI21 1234 5600 0007 85",
      }).success,
    ).toBe(true);

    expect(
      ExpenseClaimInputSchema.safeParse({
        recipientName: "Alice",
        description: "Cash refund",
        amountCents: 500,
        paymentMethod: "cash",
      }).success,
    ).toBe(true);

    expect(canTransitionExpenseStatus({ isSigned: false, nextStatus: "rejected" })).toBe(true);
    expect(canTransitionExpenseStatus({ isSigned: true, nextStatus: "approved" })).toBe(true);
    expect(canTransitionExpenseStatus({ isSigned: true, nextStatus: "rejected" })).toBe(false);
    expect(canTransitionExpenseStatus({ isSigned: true, nextStatus: "pending" })).toBe(false);
  });
});

describe("Stage 5: Attendance TOTP parity rules", () => {
  it("accepts current step and drift=-1, while rejecting drift=-2 and future drift=+1", async () => {
    const secret = "meeting-secret-2026";
    const stepSeconds = 30;
    const nowMs = 1_760_000_045_000;

    const current = await generateAttendanceTotp(secret, stepSeconds, nowMs, 0);
    const prev = await generateAttendanceTotp(secret, stepSeconds, nowMs, -1);
    const tooOld = await generateAttendanceTotp(secret, stepSeconds, nowMs, -2);
    const future = await generateAttendanceTotp(secret, stepSeconds, nowMs, 1);

    expect(current).toMatch(/^\d{6}$/);
    expect(await verifyAttendanceTotp(secret, current, stepSeconds, nowMs)).toBe(true);
    expect(await verifyAttendanceTotp(secret, prev, stepSeconds, nowMs)).toBe(true);
    expect(await verifyAttendanceTotp(secret, tooOld, stepSeconds, nowMs)).toBe(false);
    expect(await verifyAttendanceTotp(secret, future, stepSeconds, nowMs)).toBe(false);
    expect(await verifyAttendanceTotp(secret, "abcdef", stepSeconds, nowMs)).toBe(false);
  });
});

describe("Stage 5: CTF visibility parity rules", () => {
  it("requires authenticated user, ended CTF, and published post-mortem", () => {
    const startDate = new Date("2026-10-01T12:00:00Z");
    const endDate = new Date("2026-10-02T12:00:00Z");
    const publishedAt = new Date("2026-10-01T10:00:00Z");
    const duringCtf = new Date("2026-10-01T18:00:00Z");
    const afterCtf = new Date("2026-10-02T18:00:00Z");

    expect(isCtfOpen({ startDate, publishedAt }, duringCtf)).toBe(true);
    expect(isCtfEnded({ endDate }, duringCtf)).toBe(false);
    expect(isCtfEnded({ endDate }, afterCtf)).toBe(true);

    // Hidden while CTF is still running.
    expect(
      isPostMortemVisible({
        isAuthenticated: true,
        ctf: { endDate, publishedAt },
        postMortem: { publishedAt: duringCtf },
        now: duringCtf,
      }),
    ).toBe(false);

    // Hidden when parent CTF is unpublished.
    expect(
      isPostMortemVisible({
        isAuthenticated: true,
        ctf: { endDate, publishedAt: null },
        postMortem: { publishedAt: endDate },
        now: afterCtf,
      }),
    ).toBe(false);

    // Hidden for anonymous visitor even after CTF ended.
    expect(
      isPostMortemVisible({
        isAuthenticated: false,
        ctf: { endDate, publishedAt },
        postMortem: { publishedAt: endDate },
        now: afterCtf,
      }),
    ).toBe(false);

    // Hidden when post-mortem itself is unpublished.
    expect(
      isPostMortemVisible({
        isAuthenticated: true,
        ctf: { endDate, publishedAt },
        postMortem: { publishedAt: null },
        now: afterCtf,
      }),
    ).toBe(false);

    // Visible when all gates are satisfied.
    expect(
      isPostMortemVisible({
        isAuthenticated: true,
        ctf: { endDate, publishedAt },
        postMortem: { publishedAt: endDate },
        now: afterCtf,
      }),
    ).toBe(true);
  });
});

describe("Stage 5: Django -> D1 migration mappers", () => {
  it("maps booking, expenses, alumni, attendance, CTF, klotterplanket, and lucia records deterministically", () => {
    const dump: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 10,
        fields: {
          username: "treasurer",
          email: "treasurer@abo.fi",
          first_name: "T",
          last_name: "Kassor",
          is_active: true,
        },
      },
      {
        model: "booking.room",
        pk: 1,
        fields: { slug: "axelia", name_sv: "Axelia", code_generation: 3, is_active: true },
      },
      {
        model: "booking.closure",
        pk: 2,
        fields: {
          room: 1,
          start: "2026-12-24T00:00:00Z",
          end: "2026-12-26T00:00:00Z",
          description: "Christmas",
        },
      },
      {
        model: "booking.booking",
        pk: 3,
        fields: {
          room: 1,
          author: 10,
          title: "Board sync",
          booker_name: "T Kassor",
          booker_email: "treasurer@abo.fi",
          description: "Monthly meeting",
          start: "2026-11-10T16:00:00Z",
          end: "2026-11-10T18:00:00Z",
        },
      },
      {
        model: "expenses.expenseclaim",
        pk: 4,
        fields: {
          submitted_by: 10,
          recipient_name: "T Kassor",
          description: "Snacks",
          amount: "24.90",
          payment_method: "bank",
          bank_account: "FI21 1234 5600 0007 85",
          status: "approved",
          signed_by: 10,
          treasurer_signature_date: "2026-11-05T10:00:00Z",
        },
      },
      {
        model: "expenses.expensereceipt",
        pk: 5,
        fields: {
          claim: 4,
          file: "expenses/receipts/2026/opaque-uuid.pdf",
          size_bytes: 12345,
        },
      },
      {
        model: "alumni.alumniemailrecipient",
        pk: 6,
        fields: { email: "alumn@abo.fi" },
      },
      {
        model: "attendance.attendanceevent",
        pk: 7,
        fields: {
          slug: "hostmote-2026",
          title: "Höstmöte 2026",
          start_datetime: "2026-11-15T17:00:00Z",
          end_datetime: "2026-11-15T20:00:00Z",
          code_secret: "totp-secret-hex",
          code_validity_time: 30,
        },
      },
      {
        model: "ctf.ctf",
        pk: 8,
        fields: {
          slug: "date-ctf-2026",
          title_sv: "DaTe CTF 2026",
          start_date: "2026-10-01T12:00:00Z",
          end_date: "2026-10-02T12:00:00Z",
          published_time: "2026-09-20T12:00:00Z",
        },
      },
      {
        model: "ctf.flag",
        pk: 9,
        fields: {
          ctf: 8,
          slug: "warmup",
          title: "Warmup",
          flag: "DATE{hello_world}",
          solver: 10,
          solved_date: "2026-10-01T12:05:00Z",
        },
      },
      {
        model: "ctf.postmortem",
        pk: 11,
        fields: {
          ctf: 8,
          overview: "Writeups for 2026",
          published_time: "2026-10-03T12:00:00Z",
        },
      },
      {
        model: "attendance.nonmemberattendee",
        pk: 14,
        fields: { name: "Gäst Gästsson" },
      },
      {
        model: "attendance.attendancechange",
        pk: 15,
        fields: {
          event: 7,
          non_member: 14,
          type: 0,
          timestamp: "2026-11-15T17:05:00Z",
        },
      },
      {
        model: "ctf.guess",
        pk: 16,
        fields: {
          ctf: 8,
          flag: 9,
          user: 10,
          guess: "DATE{hello_world}",
          correct: true,
          timestamp: "2026-10-01T12:05:00Z",
        },
      },
      {
        model: "exambank.exambankaccesssettings",
        pk: 17,
        fields: { require_sign_in: false, password_hash: "pbkdf2_sha256$1$salt$hash" },
      },
      {
        model: "klotterplanket.post",
        pk: 12,
        fields: {
          pseudonym: "SF-Gulis",
          content: "Hej alla!",
          created_at: "2026-11-01T10:00:00Z",
        },
      },
      {
        model: "lucia.candidate",
        pk: 13,
        fields: {
          slug: "kandidat-1",
          title: "Kandidat 1",
          content: "Presentation",
          published_time: "2026-11-20T10:00:00Z",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(dump, "date", 1_760_000_000_000);
    expect(report.counts.bookingRooms).toBe(1);
    expect(report.counts.roomClosures).toBe(1);
    expect(report.counts.roomBookings).toBe(1);
    expect(report.counts.expenseClaims).toBe(1);
    expect(report.counts.expenseReceipts).toBe(1);
    expect(report.counts.alumniRecipients).toBe(1);
    expect(report.counts.attendanceEvents).toBe(1);
    expect(report.counts.attendanceNonMembers).toBe(1);
    expect(report.counts.attendanceChanges).toBe(1);
    expect(report.counts.examBankSettings).toBe(1);
    expect(report.counts.ctfEvents).toBe(1);
    expect(report.counts.ctfFlags).toBe(1);
    expect(report.counts.ctfPostMortems).toBe(1);
    expect(report.counts.ctfGuesses).toBe(1);
    expect(report.counts.klotterPosts).toBe(1);
    expect(report.counts.luciaCandidates).toBe(1);

    const sql = report.statements.map((s) => s.sql).join("\n");
    expect(sql).toContain("INSERT INTO bookable_rooms");
    expect(sql).toContain("INSERT INTO room_closures");
    expect(sql).toContain("INSERT INTO room_bookings");
    expect(sql).toContain("INSERT INTO expense_claims");
    expect(sql).toContain("2490"); // 24.90 EUR in cents
    expect(sql).toContain("INSERT INTO expense_receipts");
    expect(sql).toContain("INSERT INTO alumni_email_recipients");
    expect(sql).toContain("INSERT INTO attendance_events");
    expect(sql).toContain("INSERT INTO attendance_changes");
    expect(sql).toContain("INSERT INTO ctf_guesses");
    expect(sql).toContain("INSERT INTO exam_bank_settings");
    expect(sql).toContain("INSERT INTO ctf_events");
    expect(sql).toContain("DATE{hello_world}");
    expect(sql).toContain("INSERT INTO ctf_post_mortems");
    expect(sql).toContain("INSERT INTO klotter_posts");
    expect(sql).toContain("INSERT INTO lucia_candidates");
  });
});

it("keeps alumni updates sparse and preserves explicit newsletter opt-out", () => {
  const input = {
    token: "example",
    consent: true,
    firstName: "  ",
    country: "",
    employer: " Test ",
    alumniNewsletterConsent: false,
  };
  expect(AlumniUpdateInputSchema.parse(input).payload).toEqual({
    employer: "Test",
    alumniNewsletterConsent: false,
  });
  expect(AlumniUpdateInputSchema.safeParse({ token: "example", consent: true }).success).toBe(
    false,
  );
  expect(AlumniUpdateInputSchema.safeParse({ ...input, consent: false }).success).toBe(false);
});

it("accepts only local return paths and meeting-specific QR links", () => {
  expect(safeAttendanceReturn("/polls/42?from=meeting")).toBe("/polls/42?from=meeting");
  for (const bad of [
    "//outside.test",
    "https://outside.test",
    "/..//outside.test",
    "/\\outside.test",
  ])
    expect(safeAttendanceReturn(bad)).toBeUndefined();
  expect(attendanceCode(123)).toBe("000123");
  const origin = "https://example.org";
  const qr = `${origin}/attendance/meeting?code=000123`;
  expect(scannedAttendanceCode(qr, origin, "meeting")).toBe("000123");
  expect(scannedAttendanceCode(qr, origin, "other")).toBeUndefined();
  expect(scannedAttendanceCode(qr, "https://other.example", "meeting")).toBeUndefined();
});

describe("Alumni Google Sheets parity helpers", () => {
  it("parses the legacy ALUMNI_SETTINGS JSON shape and rejects invalid config", () => {
    const valid = parseAlumniSheetsConfig({
      ALUMNI_SETTINGS: JSON.stringify({
        auth: {
          client_email: "bot@example.iam.gserviceaccount.com",
          private_key: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n",
        },
        sheet: "sheet-123",
      }),
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.config.clientEmail).toBe("bot@example.iam.gserviceaccount.com");
      expect(valid.config.sheetId).toBe("sheet-123");
      expect(valid.config.privateKey).toContain("-----BEGIN PRIVATE KEY-----\nabc");
    }

    expect(parseAlumniSheetsConfig({ ALUMNI_SETTINGS: "" })).toEqual({
      ok: false,
      reason: "not_configured",
    });
    expect(parseAlumniSheetsConfig({ ALUMNI_SETTINGS: "not-json" })).toEqual({
      ok: false,
      reason: "invalid_config",
    });
    expect(
      parseAlumniSheetsConfig({ ALUMNI_SETTINGS: JSON.stringify({ auth: {}, sheet: "" }) }),
    ).toEqual({ ok: false, reason: "invalid_config" });
  });

  it("builds the legacy 18-column member row and update cells in Finnish date format", () => {
    expect(formatFinnishDate(new Date("2026-12-14T10:30:00Z"))).toBe("14.12.2026");
    const reference = generateAlumniReferenceNumber();
    expect(isValidFinnishReferenceNumber(reference)).toBe(true);

    const row = buildAlumniCreateRow({
      memberId: 4,
      email: "ada@example.com",
      fullName: "Ada Lovelace",
      graduationYear: 2022,
      payload: {
        firstName: "Ada",
        lastName: "Lovelace",
        address: "Arken",
        zip: "20500",
        city: "Åbo",
        country: "Finland",
        employer: "Cloudflare",
        workTitle: "Engineer",
        phoneNumber: "+358 40 123",
        tfifMembership: "ja",
        alumniNewsletterConsent: true,
      },
      reference,
      createdAt: new Date("2026-12-14T10:30:00Z"),
    });
    expect(row).toEqual([
      4,
      "Ada",
      "Lovelace",
      "Arken",
      "20500",
      "Åbo",
      "Finland",
      "Cloudflare",
      "Engineer",
      "+358 40 123",
      "ada@example.com",
      "ja",
      true,
      2022,
      "14.12.2026",
      "14.12.2026",
      0,
      reference,
    ]);

    const updates = buildAlumniUpdateCells({
      rowNumber: 3,
      graduationYear: 2022,
      payload: { city: "Helsinki", alumniNewsletterConsent: false, employer: "" },
      createdAt: new Date("2026-12-15T10:30:00Z"),
    });
    expect(updates).toEqual([
      { row: 3, column: MEMBER_COLUMNS.city, value: "Helsinki" },
      { row: 3, column: MEMBER_COLUMNS.alumniNewsletterConsent, value: false },
      { row: 3, column: MEMBER_COLUMNS.yearOfAdmission, value: "2022" },
      { row: 3, column: MEMBER_COLUMNS.updatedDate, value: "15.12.2026" },
    ]);
  });

  it("renders alumni welcome, admin, and update-token email content with the reference and link", () => {
    const association = ASSOCIATIONS.date;
    const welcome = buildAlumniWelcomeEmail({
      association,
      to: "ada@example.com",
      fullName: "Ada Lovelace",
      reference: "240000001",
    });
    const alumniName = association.alumni?.name ?? "Alumni";
    const alumniShort = association.alumni?.shortName ?? "Alumni";
    expect(welcome.subject).toContain(alumniShort);
    expect(welcome.subject).toContain("Betalningsinstruktioner");
    expect(welcome.textBody).toContain("240000001");
    expect(welcome.textBody).toContain(alumniName);

    const admin = buildAlumniAdminNotification({
      association,
      to: "board@example.com",
      fullName: "Ada Lovelace",
      email: "ada@example.com",
      operation: "CREATE",
    });
    expect(admin.subject).toBe(`${alumniShort} - Ny medlem Ada Lovelace`);
    expect(admin.textBody).toContain("ada@example.com");

    const update = buildAlumniUpdateTokenEmail({
      association,
      to: "ada@example.com",
      token: "token-123",
    });
    expect(update.textBody).toContain(`${association.siteUrl}/alumni/update/token-123`);
    expect(update.textBody).toContain("24 timmar");
  });
});
