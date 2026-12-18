import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  getSubscriptionAdmin,
  listSubscriptionsAdminPage,
} from "@/features/members/products-service";
import { subscriptions } from "@/features/members/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Subscriptions admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(subscriptions).values([
      {
        id: "sub_annual",
        name: "Annual",
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      },
      {
        id: "sub_monthly",
        name: "Monthly",
        priceCents: 500,
        doesExpire: true,
        renewalScale: "month",
        renewalPeriod: 1,
      },
      {
        id: "sub_lifetime",
        name: "Lifetime",
        priceCents: 10000,
        doesExpire: false,
        renewalScale: null,
        renewalPeriod: null,
      },
      {
        id: "sub_student",
        name: "Student",
        priceCents: 0,
        doesExpire: true,
        renewalScale: "month",
        renewalPeriod: 3,
      },
    ]);
  });

  it("pages, searches, and filters subscription plans", async () => {
    const page = await listSubscriptionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["sub_annual", "sub_lifetime"]);
    expect(page.items[0]?.paymentCount).toBe(0);

    const secondPage = await listSubscriptionsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["sub_monthly", "sub_student"]);

    const byName = await listSubscriptionsAdminPage(testEnv, { query: "MONTHLY" });
    expect(byName.items.map((item) => item.id)).toEqual(["sub_monthly"]);

    const expiring = await listSubscriptionsAdminPage(testEnv, { expiry: "expiring" });
    expect(expiring.items.map((item) => item.id)).toEqual([
      "sub_annual",
      "sub_monthly",
      "sub_student",
    ]);

    const lifetime = await listSubscriptionsAdminPage(testEnv, { expiry: "lifetime" });
    expect(lifetime.items.map((item) => item.id)).toEqual(["sub_lifetime"]);

    const clamped = await listSubscriptionsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const plan = await getSubscriptionAdmin(testEnv, "sub_lifetime");
    expect(plan?.name).toBe("Lifetime");
    expect(plan?.doesExpire).toBe(false);
    expect(plan?.paymentCount).toBe(0);
    expect(await getSubscriptionAdmin(testEnv, "missing-plan")).toBeNull();
  });
});
