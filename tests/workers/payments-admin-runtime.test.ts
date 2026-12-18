import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  getSubscriptionPaymentAdmin,
  listPaymentFormOptionsAdmin,
  listSubscriptionPaymentsAdminPage,
} from "@/features/members/products-service";
import { subscriptionPayments, subscriptions } from "@/features/members/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Subscription payments admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(user).values([
      {
        id: "pay_user_alice",
        name: "Alice",
        email: "alice@example.invalid",
        username: "alice",
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
      {
        id: "pay_user_bob",
        name: "Bob",
        email: "bob@example.invalid",
        username: "bob",
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
    ]);
    await db.insert(subscriptions).values([
      {
        id: "pay_plan_annual",
        name: "Annual",
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      },
      {
        id: "pay_plan_lifetime",
        name: "Lifetime",
        priceCents: 10000,
        doesExpire: false,
        renewalScale: null,
        renewalPeriod: null,
      },
    ]);
    await db.insert(subscriptionPayments).values([
      {
        id: "pay_p1",
        userId: "pay_user_alice",
        subscriptionId: "pay_plan_annual",
        datePaid: new Date(now - day),
        dateExpires: new Date(now + 30 * day),
        amountPaidCents: 1500,
        createdAt: new Date(now - day),
      },
      {
        id: "pay_p2",
        userId: "pay_user_bob",
        subscriptionId: "pay_plan_annual",
        datePaid: new Date(now - 2 * day),
        dateExpires: new Date(now - day),
        amountPaidCents: 1500,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "pay_p3",
        userId: "pay_user_alice",
        subscriptionId: "pay_plan_lifetime",
        datePaid: new Date(now - 3 * day),
        dateExpires: null,
        amountPaidCents: 10000,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "pay_p4",
        userId: "pay_user_bob",
        subscriptionId: "pay_plan_annual",
        datePaid: new Date(now - 4 * day),
        dateExpires: new Date(now + 10 * day),
        amountPaidCents: null,
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and filters subscription payments", async () => {
    const page = await listSubscriptionPaymentsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["pay_p1", "pay_p2"]);
    expect(page.items[0]?.isActive).toBe(true);
    expect(page.items[1]?.isActive).toBe(false);

    const secondPage = await listSubscriptionPaymentsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual(["pay_p3", "pay_p4"]);
    expect(secondPage.items[0]?.isActive).toBe(true);
    expect(secondPage.items[1]?.isActive).toBe(true);

    const byMember = await listSubscriptionPaymentsAdminPage(testEnv, { query: "ALICE" });
    expect(byMember.items.map((item) => item.id)).toEqual(["pay_p1", "pay_p3"]);

    const byPlan = await listSubscriptionPaymentsAdminPage(testEnv, { query: "lifetime" });
    expect(byPlan.items.map((item) => item.id)).toEqual(["pay_p3"]);

    const byEmail = await listSubscriptionPaymentsAdminPage(testEnv, { query: "bob@" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["pay_p2", "pay_p4"]);

    const active = await listSubscriptionPaymentsAdminPage(testEnv, { status: "active" });
    expect(active.items.map((item) => item.id)).toEqual(["pay_p1", "pay_p3", "pay_p4"]);

    const expired = await listSubscriptionPaymentsAdminPage(testEnv, { status: "expired" });
    expect(expired.items.map((item) => item.id)).toEqual(["pay_p2"]);

    const clamped = await listSubscriptionPaymentsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const payment = await getSubscriptionPaymentAdmin(testEnv, "pay_p1");
    expect(payment?.memberName).toBe("Alice");
    expect(payment?.subscriptionName).toBe("Annual");
    expect(payment?.isActive).toBe(true);
    expect(await getSubscriptionPaymentAdmin(testEnv, "missing-payment")).toBeNull();

    const options = await listPaymentFormOptionsAdmin(testEnv);
    expect(options.members.map((member) => member.name)).toEqual(["Alice", "Bob"]);
    expect(options.subscriptions.map((plan) => plan.name)).toEqual(["Annual", "Lifetime"]);
  });
});
