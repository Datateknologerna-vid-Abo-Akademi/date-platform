import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

const ROOT = resolve(import.meta.dirname, "../..");

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(ROOT, relativePath), "utf8");
}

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

    it("enforces UsernameSchema on admin member create and update validators", () => {
      expect(UsernameSchema.safeParse("valid_user.1-a").success).toBe(true);
      expect(UsernameSchema.safeParse("bad user!").success).toBe(false);

      const serverFns = readRepoFile("src/features/members/server-fns.ts");
      expect(serverFns).toMatch(/createAdminMemberFn[\s\S]*?username:\s*UsernameSchema/);
      expect(serverFns).toMatch(/updateAdminMemberFn[\s\S]*?username:\s*UsernameSchema/);
    });
  });

  describe("Structural regression checks for admin guards and forms", () => {
    it("gates admin expense review buttons behind expenses.claim.review or expenses.claim.change", () => {
      const routeSource = readRepoFile("src/routes/admin/expenses.$claimId.tsx");
      expect(routeSource).toContain('permissions.has("expenses.claim.review")');
      expect(routeSource).toContain('permissions.has("expenses.claim.change")');
      expect(routeSource).not.toContain("canReview: result.canReview");
    });

    it("adds remountDeps on /alumni/update/$token and fixes epoch date check on feedback settings", () => {
      const tokenRoute = readRepoFile("src/routes/alumni/update/$token.tsx");
      expect(tokenRoute).toContain("remountDeps: ({ params }) => params");

      const feedbackSettings = readRepoFile("src/routes/admin/feedback.settings.tsx");
      expect(feedbackSettings).toContain("new Date(intro.updatedAt).getTime() > 0");
    });

    it("uses /admin/feedback/<id> notification URL and omits notifiedCount from public submitFeedbackFn", () => {
      const fbService = readRepoFile("src/features/feedback/service.ts");
      expect(fbService).toMatch(/\/admin\/feedback\/\$\{encodeURIComponent\(id\)\}/);
      expect(fbService).not.toContain("/admin/feedback?id=");

      const fbServerFns = readRepoFile("src/features/feedback/server-fns.ts");
      expect(fbServerFns).toContain(
        "return { ok: true as const, id: submission.id, auditLabel: submission.auditLabel };",
      );
      expect(fbServerFns).not.toContain("return { ok: true as const, ...submission };");
    });

    it("protects bulk member staff group removal and superuser bulk updates", () => {
      const memberServerFns = readRepoFile("src/features/members/server-fns.ts");
      expect(memberServerFns).not.toContain(
        "if (target.isSuperuser && !data.isActive && !actor.isSuperuser)",
      );
      expect(memberServerFns).not.toContain("if (data.enabled && !actor.isSuperuser)");
    });

    it("gates GitHub OAuth sign-in button on githubEnabled in /login", () => {
      const authServerFns = readRepoFile("src/platform/auth/server-fns.ts");
      expect(authServerFns).toContain("export const getLoginOptionsFn");
      expect(authServerFns).toContain("githubEnabled:");

      const loginRoute = readRepoFile("src/routes/login.tsx");
      expect(loginRoute).toContain("loader: async () => getLoginOptionsFn()");
      expect(loginRoute).toContain("githubEnabled ? (");
      expect(loginRoute).toContain('provider: "github"');
    });

    it("enforces treasurer-only payment permissions and reviewer/signer view access on expenses", () => {
      const expenseServerFns = readRepoFile("src/features/expenses/server-fns.ts");
      expect(expenseServerFns).toMatch(
        /markExpenseClaimPaidFn[\s\S]*?(?:requirePermission\(env, getRequestHeaders\(\), |adminHandler\()"expenses\.claim\.sign"/,
      );
      expect(expenseServerFns).toMatch(
        /bulkMarkExpenseClaimsPaidFn[\s\S]*?(?:requirePermission\(env, getRequestHeaders\(\), |adminHandler\()"expenses\.claim\.sign"/,
      );
      expect(expenseServerFns).toMatch(
        /unpayExpenseClaimFn[\s\S]*?(?:requirePermission\(env, getRequestHeaders\(\), |adminHandler\()"expenses\.claim\.sign"/,
      );
      expect(expenseServerFns).toMatch(
        /listExpenseClaimsForReviewAdminPageFn[\s\S]*?(?:requireAnyPermission\(env, getRequestHeaders\(\), |adminAnyHandler\(\s*)\[\s*"expenses\.claim\.view",\s*"expenses\.claim\.change",\s*"expenses\.claim\.review",\s*"expenses\.claim\.sign",\s*\]/,
      );

      const expensesListSource = [
        readRepoFile("src/routes/admin/expenses.index.tsx"),
        readRepoFile("src/features/expenses/admin/ExpenseListStepPanel.tsx"),
      ].join("\n");
      const expensesDetailSource = readRepoFile("src/routes/admin/expenses.$claimId.tsx");
      for (const src of [expensesListSource, expensesDetailSource]) {
        expect(src).toContain('canMarkPaid: permissions.has("expenses.claim.sign")');
        expect(src).toContain('"no_active_signature"');
      }
    });
  });
});
