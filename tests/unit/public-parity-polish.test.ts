import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatHomepageBookingTimeRange } from "@/components/home/HomepageBookings";
import {
  HOMEPAGE_BOOKINGS_LIMIT,
  HOMEPAGE_BOOKINGS_WINDOW_DAYS,
  selectHomepagePublicBookings,
} from "@/features/booking/homepage-bookings";
import { formatEventStartDateTime } from "@/features/events/display";
import {
  EXAM_FILES_PAGE_SIZE,
  extractExamFilename,
  filterAndPaginateExamFiles,
  parseExamFileSearch,
} from "@/features/exambank/filter";

const ROOT = path.resolve(import.meta.dirname, "../..");

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

describe("Homepage upcoming bookings projection and formatting", () => {
  it("filters to active non-cancelled bookings in the 7-day window, caps at 5, orders ascending, and strips PII", () => {
    const now = new Date("2026-10-10T10:00:00.000Z");
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;

    const makeRow = (id: string, offsetMs: number, overrides: Record<string, unknown> = {}) => ({
      id,
      title: `Booking ${id}`,
      startsAt: new Date(now.getTime() + offsetMs),
      endsAt: new Date(now.getTime() + offsetMs + 2 * hour),
      roomId: `room-${id}`,
      roomSlug: `slug-${id}`,
      roomNameSv: `Rum ${id}`,
      roomNameEn: `Room ${id}`,
      roomNameFi: `Tila ${id}`,
      status: "confirmed",
      roomIsActive: true,
      bookerName: "Secret Person",
      bookerEmail: "secret@example.com",
      purpose: "Private purpose note",
      cancelCode: "deadbeef1234",
      cancelCodeHash: "hash123",
      authorId: "user-1",
      ...overrides,
    });

    const rows = [
      makeRow("past", -2 * hour),
      makeRow("ongoing", -30 * 60 * 1000),
      makeRow("too-far", HOMEPAGE_BOOKINGS_WINDOW_DAYS * day + 1000),
      makeRow("cancelled", 2 * hour, { status: "cancelled" }),
      makeRow("inactive-room", 3 * hour, { roomIsActive: false }),
      makeRow("valid-6", 6 * day),
      makeRow("valid-3", 3 * day),
      makeRow("valid-1", 1 * hour),
      makeRow("valid-5", 5 * day),
      makeRow("valid-2", 2 * day),
      makeRow("valid-4", 4 * day),
    ];

    const projected = selectHomepagePublicBookings(rows, { now });

    expect(projected).toHaveLength(HOMEPAGE_BOOKINGS_LIMIT);
    expect(projected.map((item) => item.id)).toEqual([
      "valid-1",
      "valid-2",
      "valid-3",
      "valid-4",
      "valid-5",
    ]);

    for (const item of projected) {
      const keys = Object.keys(item).sort();
      expect(keys).toEqual([
        "endsAt",
        "id",
        "roomId",
        "roomNameEn",
        "roomNameFi",
        "roomNameSv",
        "roomSlug",
        "startsAt",
        "title",
      ]);
      expect("bookerName" in item).toBe(false);
      expect("bookerEmail" in item).toBe(false);
      expect("purpose" in item).toBe(false);
      expect("cancelCode" in item).toBe(false);
      expect("cancelCodeHash" in item).toBe(false);
      expect("authorId" in item).toBe(false);
    }
  });

  it("formats same-day, cross-day, and cross-year booking times in Europe/Helsinki without typographic dashes", () => {
    const nowMs = Date.parse("2026-10-10T08:00:00.000Z");
    const sameDay = formatHomepageBookingTimeRange(
      new Date("2026-10-10T11:00:00.000Z"),
      new Date("2026-10-10T13:30:00.000Z"),
      nowMs,
      "sv",
    );
    expect(sameDay).toBe("14:00-16:30");

    const overnight = formatHomepageBookingTimeRange(
      new Date("2026-10-10T19:00:00.000Z"),
      new Date("2026-10-10T23:00:00.000Z"),
      nowMs,
      "en",
    );
    expect(overnight).toBe("22:00-sun 11.10 02:00");

    const crossYear = formatHomepageBookingTimeRange(
      new Date("2026-12-31T20:00:00.000Z"),
      new Date("2026-12-31T23:30:00.000Z"),
      Date.parse("2026-12-30T10:00:00.000Z"),
      "en",
    );
    expect(crossYear).toBe("22:00-fri 1.1 2027 01:30");
    expect(sameDay).not.toMatch(/[\u2013\u2014]/);
    expect(overnight).not.toMatch(/[\u2013\u2014]/);
    expect(crossYear).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("Exam bank course detail search, filter, and pagination helpers", () => {
  it("parses and normalizes exam search params safely", () => {
    expect(parseExamFileSearch({})).toEqual({});
    expect(parseExamFileSearch({ q: "  calculus 2025  ", page: "2" })).toEqual({
      q: "calculus 2025",
      page: 2,
    });
    expect(parseExamFileSearch({ q: "   ", page: "1" })).toEqual({});
    expect(parseExamFileSearch({ page: "0" })).toEqual({});
    expect(parseExamFileSearch({ page: "-3" })).toEqual({});
    expect(parseExamFileSearch({ page: "abc" })).toEqual({});
    expect(parseExamFileSearch({ q: "x".repeat(200) }).q?.length).toBe(150);
  });

  it("extracts filenames and filters by title, filename, and Helsinki date with 15/page pagination", () => {
    expect(extractExamFilename("exambank/calculus/2025-final-exam.pdf")).toBe(
      "2025-final-exam.pdf",
    );
    expect(extractExamFilename("plain.pdf")).toBe("plain.pdf");
    expect(extractExamFilename("")).toBe("");

    const sampleFiles = Array.from({ length: 32 }, (_, idx) => ({
      id: `exam-${idx + 1}`,
      title: idx === 5 ? "Linear Algebra Midterm" : `Calculus Exam ${idx + 1}`,
      storageKey:
        idx === 12
          ? "exambank/course/special-appendix-solutions.pdf"
          : `exambank/course/exam-${idx + 1}.pdf`,
      createdAt:
        idx === 20 ? new Date("2025-03-09T10:00:00.000Z") : new Date("2026-11-15T10:00:00.000Z"),
    }));

    expect(EXAM_FILES_PAGE_SIZE).toBe(15);

    const page1 = filterAndPaginateExamFiles(sampleFiles, { page: 1 });
    expect(page1.total).toBe(32);
    expect(page1.filteredCount).toBe(32);
    expect(page1.totalPages).toBe(3);
    expect(page1.page).toBe(1);
    expect(page1.items).toHaveLength(15);

    const page3 = filterAndPaginateExamFiles(sampleFiles, { page: 99 });
    expect(page3.page).toBe(3);
    expect(page3.items).toHaveLength(2);

    const byTitle = filterAndPaginateExamFiles(sampleFiles, { query: "algebra midterm" });
    expect(byTitle.filteredCount).toBe(1);
    expect(byTitle.items[0]?.id).toBe("exam-6");

    const byFilename = filterAndPaginateExamFiles(sampleFiles, { query: "appendix-solutions" });
    expect(byFilename.filteredCount).toBe(1);
    expect(byFilename.items[0]?.id).toBe("exam-13");

    const byDateDot = filterAndPaginateExamFiles(sampleFiles, { query: "9.3.2025" });
    expect(byDateDot.filteredCount).toBe(1);
    expect(byDateDot.items[0]?.id).toBe("exam-21");

    const byDateIso = filterAndPaginateExamFiles(sampleFiles, { query: "2025-03-09" });
    expect(byDateIso.filteredCount).toBe(1);
    expect(byDateIso.items[0]?.id).toBe("exam-21");

    const noMatches = filterAndPaginateExamFiles(sampleFiles, { query: "nonexistent-course-xyz" });
    expect(noMatches.filteredCount).toBe(0);
    expect(noMatches.totalPages).toBe(1);
    expect(noMatches.page).toBe(1);
    expect(noMatches.items).toEqual([]);
  });
});

describe("Attendance overview i18n localization", () => {
  it("removes hardcoded English UI strings from /attendance/$slug/overview", () => {
    const src = readRepoFile("src/routes/attendance/$slug/overview.tsx");
    const forbiddenLiterals = [
      "Choose a valid Helsinki date and time.",
      "Enter a member email or username.",
      "Enter a guest name.",
      "No matching member was found for that email or username.",
      "Attendance event not found.",
      "Enter a member or guest to record.",
      "Live connection stopped:",
      "Connection stale:",
      "Retrying live connection every 5 seconds",
      "Add manual entry",
      "Attendee type",
      "Member email or username",
      "Email or username",
      "Change action",
      "Optional Helsinki timestamp",
      "Leave timestamp blank to record now",
      "Recording...",
      "Add entry",
      "Edit Helsinki timestamp",
      ">Save<",
      ">Time<",
      ">Member<",
      ">Guest<",
    ];
    for (const literal of forbiddenLiterals) {
      expect(src, `Hardcoded string still present: ${literal}`).not.toContain(literal);
    }
  });
});

describe("Booking board contact and Event self-service manage context", () => {
  it("renders shared BookingBoardContact across all four public booking routes", () => {
    const bookingRoutes = [
      "src/routes/booking/index.tsx",
      "src/routes/booking/$roomId.tsx",
      "src/routes/booking/mine.tsx",
      "src/routes/booking/cancel.tsx",
    ];
    for (const routeFile of bookingRoutes) {
      const src = readRepoFile(routeFile);
      expect(src, `${routeFile} should import BookingBoardContact`).toContain(
        'from "@/features/booking/BookingBoardContact"',
      );
      expect(src, `${routeFile} should render BookingBoardContact`).toContain(
        "<BookingBoardContact",
      );
    }
  });

  it("formats event start date/time in Helsinki timezone across sv, en, and fi", () => {
    const start = new Date("2026-10-15T15:00:00.000Z"); // 18:00 EEST
    expect(formatEventStartDateTime(start, "sv")).toBe("torsdag 15.10.2026 18:00");
    expect(formatEventStartDateTime(start, "en")).toBe("Thursday 15.10.2026 18:00");
    expect(formatEventStartDateTime(start, "fi")).toBe("torstai 15.10.2026 18:00");
  });

  it("displays event start date, avec inviter notice, and invoiced board contact email on event manage route", () => {
    const tokenRoute = readRepoFile("src/routes/events/$slug/change/$token.tsx");
    expect(tokenRoute).toContain("formatEventStartDateTime(state.event.eventDateStart, locale)");
    expect(tokenRoute).toContain("m.events_manage_avec_for({ name: state.avecForName })");
    expect(tokenRoute).toContain("associationEmail={associationEmail}");

    const sections = readRepoFile("src/features/events/components/ManagedRegistrationSections.tsx");
    expect(sections).toMatch(/href=\{`mailto:\$\{associationEmail\}`\}/);
    expect(sections).toContain("m.events_manage_cancel_invoiced_reason()");
    expect(sections).toContain("m.events_manage_cancel_invoiced_contact_prefix()");
  });
});
