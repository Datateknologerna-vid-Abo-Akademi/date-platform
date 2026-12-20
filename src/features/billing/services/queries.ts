import { and, asc, count, desc, eq, or, sql } from "drizzle-orm";
import { eventAttendees, events } from "@/features/events/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { escapeCsvCell } from "@/platform/security/csv";
import { eventBillingConfigurations, eventInvoices } from "../schema";

/**
 * Builds the reference-number CSV export matching Django's `EventBillingConfigurationAdmin`
 * `/ref_numbers/` export.
 */
export async function exportEventInvoicesCsv(env: PlatformEnv, eventId: string): Promise<string> {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      invoiceNumber: eventInvoices.invoiceNumber,
      referenceNumber: eventInvoices.referenceNumber,
      amountCents: eventInvoices.amountCents,
      currency: eventInvoices.currency,
      invoiceDate: eventInvoices.invoiceDate,
      dueDate: eventInvoices.dueDate,
      firstName: eventAttendees.firstName,
      lastName: eventAttendees.lastName,
      email: eventAttendees.email,
      attendeeNr: eventAttendees.attendeeNr,
    })
    .from(eventInvoices)
    .innerJoin(events, eq(events.id, eventInvoices.eventId))
    .innerJoin(eventAttendees, eq(eventAttendees.id, eventInvoices.attendeeId))
    .where(or(eq(events.id, eventId), eq(events.parentEventId, eventId)))
    .orderBy(desc(eventInvoices.createdAt));

  const header = [
    "invoice_number",
    "reference_number",
    "amount",
    "currency",
    "invoice_date",
    "due_date",
    "attendee_nr",
    "first_name",
    "last_name",
    "email",
  ];

  const lines = [
    header.join(","),
    ...rows.map((row) =>
      [
        row.invoiceNumber,
        row.referenceNumber,
        (row.amountCents / 100).toFixed(2),
        row.currency,
        row.invoiceDate.toISOString().slice(0, 10),
        row.dueDate.toISOString().slice(0, 10),
        String(row.attendeeNr),
        row.firstName,
        row.lastName,
        row.email,
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ];

  return `${lines.join("\n")}\n`;
}

export async function listBillingAdmin(
  env: PlatformEnv,
  options:
    | number
    | {
        includeConfigs?: boolean;
        includeInvoices?: boolean;
        limit?: number;
      } = {},
) {
  const normalized =
    typeof options === "number"
      ? { includeConfigs: true, includeInvoices: true, limit: options }
      : {
          includeConfigs: options.includeConfigs ?? true,
          includeInvoices: options.includeInvoices ?? true,
          limit: options.limit ?? 200,
        };
  const db = createDb(env.DB);
  const [eventRows, configs, invoices] = await Promise.all([
    db
      .select({
        id: events.id,
        slug: events.slug,
        titleSv: events.titleSv,
        eventDateStart: events.eventDateStart,
      })
      .from(events)
      .orderBy(desc(events.eventDateStart))
      .limit(200),
    normalized.includeConfigs
      ? db
          .select()
          .from(eventBillingConfigurations)
          .orderBy(desc(eventBillingConfigurations.createdAt))
      : Promise.resolve([]),
    normalized.includeInvoices
      ? db
          .select({
            id: eventInvoices.id,
            eventId: eventInvoices.eventId,
            eventTitleSv: events.titleSv,
            invoiceNumber: eventInvoices.invoiceNumber,
            referenceNumber: eventInvoices.referenceNumber,
            amountCents: eventInvoices.amountCents,
            currency: eventInvoices.currency,
            invoiceDate: eventInvoices.invoiceDate,
            dueDate: eventInvoices.dueDate,
            attendeeName: eventAttendees.firstName,
            attendeeLastName: eventAttendees.lastName,
            attendeeEmail: eventAttendees.email,
          })
          .from(eventInvoices)
          .innerJoin(events, eq(events.id, eventInvoices.eventId))
          .innerJoin(eventAttendees, eq(eventAttendees.id, eventInvoices.attendeeId))
          .orderBy(desc(eventInvoices.createdAt))
          .limit(normalized.limit)
      : Promise.resolve([]),
  ]);

  return { events: eventRows, configs, invoices };
}

export type BillingInvoiceAdminListParams = {
  query?: string;
  eventId?: string;
  page?: number;
  pageSize?: number;
};

export async function listBillingInvoicesAdminPage(
  env: PlatformEnv,
  params: BillingInvoiceAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    const referencePattern = `%${needle.replace(/\s+/g, "")}%`;
    conditions.push(
      sql`(LOWER(${eventInvoices.invoiceNumber}) LIKE ${pattern} OR LOWER(${eventInvoices.referenceNumber}) LIKE ${referencePattern} OR LOWER(${eventAttendees.firstName}) LIKE ${pattern} OR LOWER(${eventAttendees.lastName}) LIKE ${pattern} OR LOWER(${eventAttendees.email}) LIKE ${pattern} OR LOWER(${events.titleSv}) LIKE ${pattern})`,
    );
  }
  if (params.eventId) {
    conditions.push(
      or(eq(eventInvoices.eventId, params.eventId), eq(events.parentEventId, params.eventId)),
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const eventJoin = eq(eventInvoices.eventId, events.id);
  const attendeeJoin = eq(eventInvoices.attendeeId, eventAttendees.id);
  const [countRow] = await db
    .select({ total: count() })
    .from(eventInvoices)
    .innerJoin(events, eventJoin)
    .innerJoin(eventAttendees, attendeeJoin)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = await db
    .select({
      id: eventInvoices.id,
      eventId: eventInvoices.eventId,
      eventTitleSv: events.titleSv,
      invoiceNumber: eventInvoices.invoiceNumber,
      referenceNumber: eventInvoices.referenceNumber,
      amountCents: eventInvoices.amountCents,
      currency: eventInvoices.currency,
      invoiceDate: eventInvoices.invoiceDate,
      dueDate: eventInvoices.dueDate,
      attendeeName: eventAttendees.firstName,
      attendeeLastName: eventAttendees.lastName,
      attendeeEmail: eventAttendees.email,
    })
    .from(eventInvoices)
    .innerJoin(events, eventJoin)
    .innerJoin(eventAttendees, attendeeJoin)
    .where(whereClause)
    .orderBy(desc(eventInvoices.createdAt), asc(eventInvoices.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items: rows, totalCount, page, pageSize, totalPages };
}

export async function listBillingInvoiceEventOptionsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const rows = await db
    .select({ id: events.id, titleSv: events.titleSv })
    .from(eventInvoices)
    .innerJoin(events, eq(events.id, eventInvoices.eventId))
    .groupBy(events.id, events.titleSv)
    .orderBy(asc(events.titleSv));
  return rows;
}
