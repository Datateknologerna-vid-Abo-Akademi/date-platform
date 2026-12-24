import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import {
  getBillingConfigAdmin,
  listBillingConfigsAdminPage,
  listBillingEventOptionsAdmin,
  listBillingInvoiceEventOptionsAdmin,
  listBillingInvoicesAdminPage,
} from "@/features/billing/service";
import { eventAttendees, events } from "@/features/events/schema";
import { listAdminEventAttendeesPage, listAdminEventsPage } from "@/features/events/service";
import { createDb } from "@/platform/database";
import { testEnv } from "./setup";

const now = Date.now();
const day = 86_400_000;

describe("Events admin list data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(events).values([
      {
        id: "evt_published",
        slug: "published-event",
        titleSv: "Publicerad fest",
        titleEn: "Published party",
        eventDateStart: new Date(now - 2 * day),
        eventDateEnd: new Date(now - day),
        signUpEnabled: true,
        signUpMaxParticipants: 20,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 4 * day),
        updatedAt: new Date(now - 4 * day),
      },
      {
        id: "evt_draft",
        slug: "draft-event",
        titleSv: "Utkastfest",
        eventDateStart: new Date(now + 5 * day),
        eventDateEnd: new Date(now + 6 * day),
        signUpEnabled: false,
        signUpMaxParticipants: 0,
        publishedAt: null,
        createdAt: new Date(now - 2 * day),
        updatedAt: new Date(now - 2 * day),
      },
      {
        id: "evt_scheduled",
        slug: "scheduled-event",
        titleSv: "Schemalagd fest",
        eventDateStart: new Date(now + 10 * day),
        eventDateEnd: new Date(now + 11 * day),
        signUpEnabled: true,
        signUpMaxParticipants: 10,
        publishedAt: new Date(now + 2 * day),
        createdAt: new Date(now - day),
        updatedAt: new Date(now - day),
      },
    ]);
    await db.insert(eventAttendees).values([
      {
        id: "att_first",
        eventId: "evt_published",
        email: "first@example.invalid",
        firstName: "First",
        lastName: "Attendee",
        attendeeNr: 10,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "att_second",
        eventId: "evt_published",
        email: "second@example.invalid",
        firstName: "Second",
        lastName: "Attendee",
        attendeeNr: 20,
        createdAt: new Date(now + 1),
        updatedAt: new Date(now + 1),
      },
    ]);
  });

  afterAll(async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare("DELETE FROM event_attendees"),
      testEnv.DB.prepare("DELETE FROM events"),
    ]);
  });

  it("pages, searches, and filters events on the server", async () => {
    const page = await listAdminEventsPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.id)).toEqual(["evt_scheduled", "evt_draft"]);
    expect(page.items.map((item) => item.attendeeCount)).toEqual([0, 0]);

    const secondPage = await listAdminEventsPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.id).toBe("evt_published");
    expect(secondPage.items[0]?.signUpMaxParticipants).toBe(20);
    expect(secondPage.items[0]?.attendeeCount).toBe(2);

    const byTitle = await listAdminEventsPage(testEnv, { query: "publicerad" });
    expect(byTitle.totalCount).toBe(1);
    expect(byTitle.items[0]?.id).toBe("evt_published");

    const byEnglishTitle = await listAdminEventsPage(testEnv, { query: "published party" });
    expect(byEnglishTitle.totalCount).toBe(1);
    expect(byEnglishTitle.items[0]?.id).toBe("evt_published");

    const bySlug = await listAdminEventsPage(testEnv, { query: "DRAFT-EVENT" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe("evt_draft");

    const published = await listAdminEventsPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["evt_published"]);

    const scheduled = await listAdminEventsPage(testEnv, { status: "scheduled" });
    expect(scheduled.items.map((item) => item.id)).toEqual(["evt_scheduled"]);

    const drafts = await listAdminEventsPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.id)).toEqual(["evt_draft"]);

    const open = await listAdminEventsPage(testEnv, { registration: "open" });
    expect(open.items.map((item) => item.id)).toEqual(["evt_scheduled", "evt_published"]);

    const closed = await listAdminEventsPage(testEnv, { registration: "closed" });
    expect(closed.items.map((item) => item.id)).toEqual(["evt_draft"]);

    const byDate = await listAdminEventsPage(testEnv, {
      startsFrom: new Date(Date.now() + 4 * day).toISOString(),
      startsTo: new Date(Date.now() + 7 * day).toISOString(),
    });
    expect(byDate.totalCount).toBe(1);
    expect(byDate.items[0]?.id).toBe("evt_draft");

    const clamped = await listAdminEventsPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("pages and searches event attendees with seat positions", async () => {
    const page = await listAdminEventAttendeesPage(testEnv, "evt_published", { pageSize: 1 });
    expect(page.totalCount).toBe(2);
    expect(page.totalPages).toBe(2);
    expect(page.items[0]?.id).toBe("att_first");
    expect(page.items[0]?.position).toBe(0);

    const secondPage = await listAdminEventAttendeesPage(testEnv, "evt_published", {
      page: 2,
      pageSize: 1,
    });
    expect(secondPage.items[0]?.id).toBe("att_second");
    expect(secondPage.items[0]?.position).toBe(1);

    const byEmail = await listAdminEventAttendeesPage(testEnv, "evt_published", {
      query: "SECOND@EXAMPLE",
    });
    expect(byEmail.totalCount).toBe(1);
    expect(byEmail.items[0]?.id).toBe("att_second");

    const byNumber = await listAdminEventAttendeesPage(testEnv, "evt_published", { query: "10" });
    expect(byNumber.totalCount).toBe(1);
    expect(byNumber.items[0]?.id).toBe("att_first");

    const missing = await listAdminEventAttendeesPage(testEnv, "missing_event");
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);
  });
});

describe("Billing admin config and invoice data", () => {
  beforeAll(async () => {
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

    const secondInvoices = await listBillingInvoicesAdminPage(testEnv, { page: 2, pageSize: 2 });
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
