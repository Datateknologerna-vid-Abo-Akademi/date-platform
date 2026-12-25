import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as attendanceDisplay from "@/features/attendance/display";
import * as attendanceValidation from "@/features/attendance/validation";
import * as expensesDisplay from "@/features/expenses/display";
import * as expensesValidation from "@/features/expenses/validation";
import * as feedbackDisplay from "@/features/feedback/display";
import * as feedbackValidation from "@/features/feedback/validation";
import * as harassmentDisplay from "@/features/harassment/display";
import * as harassmentValidation from "@/features/harassment/validation";
import * as luciaDisplay from "@/features/lucia/display";
import * as luciaValidation from "@/features/lucia/validation";
import * as pagesDisplay from "@/features/pages/display";
import * as pagesValidation from "@/features/pages/validation";
import * as pollsDisplay from "@/features/polls/display";
import * as pollsValidation from "@/features/polls/validation";
import * as publicationsDisplay from "@/features/publications/display";
import * as publicationsValidation from "@/features/publications/validation";

const ROOT = path.resolve(import.meta.dirname, "../..");

const CLEANED_PUBLIC_ROUTES: Array<{ file: string; expectedImport: string }> = [
  { file: "src/routes/polls/index.tsx", expectedImport: "@/features/polls/display" },
  { file: "src/routes/polls/$pollId.tsx", expectedImport: "@/features/polls/display" },
  { file: "src/routes/expenses/index.tsx", expectedImport: "@/features/expenses/display" },
  { file: "src/routes/expenses/$claimId.tsx", expectedImport: "@/features/expenses/display" },
  { file: "src/routes/expenses/new.tsx", expectedImport: "@/features/expenses/display" },
  { file: "src/routes/publications/index.tsx", expectedImport: "@/features/publications/display" },
  {
    file: "src/features/publications/components/PublicationCollectionViews.tsx",
    expectedImport: "@/features/publications/display",
  },
  { file: "src/routes/forms.tsx", expectedImport: "@/features/feedback/display" },
  { file: "src/routes/social/harassment.tsx", expectedImport: "@/features/harassment/display" },
  { file: "src/routes/pages/$slug.tsx", expectedImport: "@/features/pages/display" },
  { file: "src/routes/lucia/candidates.tsx", expectedImport: "@/features/lucia/display" },
  { file: "src/routes/lucia/$slug.tsx", expectedImport: "@/features/lucia/display" },
  { file: "src/routes/attendance/index.tsx", expectedImport: "@/features/attendance/display" },
  {
    file: "src/routes/attendance/$slug/index.tsx",
    expectedImport: "@/features/attendance/display",
  },
];

const CLEANED_CLIENT_HELPERS = [
  "src/routes/publications/$slug.tsx",
  "src/features/expenses/uploads.ts",
  "src/features/attendance/MeetingScanner.tsx",
];

const DISPLAY_MODULES = [
  "src/features/polls/display.ts",
  "src/features/expenses/display.ts",
  "src/features/publications/display.ts",
  "src/features/feedback/display.ts",
  "src/features/harassment/display.ts",
  "src/features/pages/display.ts",
  "src/features/lucia/display.ts",
  "src/features/attendance/display.ts",
];

describe("Public route Zod and validation isolation", () => {
  it("keeps cleaned public routes and client helpers free of validation and Zod imports", () => {
    for (const { file, expectedImport } of CLEANED_PUBLIC_ROUTES) {
      const src = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(src, `${file} should import ${expectedImport}`).toContain(`from "${expectedImport}"`);
      expect(src, `${file} must not import */validation`).not.toMatch(
        /from\s+["'][^"']*\/validation["']/,
      );
      expect(src, `${file} must not import zod`).not.toMatch(/from\s+["']zod["']/);
    }

    for (const file of CLEANED_CLIENT_HELPERS) {
      const src = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(src, `${file} must not import validation`).not.toMatch(
        /from\s+["'][^"']*\/validation["']/,
      );
      expect(src, `${file} must not import zod`).not.toMatch(/from\s+["']zod["']/);
    }
  });

  it("keeps extracted display modules free of Zod and validation imports", () => {
    for (const file of DISPLAY_MODULES) {
      const src = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(src, `${file} must not import zod`).not.toMatch(/from\s+["']zod["']/);
      expect(src, `${file} must not import validation`).not.toMatch(
        /from\s+["'][^"']*\/validation["']/,
      );
    }
  });

  it("re-exports every extracted display symbol from its feature validation module", () => {
    expect(pollsValidation.formatPollRestriction).toBe(pollsDisplay.formatPollRestriction);
    expect(pollsValidation.isPollClosed).toBe(pollsDisplay.isPollClosed);

    expect(expensesValidation.ALLOWED_RECEIPT_EXTENSIONS).toBe(
      expensesDisplay.ALLOWED_RECEIPT_EXTENSIONS,
    );
    expect(expensesValidation.ALLOWED_SIGNATURE_EXTENSIONS).toBe(
      expensesDisplay.ALLOWED_SIGNATURE_EXTENSIONS,
    );
    expect(expensesValidation.MAX_RECEIPTS_PER_CLAIM).toBe(expensesDisplay.MAX_RECEIPTS_PER_CLAIM);
    expect(expensesValidation.MAX_RECEIPT_BYTES).toBe(expensesDisplay.MAX_RECEIPT_BYTES);
    expect(expensesValidation.MAX_TOTAL_RECEIPT_BYTES).toBe(
      expensesDisplay.MAX_TOTAL_RECEIPT_BYTES,
    );
    expect(expensesValidation.MAX_EXPENSE_AMOUNT_CENTS).toBe(
      expensesDisplay.MAX_EXPENSE_AMOUNT_CENTS,
    );
    expect(expensesValidation.parsePositiveEurToCents).toBe(
      expensesDisplay.parsePositiveEurToCents,
    );
    expect(expensesValidation.isValidIban).toBe(expensesDisplay.isValidIban);
    expect(expensesValidation.buildReceiptStorageKey).toBe(expensesDisplay.buildReceiptStorageKey);
    expect(expensesValidation.buildSignatureStorageKey).toBe(
      expensesDisplay.buildSignatureStorageKey,
    );
    expect(expensesValidation.formatExpenseStatus).toBe(expensesDisplay.formatExpenseStatus);
    expect(expensesValidation.formatPaymentMethod).toBe(expensesDisplay.formatPaymentMethod);

    expect(publicationsValidation.publicationPreview).toBe(publicationsDisplay.publicationPreview);
    expect(feedbackValidation.FEEDBACK_MAX_LENGTH).toBe(feedbackDisplay.FEEDBACK_MAX_LENGTH);
    expect(harassmentValidation.HARASSMENT_MAX_LENGTH).toBe(
      harassmentDisplay.HARASSMENT_MAX_LENGTH,
    );
    expect(pagesValidation.toSafeCssBackgroundUrl).toBe(pagesDisplay.toSafeCssBackgroundUrl);

    expect(luciaValidation.isSafeLuciaUrl).toBe(luciaDisplay.isSafeLuciaUrl);
    expect(luciaValidation.toSafeRenderedLuciaUrl).toBe(luciaDisplay.toSafeRenderedLuciaUrl);

    expect(attendanceValidation.getAttendanceEventStatus).toBe(
      attendanceDisplay.getAttendanceEventStatus,
    );
    expect(attendanceValidation.safeAttendanceReturn).toBe(attendanceDisplay.safeAttendanceReturn);
    expect(attendanceValidation.attendanceCode).toBe(attendanceDisplay.attendanceCode);
    expect(attendanceValidation.scannedAttendanceCode).toBe(
      attendanceDisplay.scannedAttendanceCode,
    );
  });
});
