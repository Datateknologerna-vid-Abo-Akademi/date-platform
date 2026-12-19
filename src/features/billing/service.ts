import { and, asc, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { eventAttendees, events } from "@/features/events/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { isPlaceholderEmail } from "@/platform/email/placeholder";
import {
  buildBillingInvoiceEmail,
  buildFreeEventConfirmationEmail,
} from "@/platform/email/templates";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { pickLocalizedText } from "@/platform/i18n";
import {
  buildConditionalRawOutboxInsert,
  dispatchOutboxEntriesFastPath,
  insertOutboxEntryStandalone,
  type PreparedOutboxEntry,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { escapeCsvCell } from "@/platform/security/csv";
import {
  formatFinnishReferenceNumber,
  generateFinnishReferenceNumber,
  resolveSelectionPriceCents,
} from "./reference";
import { eventBillingConfigurations, eventInvoices } from "./schema";

function isForeignKeyConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (
      message.includes("foreign key constraint") ||
      message.includes("constraint failed: foreign key") ||
      message.includes("foreign key")
    ) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

async function persistAndDispatchBillingEmailOnce(
  env: PlatformEnv,
  entry: PreparedOutboxEntry,
  now = new Date(),
): Promise<void> {
  const inserted = await insertOutboxEntryStandalone(env, entry);
  if (inserted) {
    await dispatchOutboxEntriesFastPath(env, [entry], { now });
  }
}

export {
  calculateFinnishCheckDigit,
  formatFinnishReferenceNumber,
  generateFinnishReferenceNumber,
  isValidFinnishReferenceNumber,
  resolveSelectionPriceCents,
} from "./reference";

function randomDigits(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    const digit = (bytes[i] ?? 0) % 10;
    // Keep the leading digit non-zero so reference numbers never drop digits.
    out += String(i === 0 && digit === 0 ? 1 : digit);
  }
  return out;
}

/**
 * Creates an invoice row with a Finnish 7-3-1 bank reference number for a registered
 * attendee (falling back to parent event billing config if the event is a child event).
 * Free registrations (`amountCents === 0`) skip invoice creation and queue a confirmation.
 */
export async function createInvoiceForAttendee(
  env: PlatformEnv,
  eventId: string,
  attendeeId: string,
  locale: "sv" | "en" | "fi" = "sv",
): Promise<
  | { status: "skipped_no_billing_config" }
  | { status: "unsupported_integration" }
  | { status: "free_confirmation_queued" }
  | { status: "invoice_created"; invoiceId: string; referenceNumber: string; amountCents: number }
> {
  const db = createDb(env.DB);
  const association = getAssociationConfig(env);
  if (!association.features.billing) {
    return { status: "skipped_no_billing_config" };
  }

  const [event, attendee] = await Promise.all([
    db.query.events.findFirst({ where: eq(events.id, eventId) }),
    db.query.eventAttendees.findFirst({ where: eq(eventAttendees.id, attendeeId) }),
  ]);

  if (
    !event ||
    !attendee ||
    (attendee.eventId !== event.id && attendee.eventId !== event.parentEventId)
  ) {
    return { status: "skipped_no_billing_config" };
  }

  let billingConfig = await db.query.eventBillingConfigurations.findFirst({
    where: eq(eventBillingConfigurations.eventId, event.id),
  });
  if (!billingConfig && event.parentEventId) {
    billingConfig = await db.query.eventBillingConfigurations.findFirst({
      where: eq(eventBillingConfigurations.eventId, event.parentEventId),
    });
  }
  if (!billingConfig) {
    return { status: "skipped_no_billing_config" };
  }
  if (billingConfig.integrationType !== "invoice") {
    return { status: "unsupported_integration" };
  }

  let selectionPrices: Record<string, number> = {};
  let attendeePreferences: Record<string, unknown> = {};
  try {
    selectionPrices = JSON.parse(billingConfig.selectionPricesJson) as Record<string, number>;
  } catch {
    selectionPrices = {};
  }
  try {
    attendeePreferences = JSON.parse(attendee.preferencesJson) as Record<string, unknown>;
  } catch {
    attendeePreferences = {};
  }

  const amountCents = resolveSelectionPriceCents({
    basePriceCents: billingConfig.basePriceCents,
    priceSelector: billingConfig.priceSelector,
    selectionPrices,
    attendeePreferences,
  });

  const eventTitle = pickLocalizedText(
    { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
    locale,
  );
  const attendeeFullName = `${attendee.firstName} ${attendee.lastName}`.trim() || attendee.email;

  if (amountCents === 0) {
    if (!isPlaceholderEmail(attendee.email)) {
      const email = buildFreeEventConfirmationEmail({
        association,
        locale,
        eventTitle,
        attendeeName: attendeeFullName,
        cancellingDeadline: event.signUpCancellingDeadline,
      });
      const now = new Date();
      const entry = prepareOutboxEntry(
        {
          type: "email.send",
          to: attendee.email,
          subject: email.subject,
          textBody: email.textBody,
          htmlBody: email.htmlBody,
          locale: email.locale,
        },
        {
          id: `billing:free_confirmation:${event.id}:${attendee.id}`,
          now,
        },
      );
      await persistAndDispatchBillingEmailOnce(env, entry, now);
    }
    return { status: "free_confirmation_queued" };
  }

  const prepareInvoiceEmailEntry = (
    invoice: {
      id: string;
      invoiceNumber: string;
      referenceNumber: string;
      amountCents: number;
    },
    now: Date,
  ): PreparedOutboxEntry | null => {
    if (isPlaceholderEmail(attendee.email)) return null;
    const formattedAmount = (invoice.amountCents / 100).toFixed(2).replace(".", ",");
    const email = buildBillingInvoiceEmail({
      association,
      locale,
      eventTitle,
      attendeeName: attendeeFullName,
      invoiceNumber: invoice.invoiceNumber,
      formattedReference: formatFinnishReferenceNumber(invoice.referenceNumber),
      formattedAmount,
      currency: billingConfig.currency,
      dueDate: billingConfig.dueDate,
      cancellingDeadline: event.signUpCancellingDeadline,
      recipient: env.BILLING_RECIPIENT?.trim() || association.billing?.recipient,
      iban: env.BILLING_IBAN?.trim() || association.billing?.iban,
      bic: env.BILLING_BIC?.trim() || association.billing?.bic,
    });
    return prepareOutboxEntry(
      {
        type: "email.send",
        to: attendee.email,
        subject: email.subject,
        textBody: email.textBody,
        htmlBody: email.htmlBody,
        locale: email.locale,
      },
      {
        id: `billing:invoice_email:${invoice.id}`,
        now,
      },
    );
  };

  const existing = await db
    .select({
      id: eventInvoices.id,
      invoiceNumber: eventInvoices.invoiceNumber,
      referenceNumber: eventInvoices.referenceNumber,
      amountCents: eventInvoices.amountCents,
    })
    .from(eventInvoices)
    .where(and(eq(eventInvoices.eventId, event.id), eq(eventInvoices.attendeeId, attendee.id)))
    .limit(1);

  if (existing[0]) {
    const now = new Date();
    const existingEntry = prepareInvoiceEmailEntry(existing[0], now);
    if (existingEntry) {
      await persistAndDispatchBillingEmailOnce(env, existingEntry, now);
    }
    return {
      status: "invoice_created",
      invoiceId: existing[0].id,
      referenceNumber: existing[0].referenceNumber,
      amountCents: existing[0].amountCents,
    };
  }

  const now = new Date();
  const invoiceId = crypto.randomUUID();
  let invoiceNumber = "";
  let referenceNumber = "";
  let inserted = false;
  let committedEmailEntry: PreparedOutboxEntry | null = null;

  for (let attempt = 0; attempt < 5; attempt++) {
    invoiceNumber = `${now.getUTCFullYear()}-${randomDigits(6)}`;
    referenceNumber = generateFinnishReferenceNumber(randomDigits(9));
    const emailEntry = prepareInvoiceEmailEntry(
      {
        id: invoiceId,
        invoiceNumber,
        referenceNumber,
        amountCents,
      },
      now,
    );
    try {
      const insertInvoiceStmt = env.DB.prepare(
        `INSERT INTO event_invoices (
           id, event_id, attendee_id, invoice_number, reference_number,
           amount_cents, currency, invoice_date, due_date, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM event_invoices WHERE event_id = ? AND attendee_id = ?
         )`,
      ).bind(
        invoiceId,
        event.id,
        attendee.id,
        invoiceNumber,
        referenceNumber,
        amountCents,
        billingConfig.currency,
        now.getTime(),
        billingConfig.dueDate.getTime(),
        now.getTime(),
        event.id,
        attendee.id,
      );

      const batchStmts = emailEntry
        ? [
            insertInvoiceStmt,
            buildConditionalRawOutboxInsert(
              env,
              emailEntry,
              "SELECT 1 FROM event_invoices WHERE id = ?",
              [invoiceId],
            ),
          ]
        : [insertInvoiceStmt];
      const [insertRes] = await env.DB.batch(batchStmts);

      if (!insertRes?.meta?.changes) {
        // Another concurrent worker already inserted an invoice for this (event, attendee).
        const winner = await db
          .select({
            id: eventInvoices.id,
            invoiceNumber: eventInvoices.invoiceNumber,
            referenceNumber: eventInvoices.referenceNumber,
            amountCents: eventInvoices.amountCents,
          })
          .from(eventInvoices)
          .where(
            and(eq(eventInvoices.eventId, event.id), eq(eventInvoices.attendeeId, attendee.id)),
          )
          .limit(1);
        if (winner[0]) {
          const winnerEntry = prepareInvoiceEmailEntry(winner[0], now);
          if (winnerEntry) {
            await persistAndDispatchBillingEmailOnce(env, winnerEntry, now);
          }
          return {
            status: "invoice_created",
            invoiceId: winner[0].id,
            referenceNumber: winner[0].referenceNumber,
            amountCents: winner[0].amountCents,
          };
        }
      }
      inserted = true;
      committedEmailEntry = emailEntry;
      break;
    } catch (error) {
      if (attempt < 4 && isUniqueConstraintError(error)) {
        continue;
      }
      throw error;
    }
  }
  if (!inserted) {
    throw new Error("Failed to allocate unique invoice and reference number.");
  }

  if (committedEmailEntry) {
    await dispatchOutboxEntriesFastPath(env, [committedEmailEntry], { now });
  }

  return {
    status: "invoice_created",
    invoiceId,
    referenceNumber,
    amountCents,
  };
}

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

export async function hasEventBillingConfig(env: PlatformEnv, eventId: string): Promise<boolean> {
  const db = createDb(env.DB);
  const existing = await db
    .select({ id: eventBillingConfigurations.id })
    .from(eventBillingConfigurations)
    .where(eq(eventBillingConfigurations.eventId, eventId))
    .limit(1);
  return existing.length > 0;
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

export type BillingConfigAdminListParams = {
  query?: string;
  integration?: "all" | "invoice" | "stripe";
  page?: number;
  pageSize?: number;
};

export async function listBillingConfigsAdminPage(
  env: PlatformEnv,
  params: BillingConfigAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    conditions.push(sql`LOWER(${events.titleSv}) LIKE ${`%${needle}%`}`);
  }
  if (params.integration && params.integration !== "all") {
    conditions.push(eq(eventBillingConfigurations.integrationType, params.integration));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(eventBillingConfigurations.eventId, events.id);
  const [countRow] = await db
    .select({ total: count() })
    .from(eventBillingConfigurations)
    .innerJoin(events, join)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = await db
    .select({
      id: eventBillingConfigurations.id,
      eventId: eventBillingConfigurations.eventId,
      integrationType: eventBillingConfigurations.integrationType,
      dueDate: eventBillingConfigurations.dueDate,
      basePriceCents: eventBillingConfigurations.basePriceCents,
      priceSelector: eventBillingConfigurations.priceSelector,
      selectionPricesJson: eventBillingConfigurations.selectionPricesJson,
      currency: eventBillingConfigurations.currency,
      createdAt: eventBillingConfigurations.createdAt,
      eventTitleSv: events.titleSv,
      eventSlug: events.slug,
      eventDateStart: events.eventDateStart,
    })
    .from(eventBillingConfigurations)
    .innerJoin(events, join)
    .where(whereClause)
    .orderBy(desc(eventBillingConfigurations.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const pageEventIds = rows.map((row) => row.eventId);
  const invoiceCountByEvent = new Map<string, number>();
  for (let i = 0; i < pageEventIds.length; i += 40) {
    const chunk = pageEventIds.slice(i, i + 40);
    const chunkSet = new Set(chunk);
    const invoiceCounts = await db
      .select({
        eventId: events.id,
        parentEventId: events.parentEventId,
        total: count(),
      })
      .from(eventInvoices)
      .innerJoin(events, eq(events.id, eventInvoices.eventId))
      .where(or(inArray(events.id, chunk), inArray(events.parentEventId, chunk)))
      .groupBy(events.id, events.parentEventId);
    for (const row of invoiceCounts) {
      const total = Number(row.total);
      if (chunkSet.has(row.eventId)) {
        invoiceCountByEvent.set(row.eventId, (invoiceCountByEvent.get(row.eventId) ?? 0) + total);
      }
      if (row.parentEventId && chunkSet.has(row.parentEventId)) {
        invoiceCountByEvent.set(
          row.parentEventId,
          (invoiceCountByEvent.get(row.parentEventId) ?? 0) + total,
        );
      }
    }
  }
  return {
    items: rows.map((row) => ({
      ...row,
      invoiceCount: invoiceCountByEvent.get(row.eventId) ?? 0,
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getBillingConfigAdmin(env: PlatformEnv, eventId: string) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: eventBillingConfigurations.id,
      eventId: eventBillingConfigurations.eventId,
      integrationType: eventBillingConfigurations.integrationType,
      dueDate: eventBillingConfigurations.dueDate,
      basePriceCents: eventBillingConfigurations.basePriceCents,
      priceSelector: eventBillingConfigurations.priceSelector,
      selectionPricesJson: eventBillingConfigurations.selectionPricesJson,
      currency: eventBillingConfigurations.currency,
      createdAt: eventBillingConfigurations.createdAt,
      eventTitleSv: events.titleSv,
      eventSlug: events.slug,
      eventDateStart: events.eventDateStart,
    })
    .from(eventBillingConfigurations)
    .innerJoin(events, eq(eventBillingConfigurations.eventId, events.id))
    .where(eq(eventBillingConfigurations.eventId, eventId))
    .limit(1);
  const config = rows[0];
  if (!config) return null;
  const [countRow] = await db
    .select({ total: count() })
    .from(eventInvoices)
    .innerJoin(events, eq(events.id, eventInvoices.eventId))
    .where(or(eq(events.id, eventId), eq(events.parentEventId, eventId)));
  return { ...config, invoiceCount: Number(countRow?.total ?? 0) };
}

export async function listBillingEventOptionsAdmin(
  env: PlatformEnv,
  options: { unconfiguredOnly?: boolean } = {},
) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: events.id,
      titleSv: events.titleSv,
      eventDateStart: events.eventDateStart,
      configId: eventBillingConfigurations.id,
    })
    .from(events)
    .leftJoin(eventBillingConfigurations, eq(eventBillingConfigurations.eventId, events.id))
    .where(options.unconfiguredOnly ? isNull(eventBillingConfigurations.id) : undefined)
    .orderBy(desc(events.eventDateStart))
    .limit(500);
  return rows.map((row) => ({
    id: row.id,
    titleSv: row.titleSv,
    eventDateStart: row.eventDateStart,
    hasConfig: Boolean(row.configId),
  }));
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
    .innerJoin(events, eq(eventInvoices.eventId, events.id))
    .groupBy(events.id, events.titleSv)
    .orderBy(asc(events.titleSv));
  return rows;
}

export async function upsertEventBillingConfigAdmin(
  env: PlatformEnv,
  input: {
    eventId: string;
    integrationType: "invoice" | "stripe";
    dueDate: Date;
    basePriceCents: number;
    priceSelector?: string | null;
    selectionPricesJson?: string;
    currency?: string;
  },
  options?: { mode?: "create" | "update" | "upsert" },
): Promise<{ ok: true } | { ok: false; code: "already_exists" | "not_found" | "event_not_found" }> {
  const db = createDb(env.DB);
  const mode = options?.mode ?? "upsert";
  const now = new Date();
  const id = crypto.randomUUID();
  const editableFields = {
    integrationType: input.integrationType,
    dueDate: input.dueDate,
    basePriceCents: input.basePriceCents,
    priceSelector: input.priceSelector?.trim() || null,
    selectionPricesJson: input.selectionPricesJson?.trim() || "{}",
    currency: (input.currency ?? "EUR").trim().toUpperCase(),
  };

  if (mode === "update") {
    const updated = await db
      .update(eventBillingConfigurations)
      .set(editableFields)
      .where(eq(eventBillingConfigurations.eventId, input.eventId))
      .returning({ id: eventBillingConfigurations.id });
    return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  }

  if (mode === "create") {
    try {
      await db.insert(eventBillingConfigurations).values({
        id,
        eventId: input.eventId,
        ...editableFields,
        createdAt: now,
      });
      return { ok: true };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false, code: "already_exists" };
      }
      if (isForeignKeyConstraintError(error)) {
        return { ok: false, code: "event_not_found" };
      }
      throw error;
    }
  }

  try {
    await db
      .insert(eventBillingConfigurations)
      .values({
        id,
        eventId: input.eventId,
        ...editableFields,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: eventBillingConfigurations.eventId,
        set: editableFields,
      });
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "event_not_found" };
    }
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
    const updated = await db
      .update(eventBillingConfigurations)
      .set(editableFields)
      .where(eq(eventBillingConfigurations.eventId, input.eventId))
      .returning({ id: eventBillingConfigurations.id });
    if (updated.length === 0) {
      throw error;
    }
  }
  return { ok: true };
}

export async function deleteEventBillingConfigAdmin(env: PlatformEnv, eventId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(eventBillingConfigurations)
    .where(eq(eventBillingConfigurations.eventId, eventId))
    .returning({ id: eventBillingConfigurations.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}

export async function deleteBillingInvoiceAdmin(env: PlatformEnv, invoiceId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(eventInvoices)
    .where(eq(eventInvoices.id, invoiceId))
    .returning({ id: eventInvoices.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}
