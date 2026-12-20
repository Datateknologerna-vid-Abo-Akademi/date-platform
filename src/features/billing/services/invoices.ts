import { and, eq } from "drizzle-orm";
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
  type PreparedOutboxEntry,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import {
  formatFinnishReferenceNumber,
  generateFinnishReferenceNumber,
  resolveSelectionPriceCents,
} from "../reference";
import { eventBillingConfigurations, eventInvoices } from "../schema";
import { persistAndDispatchBillingEmailOnce, randomDigits } from "./shared";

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

export async function deleteBillingInvoiceAdmin(env: PlatformEnv, invoiceId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(eventInvoices)
    .where(eq(eventInvoices.id, invoiceId))
    .returning({ id: eventInvoices.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}
