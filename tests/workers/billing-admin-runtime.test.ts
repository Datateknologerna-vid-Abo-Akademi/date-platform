import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import {
  getBillingConfigAdmin,
  listBillingConfigsAdminPage,
  listBillingEventOptionsAdmin,
  listBillingInvoiceEventOptionsAdmin,
  listBillingInvoicesAdminPage,
} from "@/features/billing/service";
import { eventAttendees, events } from "@/features/events/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Billing admin config and invoice data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(events).values([
      {
        id: "bill_ev_spring",
        slug: "bill-spring",
        titleSv: "Spring Party",
        eventDateStart: new Date(now + 30 * day),
        eventDateEnd: new Date(now + 31 * day),
        createdAt: new Date(now - 10 * day),
        updatedAt: new Date(now - 10 * day),
      },
      {
        id: "bill_ev_winter",
        slug: "bill-winter",
        titleSv: "Winter Party",
        eventDateStart: new Date(now + 60 * day),
        eventDateEnd: new Date(now + 61 * day),
        createdAt: new Date(now - 10 * day),
        updatedAt: new Date(now - 10 * day),
      },
      {
        id: "bill_ev_summer",
        slug: "bill-summer",
        titleSv: "Summer Party",
        eventDateStart: new Date(now + 90 * day),
        eventDateEnd: new Date(now + 91 * day),
        createdAt: new Date(now - 10 * day),
        updatedAt: new Date(now - 10 * day),
      },
      {
        id: "bill_ev_autumn",
        slug: "bill-autumn",
        titleSv: "Autumn Party",
        eventDateStart: new Date(now + 120 * day),
        eventDateEnd: new Date(now + 121 * day),
        createdAt: new Date(now - 10 * day),
        updatedAt: new Date(now - 10 * day),
      },
    ]);
    await db.insert(eventBillingConfigurations).values([
      {
        id: "bill_cfg_spring",
        eventId: "bill_ev_spring",
        integrationType: "invoice",
        dueDate: new Date(now + 14 * day),
        basePriceCents: 1500,
        priceSelector: "drink",
        selectionPricesJson: '{"Alkohol":2000}',
        currency: "EUR",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "bill_cfg_winter",
        eventId: "bill_ev_winter",
        integrationType: "stripe",
        dueDate: new Date(now + 21 * day),
        basePriceCents: 2500,
        priceSelector: null,
        selectionPricesJson: "{}",
        currency: "EUR",
        createdAt: new Date(now - day),
      },
      {
        id: "bill_cfg_summer",
        eventId: "bill_ev_summer",
        integrationType: "invoice",
        dueDate: new Date(now + 28 * day),
        basePriceCents: 0,
        priceSelector: null,
        selectionPricesJson: "{}",
        currency: "EUR",
        createdAt: new Date(now - 3 * day),
      },
    ]);
    await db.insert(eventAttendees).values([
      {
        id: "bill_att_1",
        eventId: "bill_ev_spring",
        email: "alice@example.invalid",
        firstName: "Alice",
        lastName: "Aalto",
        attendeeNr: 10,
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
      {
        id: "bill_att_2",
        eventId: "bill_ev_spring",
        email: "bob@example.invalid",
        firstName: "Bob",
        lastName: "Bjork",
        attendeeNr: 20,
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
      {
        id: "bill_att_3",
        eventId: "bill_ev_winter",
        email: "carol@example.invalid",
        firstName: "Carol",
        lastName: "Carlson",
        attendeeNr: 10,
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
    ]);
    await db.insert(eventInvoices).values([
      {
        id: "bill_inv_1",
        eventId: "bill_ev_spring",
        attendeeId: "bill_att_1",
        invoiceNumber: "INV-1001",
        referenceNumber: "1234567",
        amountCents: 1500,
        currency: "EUR",
        invoiceDate: new Date(now - day),
        dueDate: new Date(now + 14 * day),
        createdAt: new Date(now - day),
      },
      {
        id: "bill_inv_2",
        eventId: "bill_ev_spring",
        attendeeId: "bill_att_2",
        invoiceNumber: "INV-1002",
        referenceNumber: "7654321",
        amountCents: 1500,
        currency: "EUR",
        invoiceDate: new Date(now - 2 * day),
        dueDate: new Date(now + 14 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "bill_inv_3",
        eventId: "bill_ev_winter",
        attendeeId: "bill_att_3",
        invoiceNumber: "INV-2001",
        referenceNumber: "1111111",
        amountCents: 2500,
        currency: "EUR",
        invoiceDate: new Date(now - 3 * day),
        dueDate: new Date(now + 21 * day),
        createdAt: new Date(now - 3 * day),
      },
    ]);
  });

  it("pages, searches, and filters configurations and invoices", async () => {
    const page = await listBillingConfigsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["bill_cfg_winter", "bill_cfg_spring"]);
    expect(page.items[0]?.invoiceCount).toBe(1);
    expect(page.items[1]?.invoiceCount).toBe(2);

    const secondPage = await listBillingConfigsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["bill_cfg_summer"]);

    const byEvent = await listBillingConfigsAdminPage(testEnv, { query: "SPRING" });
    expect(byEvent.items.map((item) => item.id)).toEqual(["bill_cfg_spring"]);

    const byIntegration = await listBillingConfigsAdminPage(testEnv, { integration: "stripe" });
    expect(byIntegration.items.map((item) => item.id)).toEqual(["bill_cfg_winter"]);

    const clamped = await listBillingConfigsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const config = await getBillingConfigAdmin(testEnv, "bill_ev_spring");
    expect(config?.eventTitleSv).toBe("Spring Party");
    expect(config?.invoiceCount).toBe(2);
    expect(await getBillingConfigAdmin(testEnv, "bill_ev_autumn")).toBeNull();

    const allEvents = await listBillingEventOptionsAdmin(testEnv);
    expect(allEvents.map((event) => event.titleSv)).toEqual([
      "Autumn Party",
      "Summer Party",
      "Winter Party",
      "Spring Party",
    ]);
    expect(allEvents.find((event) => event.id === "bill_ev_autumn")?.hasConfig).toBe(false);
    const unconfigured = await listBillingEventOptionsAdmin(testEnv, { unconfiguredOnly: true });
    expect(unconfigured.map((event) => event.id)).toEqual(["bill_ev_autumn"]);

    const invoices = await listBillingInvoicesAdminPage(testEnv, { pageSize: 2 });
    expect(invoices.totalCount).toBe(3);
    expect(invoices.totalPages).toBe(2);
    expect(invoices.items.map((item) => item.id)).toEqual(["bill_inv_1", "bill_inv_2"]);

    const secondInvoices = await listBillingInvoicesAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondInvoices.items.map((item) => item.id)).toEqual(["bill_inv_3"]);

    const byAttendee = await listBillingInvoicesAdminPage(testEnv, { query: "aalto" });
    expect(byAttendee.items.map((item) => item.id)).toEqual(["bill_inv_1"]);

    const byNumber = await listBillingInvoicesAdminPage(testEnv, { query: "inv-2001" });
    expect(byNumber.items.map((item) => item.id)).toEqual(["bill_inv_3"]);

    const byReference = await listBillingInvoicesAdminPage(testEnv, { query: "123 4567" });
    expect(byReference.items.map((item) => item.id)).toEqual(["bill_inv_1"]);

    const byInvoiceEvent = await listBillingInvoicesAdminPage(testEnv, {
      eventId: "bill_ev_spring",
    });
    expect(byInvoiceEvent.items.map((item) => item.id)).toEqual(["bill_inv_1", "bill_inv_2"]);

    const eventsWithInvoices = await listBillingInvoiceEventOptionsAdmin(testEnv);
    expect(eventsWithInvoices.map((event) => event.titleSv)).toEqual([
      "Spring Party",
      "Winter Party",
    ]);
  });
});
