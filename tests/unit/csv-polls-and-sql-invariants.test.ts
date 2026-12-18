import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { formatRegistrationDeadline } from "@/features/events/validation";
import {
  formatPollRestriction,
  getPollAdminStatusStyle,
  pollStatusLabel,
} from "@/features/polls/validation";
import { downloadCsvFile } from "@/lib/csv-download";

const ROOT = path.resolve(import.meta.dirname, "../..");

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

describe("CSV downloads, poll formatting, and SQL query invariants", () => {
  it("downloads CSV content through the shared downloadCsvFile helper", () => {
    const click = vi.fn();
    const remove = vi.fn();
    const appendChild = vi.fn();
    const anchor = { href: "", download: "", click, remove };
    const createObjectURL = vi.fn(() => "blob:test-csv");
    const revokeObjectURL = vi.fn();

    vi.stubGlobal("document", {
      createElement: vi.fn(() => anchor),
      body: { appendChild },
    });
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

    try {
      downloadCsvFile("a,b\n1,2\n", "report.csv");
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(anchor.href).toBe("blob:test-csv");
      expect(anchor.download).toBe("report.csv");
      expect(appendChild).toHaveBeenCalledWith(anchor);
      expect(click).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:test-csv");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("formats registration deadlines in Europe/Helsinki and rejects invalid dates", () => {
    expect(formatRegistrationDeadline("2026-10-15T15:30:00.000Z")).toBe("15.10.2026 18:30");
    expect(formatRegistrationDeadline("not-a-date")).toBe("");
  });

  it("formats poll restrictions and admin poll status labels consistently", () => {
    expect(formatPollRestriction("anyone", "sv")).toBe("Alla");
    expect(formatPollRestriction("members", "en")).toBe("Members");
    expect(formatPollRestriction("ordinary_members", "fi")).toBe("Varsinaiset jäsenet");
    expect(formatPollRestriction("voting_members", "en")).toBe("Voting members");
    expect(formatPollRestriction("custom", "sv")).toBe("custom");

    expect(pollStatusLabel("draft")).toBe("Draft");
    expect(pollStatusLabel("scheduled")).toBe("Scheduled");
    expect(pollStatusLabel("open")).toBe("Open");
    expect(pollStatusLabel("ended")).toBe("Ended");
    expect(getPollAdminStatusStyle("Open")).toEqual({
      tone: "success",
      dotClass: "bg-emerald-500",
    });
    expect(getPollAdminStatusStyle("Ended")).toEqual({
      tone: "warning",
      dotClass: "bg-amber-500",
    });
  });

  it("uses SQL window functions for attendance presence and attendee seat positions", () => {
    const attendance = readSource("src/features/attendance/service.ts");
    expect(attendance).toContain("ROW_NUMBER() OVER");
    expect(attendance).not.toContain("async function listAttendanceTimelineRows");

    const events = readSource("src/features/events/service.ts");
    expect(events).toContain("ROW_NUMBER() OVER (ORDER BY attendee_nr ASC, created_at ASC) - 1");
    expect(events).not.toContain("FROM event_attendees AS earlier");
  });

  it("eliminates dead functions, LOWER() slug predicates, and redundant admin route RPCs", () => {
    const pagesService = readSource("src/features/pages/service.ts");
    expect(pagesService).not.toMatch(/\bfunction listNewsAdmin\b/);
    expect(pagesService).not.toMatch(/lower\([^)]*newsCategories\.slug/);

    const eventsServerFns = readSource("src/features/events/server-fns.ts");
    expect(eventsServerFns).not.toContain("exportEventInvoicesCsvFn");
    expect(eventsServerFns).toContain("countActiveBookableRooms");
    expect(eventsServerFns).toContain("listAdminEventParentOptionsFn");

    const billingService = readSource("src/features/billing/service.ts");
    expect(billingService).toContain("isNull(eventBillingConfigurations.id)");

    const navDetail = readSource("src/routes/admin/navigation.$itemId.tsx");
    expect(navDetail).not.toContain("getNavigationItemAdminFn");

    const pollDetail = readSource("src/routes/admin/polls.$questionId.tsx");
    expect(pollDetail).not.toContain("const fresh = await getPollAdminFn");

    const luciaNew = readSource("src/routes/admin/lucia.new.tsx");
    expect(luciaNew).not.toContain("listLuciaCandidatesAdminPageFn");

    const instagramNew = readSource("src/routes/admin/instagram.new.tsx");
    expect(instagramNew).not.toContain("listInstagramEmbedsAdminPageFn");
  });

  it("consolidates CSV downloads across admin and attendance routes", () => {
    const csvRoutes = [
      "src/routes/admin/events.index.tsx",
      "src/routes/admin/billing.index.tsx",
      "src/routes/admin/billing.$eventId.tsx",
      "src/routes/admin/billing.invoices.tsx",
      "src/routes/attendance/$slug/overview.tsx",
    ];
    for (const file of csvRoutes) {
      const content = readSource(file);
      expect(content, file).toContain("downloadCsvFile");
      expect(content, file).not.toContain("URL.createObjectURL");
    }
  });
});
