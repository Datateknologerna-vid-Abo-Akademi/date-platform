import { beforeAll, describe, expect, it } from "vitest";
import { expenseClaims } from "@/features/expenses/schema";
import { listExpenseClaimsForReviewAdminPage } from "@/features/expenses/service";
import { feedbackRecipients, feedbackSubmissions } from "@/features/feedback/schema";
import {
  getFeedbackSubmissionByIdAdmin,
  listFeedbackRecipientsAdminPage,
  listFeedbackSubmissionsAdminPage,
} from "@/features/feedback/service";
import { harassmentRecipients, harassmentReports } from "@/features/harassment/schema";
import {
  getHarassmentReportByIdAdmin,
  listHarassmentRecipientsAdminPage,
  listHarassmentReportsAdminPage,
} from "@/features/harassment/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { testEnv } from "./setup";

const now = Date.now();
const day = 86_400_000;

describe("Feedback admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(feedbackRecipients).values([
      { id: "rec_z", email: "z@example.invalid", isActive: true },
      { id: "rec_a", email: "a@example.invalid", isActive: true },
      { id: "rec_m", email: "m@example.invalid", isActive: false },
    ]);
    await db.insert(feedbackSubmissions).values([
      {
        id: "sub_alpha",
        email: "alice@example.invalid",
        message: "Alpha message",
        createdAt: new Date(now),
      },
      {
        id: "sub_beta",
        email: null,
        message: "Anonymous beta",
        createdAt: new Date(now - day),
      },
      {
        id: "sub_gamma",
        email: "bob@example.invalid",
        message: "Gamma message",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "sub_delta",
        email: null,
        message: "Anonymous delta",
        createdAt: new Date(now - 3 * day),
      },
    ]);
  });

  it("pages, searches, and filters feedback recipients", async () => {
    const page = await listFeedbackRecipientsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["rec_a", "rec_m"]);

    const secondPage = await listFeedbackRecipientsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["rec_z"]);

    const byEmail = await listFeedbackRecipientsAdminPage(testEnv, { query: "M@EXAMPLE" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["rec_m"]);

    const active = await listFeedbackRecipientsAdminPage(testEnv, { active: "active" });
    expect(active.items.map((item) => item.id)).toEqual(["rec_a", "rec_z"]);

    const paused = await listFeedbackRecipientsAdminPage(testEnv, { active: "paused" });
    expect(paused.items.map((item) => item.id)).toEqual(["rec_m"]);

    const clamped = await listFeedbackRecipientsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("pages, searches, and filters feedback submissions and loads one", async () => {
    const page = await listFeedbackSubmissionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["sub_alpha", "sub_beta"]);

    const secondPage = await listFeedbackSubmissionsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["sub_gamma", "sub_delta"]);

    const byMessage = await listFeedbackSubmissionsAdminPage(testEnv, { query: "ALPHA" });
    expect(byMessage.items.map((item) => item.id)).toEqual(["sub_alpha"]);

    const byEmail = await listFeedbackSubmissionsAdminPage(testEnv, { query: "bob@" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["sub_gamma"]);

    const identified = await listFeedbackSubmissionsAdminPage(testEnv, { contact: "identified" });
    expect(identified.items.map((item) => item.id)).toEqual(["sub_alpha", "sub_gamma"]);

    const anonymous = await listFeedbackSubmissionsAdminPage(testEnv, { contact: "anonymous" });
    expect(anonymous.items.map((item) => item.id)).toEqual(["sub_beta", "sub_delta"]);

    const detail = await getFeedbackSubmissionByIdAdmin(testEnv, "sub_beta");
    expect(detail?.message).toBe("Anonymous beta");
    expect(detail?.email).toBeNull();
    expect(await getFeedbackSubmissionByIdAdmin(testEnv, "missing-submission")).toBeNull();
  });
});

describe("Harassment admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(harassmentRecipients).values([
      { id: "rec_z", email: "z@example.invalid", isActive: true },
      { id: "rec_a", email: "a@example.invalid", isActive: true },
      { id: "rec_m", email: "m@example.invalid", isActive: false },
    ]);
    await db.insert(harassmentReports).values([
      {
        id: "rep_alpha",
        email: "alice@example.invalid",
        message: "Alpha report",
        isReviewed: false,
        createdAt: new Date(now),
      },
      {
        id: "rep_beta",
        email: null,
        message: "Anonymous beta",
        isReviewed: true,
        createdAt: new Date(now - day),
      },
      {
        id: "rep_gamma",
        email: "bob@example.invalid",
        message: "Gamma report",
        isReviewed: false,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "rep_delta",
        email: null,
        message: "Anonymous delta",
        isReviewed: true,
        createdAt: new Date(now - 3 * day),
      },
    ]);
  });

  it("pages, searches, and filters harassment recipients", async () => {
    const page = await listHarassmentRecipientsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["rec_a", "rec_m"]);

    const secondPage = await listHarassmentRecipientsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["rec_z"]);

    const byEmail = await listHarassmentRecipientsAdminPage(testEnv, { query: "M@EXAMPLE" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["rec_m"]);

    const active = await listHarassmentRecipientsAdminPage(testEnv, { active: "active" });
    expect(active.items.map((item) => item.id)).toEqual(["rec_a", "rec_z"]);

    const paused = await listHarassmentRecipientsAdminPage(testEnv, { active: "paused" });
    expect(paused.items.map((item) => item.id)).toEqual(["rec_m"]);

    const clamped = await listHarassmentRecipientsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("pages, searches, and filters harassment reports and loads one", async () => {
    const page = await listHarassmentReportsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["rep_alpha", "rep_beta"]);

    const secondPage = await listHarassmentReportsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["rep_gamma", "rep_delta"]);

    const byMessage = await listHarassmentReportsAdminPage(testEnv, { query: "ALPHA" });
    expect(byMessage.items.map((item) => item.id)).toEqual(["rep_alpha"]);

    const byEmail = await listHarassmentReportsAdminPage(testEnv, { query: "bob@" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["rep_gamma"]);

    const fresh = await listHarassmentReportsAdminPage(testEnv, { status: "new" });
    expect(fresh.items.map((item) => item.id)).toEqual(["rep_alpha", "rep_gamma"]);

    const reviewed = await listHarassmentReportsAdminPage(testEnv, { status: "reviewed" });
    expect(reviewed.items.map((item) => item.id)).toEqual(["rep_beta", "rep_delta"]);

    const identified = await listHarassmentReportsAdminPage(testEnv, { contact: "identified" });
    expect(identified.items.map((item) => item.id)).toEqual(["rep_alpha", "rep_gamma"]);

    const anonymous = await listHarassmentReportsAdminPage(testEnv, { contact: "anonymous" });
    expect(anonymous.items.map((item) => item.id)).toEqual(["rep_beta", "rep_delta"]);

    const detail = await getHarassmentReportByIdAdmin(testEnv, "rep_beta");
    expect(detail?.message).toBe("Anonymous beta");
    expect(detail?.email).toBeNull();
    expect(await getHarassmentReportByIdAdmin(testEnv, "missing-report")).toBeNull();
  });
});

describe("Expense claims admin list data", () => {
  beforeAll(async () => {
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

    const secondPage = await listExpenseClaimsForReviewAdminPage(testEnv, { page: 2, pageSize: 2 });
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

    const clamped = await listExpenseClaimsForReviewAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });
});
