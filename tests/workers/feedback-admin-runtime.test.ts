import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { feedbackRecipients, feedbackSubmissions } from "@/features/feedback/schema";
import {
  getFeedbackSubmissionByIdAdmin,
  listFeedbackRecipientsAdminPage,
  listFeedbackSubmissionsAdminPage,
} from "@/features/feedback/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Feedback admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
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

    const secondPage = await listFeedbackSubmissionsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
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
