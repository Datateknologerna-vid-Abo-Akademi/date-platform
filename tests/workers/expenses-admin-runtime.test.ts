import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { expenseClaims } from "@/features/expenses/schema";
import { listExpenseClaimsForReviewAdminPage } from "@/features/expenses/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Expense claims admin list data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(user).values([
      {
        id: "expense_user_alice",
        name: "Alice",
        email: "alice@example.invalid",
        username: "alice",
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
      {
        id: "expense_user_bob",
        name: "Bob",
        email: "bob@example.invalid",
        username: "bob",
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
      {
        id: "expense_reviewer",
        name: "Reviewer",
        email: "reviewer@example.invalid",
        username: "reviewer",
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
    ]);
    await db.insert(expenseClaims).values([
      {
        id: "expense_c1",
        submittedById: "expense_user_alice",
        recipientName: "Alice",
        description: "Lunch",
        amountCents: 1200,
        paymentMethod: "bank",
        bankAccount: "FI00 1234",
        status: "approved",
        reviewedById: "expense_reviewer",
        reviewedAt: new Date(now - day),
        signedById: "expense_reviewer",
        treasurerSignatureDate: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "expense_c2",
        submittedById: "expense_user_bob",
        recipientName: "Bob",
        description: "Taxi",
        amountCents: 2500,
        paymentMethod: "cash",
        bankAccount: "",
        status: "pending",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "expense_c3",
        submittedById: "expense_user_alice",
        recipientName: "Carol",
        description: "Supplies",
        amountCents: 500,
        paymentMethod: "bank",
        bankAccount: "",
        status: "rejected",
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "expense_c4",
        submittedById: "expense_user_bob",
        recipientName: "Dave",
        description: "Parking",
        amountCents: 800,
        paymentMethod: "bank",
        bankAccount: "",
        status: "approved",
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and filters expense claims", async () => {
    const page = await listExpenseClaimsForReviewAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["expense_c1", "expense_c2"]);

    const secondPage = await listExpenseClaimsForReviewAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual(["expense_c3", "expense_c4"]);

    const byDescription = await listExpenseClaimsForReviewAdminPage(testEnv, { query: "LUNCH" });
    expect(byDescription.items.map((item) => item.id)).toEqual(["expense_c1"]);

    const bySubmitter = await listExpenseClaimsForReviewAdminPage(testEnv, { query: "bob" });
    expect(bySubmitter.items.map((item) => item.id)).toEqual(["expense_c2", "expense_c4"]);

    const byRecipient = await listExpenseClaimsForReviewAdminPage(testEnv, { query: "carol" });
    expect(byRecipient.items.map((item) => item.id)).toEqual(["expense_c3"]);

    const pending = await listExpenseClaimsForReviewAdminPage(testEnv, { status: "pending" });
    expect(pending.items.map((item) => item.id)).toEqual(["expense_c2"]);

    const approved = await listExpenseClaimsForReviewAdminPage(testEnv, { status: "approved" });
    expect(approved.items.map((item) => item.id)).toEqual(["expense_c1", "expense_c4"]);

    const rejected = await listExpenseClaimsForReviewAdminPage(testEnv, { status: "rejected" });
    expect(rejected.items.map((item) => item.id)).toEqual(["expense_c3"]);

    const signed = await listExpenseClaimsForReviewAdminPage(testEnv, { signed: "signed" });
    expect(signed.items.map((item) => item.id)).toEqual(["expense_c1"]);

    const unsigned = await listExpenseClaimsForReviewAdminPage(testEnv, { signed: "unsigned" });
    expect(unsigned.items.map((item) => item.id)).toEqual([
      "expense_c2",
      "expense_c3",
      "expense_c4",
    ]);

    const clamped = await listExpenseClaimsForReviewAdminPage(testEnv, {
      page: 99,
      pageSize: 2,
    });
    expect(clamped.page).toBe(2);
  });
});
