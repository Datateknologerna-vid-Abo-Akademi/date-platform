import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { alumniEmailRecipients, alumniSubmissions } from "@/features/alumni/schema";
import {
  getAlumniSubmissionAdmin,
  listAlumniRecipientsAdminPage,
  listAlumniSubmissionsAdminPage,
} from "@/features/alumni/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Alumni admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(alumniEmailRecipients).values([
      { id: "recipient_b", email: "b@example.invalid" },
      { id: "recipient_a", email: "a@example.invalid" },
      { id: "recipient_c", email: "c@example.invalid" },
    ]);
    await db.insert(alumniSubmissions).values([
      {
        id: "sub_alice",
        email: "alice@example.invalid",
        fullName: "Alice",
        graduationYear: 2020,
        operation: "CREATE",
        payloadJson: '{"phone":"123"}',
        sheetReference: "Sheet!A2",
        syncedAt: new Date(now),
        createdAt: new Date(now),
      },
      {
        id: "sub_bob",
        email: "bob@example.invalid",
        fullName: "Bob",
        graduationYear: null,
        operation: "UPDATE",
        payloadJson: '{"newsletter":true}',
        sheetReference: null,
        syncedAt: null,
        createdAt: new Date(now - day),
      },
      {
        id: "sub_carol",
        email: "carol@example.invalid",
        fullName: "Carol",
        graduationYear: 2019,
        operation: "CREATE",
        payloadJson: "{}",
        sheetReference: null,
        syncedAt: new Date(now - 2 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "sub_dave",
        email: "dave@example.invalid",
        fullName: "Dave",
        graduationYear: null,
        operation: "UPDATE",
        payloadJson: '{"city":"Helsinki"}',
        sheetReference: null,
        syncedAt: null,
        createdAt: new Date(now - 3 * day),
      },
    ]);
  });

  it("pages and searches alumni mailing recipients", async () => {
    const page = await listAlumniRecipientsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["recipient_a", "recipient_b"]);

    const secondPage = await listAlumniRecipientsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["recipient_c"]);

    const byEmail = await listAlumniRecipientsAdminPage(testEnv, { query: "B@EXAMPLE" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["recipient_b"]);

    const missing = await listAlumniRecipientsAdminPage(testEnv, { query: "nobody" });
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);

    const clamped = await listAlumniRecipientsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("pages, searches, and filters alumni submissions and loads one submission", async () => {
    const page = await listAlumniSubmissionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["sub_alice", "sub_bob"]);

    const secondPage = await listAlumniSubmissionsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual(["sub_carol", "sub_dave"]);

    const byName = await listAlumniSubmissionsAdminPage(testEnv, { query: "BOB" });
    expect(byName.items.map((item) => item.id)).toEqual(["sub_bob"]);

    const byOperation = await listAlumniSubmissionsAdminPage(testEnv, { query: "update" });
    expect(byOperation.items.map((item) => item.id)).toEqual(["sub_bob", "sub_dave"]);

    const byPayload = await listAlumniSubmissionsAdminPage(testEnv, { query: "newsletter" });
    expect(byPayload.items.map((item) => item.id)).toEqual(["sub_bob"]);

    const pending = await listAlumniSubmissionsAdminPage(testEnv, { sync: "pending" });
    expect(pending.items.map((item) => item.id)).toEqual(["sub_bob", "sub_dave"]);

    const synced = await listAlumniSubmissionsAdminPage(testEnv, { sync: "synced" });
    expect(synced.items.map((item) => item.id)).toEqual(["sub_alice", "sub_carol"]);

    const detail = await getAlumniSubmissionAdmin(testEnv, "sub_bob");
    expect(detail?.fullName).toBe("Bob");
    expect(detail?.payloadJson).toBe('{"newsletter":true}');
    expect(await getAlumniSubmissionAdmin(testEnv, "missing-submission")).toBeNull();
  });
});
