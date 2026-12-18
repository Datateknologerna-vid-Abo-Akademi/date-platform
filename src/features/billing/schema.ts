import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { eventAttendees, events } from "@/features/events/schema";

export const eventBillingConfigurations = sqliteTable(
  "event_billing_configurations",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    eventId: text("event_id")
      .notNull()
      .unique()
      .references(() => events.id, { onDelete: "cascade" }),
    /** invoice | stripe */
    integrationType: text("integration_type").notNull().default("invoice"),
    dueDate: integer("due_date", { mode: "timestamp_ms" }).notNull(),
    /** Fixed base price in euro cents when no price selector is configured. */
    basePriceCents: integer("base_price_cents").notNull().default(0),
    /** Optional registration form field name used to select price tier. */
    priceSelector: text("price_selector"),
    /** JSON map of choice value -> price in euro cents. */
    selectionPricesJson: text("selection_prices_json").notNull().default("{}"),
    currency: text("currency").notNull().default("EUR"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_event_billing_configs_created_at").on(table.createdAt)],
);

export const eventInvoices = sqliteTable(
  "event_invoices",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    attendeeId: text("attendee_id")
      .notNull()
      .references(() => eventAttendees.id, { onDelete: "restrict" }),
    invoiceNumber: text("invoice_number").notNull().unique(),
    /** Finnish 7-3-1 checksum-protected bank reference number. */
    referenceNumber: text("reference_number").notNull().unique(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    invoiceDate: integer("invoice_date", { mode: "timestamp_ms" }).notNull(),
    dueDate: integer("due_date", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("uniq_event_invoices_event_attendee").on(table.eventId, table.attendeeId),
    index("idx_event_invoices_event").on(table.eventId),
    index("idx_event_invoices_attendee").on(table.attendeeId),
    index("idx_event_invoices_created_at").on(table.createdAt),
  ],
);
