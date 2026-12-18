import { applyD1Migrations, env } from "cloudflare:test";
import { TEST_ASSOCIATIONS } from "../fixtures/associations";

const dateConfig = TEST_ASSOCIATIONS.date;

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { events } from "@/features/events/schema";
import {
  getEventManagementRequestContext,
  requestEventManagementLinkEmail,
} from "@/features/events/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Event management request guard and rate limits", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("gates management requests by event lifecycle, membership, deadlines, and rate limits", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const future = new Date(now.getTime() + 7 * 86_400_000);
    const eventId = crypto.randomUUID();
    await db.insert(events).values({
      id: eventId,
      slug: "manage-runtime-sitz",
      titleSv: "Manage runtime sitz",
      contentSv: "",
      eventDateStart: future,
      eventDateEnd: new Date(future.getTime() + 3 * 60 * 60_000),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpDeadline: new Date(future.getTime() - 60 * 60_000),
      signUpCancelling: true,
      signUpCancellingDeadline: new Date(future.getTime() - 30 * 60_000),
      signUpMaxParticipants: 50,
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
      updatedAt: now,
    } as typeof events.$inferInsert);

    const apiJobs: unknown[] = [];
    const runtimeEnv = {
      ...testEnv,
      JOBS: {
        send: async (job: unknown) => {
          apiJobs.push(job);
        },
      },
    } as unknown as PlatformEnv;

    const openContext = await getEventManagementRequestContext(runtimeEnv, "manage-runtime-sitz", {
      isAuthenticated: false,
    });
    expect(openContext.status).toBe("ok");
    expect(openContext.managementOpen).toBe(true);

    for (let i = 0; i < 3; i++) {
      expect(
        await requestEventManagementLinkEmail(
          runtimeEnv,
          { eventSlug: "manage-runtime-sitz", email: "ada@example.com" },
          { clientIp: "203.0.113.10", association: dateConfig },
        ),
      ).toEqual({ ok: true });
    }
    expect(
      await requestEventManagementLinkEmail(
        runtimeEnv,
        { eventSlug: "manage-runtime-sitz", email: "ada@example.com" },
        { clientIp: "203.0.113.10", association: dateConfig },
      ),
    ).toEqual({ ok: false, code: "rate_limited" });
    expect(apiJobs).toHaveLength(3);

    await db
      .update(events)
      .set({
        signUpDeadline: new Date(now.getTime() - 2 * 86_400_000),
        signUpCancelling: false,
        signUpCancellingDeadline: null,
        eventDateEnd: new Date(now.getTime() - 86_400_000),
        signUpMembersOnly: true,
      })
      .where(eq(events.id, eventId));

    expect(
      await getEventManagementRequestContext(runtimeEnv, "manage-runtime-sitz", {
        isAuthenticated: false,
      }),
    ).toEqual({ status: "login_required" });
    expect(
      await getEventManagementRequestContext(runtimeEnv, "manage-runtime-sitz", {
        isAuthenticated: true,
      }),
    ).toMatchObject({ status: "ok", managementOpen: false });
    expect(
      await requestEventManagementLinkEmail(
        runtimeEnv,
        { eventSlug: "manage-runtime-sitz", email: "ada@example.com" },
        { clientIp: "203.0.113.11", association: dateConfig },
      ),
    ).toEqual({ ok: false, code: "closed" });
  });
});
