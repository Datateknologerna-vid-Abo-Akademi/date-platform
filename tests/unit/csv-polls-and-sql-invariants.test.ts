import { describe, expect, it, vi } from "vitest";
import { formatRegistrationDeadline } from "@/features/events/validation";
import {
  formatPollRestriction,
  getPollAdminStatusStyle,
  pollStatusLabel,
} from "@/features/polls/validation";
import { downloadCsvFile } from "@/lib/csv-download";

describe("CSV downloads and poll/event formatting", () => {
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
});
