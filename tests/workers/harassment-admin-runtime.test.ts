import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { harassmentRecipients, harassmentReports } from "@/features/harassment/schema";
import {
  getHarassmentReportByIdAdmin,
  listHarassmentRecipientsAdminPage,
  listHarassmentReportsAdminPage,
} from "@/features/harassment/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Harassment admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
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

    const secondPage = await listHarassmentReportsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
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
