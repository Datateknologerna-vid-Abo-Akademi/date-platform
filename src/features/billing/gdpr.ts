import { inArray } from "drizzle-orm";
import { chunkGdprValues, type GdprExportContext } from "@/platform/gdpr/types";
import { eventInvoices } from "./schema";

export interface GdprBillingInvoiceRow {
  id: string;
  attendeeId: string;
  invoiceNumber: string;
  referenceNumber: string;
  amountCents: number;
  currency: string;
  dueDate: Date;
}

export async function exportBillingGdprData(
  ctx: GdprExportContext,
  attendeeIds: readonly string[],
): Promise<GdprBillingInvoiceRow[]> {
  const chunks = chunkGdprValues(attendeeIds, 50);
  if (chunks.length === 0) return [];

  const chunkResults = await Promise.all(
    chunks.map((chunk) =>
      ctx.db
        .select({
          id: eventInvoices.id,
          attendeeId: eventInvoices.attendeeId,
          invoiceNumber: eventInvoices.invoiceNumber,
          referenceNumber: eventInvoices.referenceNumber,
          amountCents: eventInvoices.amountCents,
          currency: eventInvoices.currency,
          dueDate: eventInvoices.dueDate,
        })
        .from(eventInvoices)
        .where(inArray(eventInvoices.attendeeId, chunk)),
    ),
  );
  return chunkResults.flat();
}
