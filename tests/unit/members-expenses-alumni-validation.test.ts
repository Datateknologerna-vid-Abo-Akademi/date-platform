import { describe, expect, it } from "vitest";
import { computeNextAlumniMemberId } from "@/features/alumni/mapping";
import { sanitizeSheetCellValue } from "@/features/alumni/sheets";
import {
  ExpenseClaimInputSchema,
  MAX_EXPENSE_AMOUNT_CENTS,
  parsePositiveEurToCents,
} from "@/features/expenses/validation";
import { FeedbackSubmissionInputSchema } from "@/features/feedback/validation";
import { HarassmentReportInputSchema } from "@/features/harassment/validation";
import { UsernameSchema } from "@/features/members/validation";

describe("Members, alumni, expenses, harassment, and feedback validation", () => {
  describe("Expenses strict amount parsing and max amount", () => {
    it("parses valid positive EUR amounts into exact integer cents", () => {
      expect(parsePositiveEurToCents("25")).toBe(2500);
      expect(parsePositiveEurToCents("25,50")).toBe(2550);
      expect(parsePositiveEurToCents("25.5")).toBe(2550);
      expect(parsePositiveEurToCents("0.01")).toBe(1);
      expect(parsePositiveEurToCents("1000000")).toBe(MAX_EXPENSE_AMOUNT_CENTS);
      expect(parsePositiveEurToCents(" 12,05 ")).toBe(1205);
    });

    it("rejects truncated, malformed, zero, negative, and excessive EUR inputs", () => {
      expect(parsePositiveEurToCents("")).toBeNull();
      expect(parsePositiveEurToCents("0")).toBeNull();
      expect(parsePositiveEurToCents("0.00")).toBeNull();
      expect(parsePositiveEurToCents("-10.00")).toBeNull();
      expect(parsePositiveEurToCents("1,000.50")).toBeNull();
      expect(parsePositiveEurToCents("25abc")).toBeNull();
      expect(parsePositiveEurToCents("12.345")).toBeNull();
      expect(parsePositiveEurToCents("1000000.01")).toBeNull();
    });

    it("enforces MAX_EXPENSE_AMOUNT_CENTS in ExpenseClaimInputSchema", () => {
      const ok = ExpenseClaimInputSchema.safeParse({
        recipientName: "Alice",
        description: "Supplies",
        amountCents: MAX_EXPENSE_AMOUNT_CENTS,
        paymentMethod: "cash",
        bankAccount: "",
      });
      expect(ok.success).toBe(true);

      const tooBig = ExpenseClaimInputSchema.safeParse({
        recipientName: "Alice",
        description: "Supplies",
        amountCents: MAX_EXPENSE_AMOUNT_CENTS + 1,
        paymentMethod: "cash",
        bankAccount: "",
      });
      expect(tooBig.success).toBe(false);
    });
  });

  describe("Alumni spreadsheet formula neutralization and member ID allocation", () => {
    it("neutralizes spreadsheet formula prefixes without altering normal cells", () => {
      expect(sanitizeSheetCellValue('=HYPERLINK("https://evil.example")')).toBe(
        '\'=HYPERLINK("https://evil.example")',
      );
      expect(sanitizeSheetCellValue("+3584012345")).toBe("'+3584012345");
      expect(sanitizeSheetCellValue("-1+1")).toBe("'-1+1");
      expect(sanitizeSheetCellValue("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
      expect(sanitizeSheetCellValue("\tcmd")).toBe("'\tcmd");
      expect(sanitizeSheetCellValue("\rcmd")).toBe("'\rcmd");
      expect(sanitizeSheetCellValue("Ada")).toBe("Ada");
      expect(sanitizeSheetCellValue("ada@example.com")).toBe("ada@example.com");
      expect(sanitizeSheetCellValue(42)).toBe(42);
      expect(sanitizeSheetCellValue(true)).toBe(true);
      expect(sanitizeSheetCellValue(null)).toBe("");
    });

    it("computes the next alumni memberId using the max numeric ID across all rows", () => {
      expect(computeNextAlumniMemberId([["id", "email"]])).toBe(1);
      expect(
        computeNextAlumniMemberId([
          ["id", "email"],
          ["10", "a@example.com"],
          ["4", "b@example.com"],
          ["", "blank@example.com"],
          ["not-a-number", "bad@example.com"],
        ]),
      ).toBe(11);
    });
  });

  describe("Harassment & Feedback email length bounds and Member username schema", () => {
    it("rejects emails longer than 320 characters in harassment and feedback schemas", () => {
      const longEmail = `${"a".repeat(316)}@b.fi`;
      expect(longEmail.length).toBeGreaterThan(320);

      expect(
        HarassmentReportInputSchema.safeParse({
          email: longEmail,
          message: "Details",
          consent: true,
        }).success,
      ).toBe(false);

      expect(
        FeedbackSubmissionInputSchema.safeParse({
          email: longEmail,
          message: "Details",
          consent: true,
        }).success,
      ).toBe(false);
    });

    it("validates member usernames with UsernameSchema", () => {
      expect(UsernameSchema.safeParse("valid_user.1-a").success).toBe(true);
      expect(UsernameSchema.safeParse("bad user!").success).toBe(false);
    });
  });
});
