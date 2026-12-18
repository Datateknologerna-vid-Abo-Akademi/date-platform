export type BillingConfigDraft = {
  eventId: string;
  integrationType: "invoice" | "stripe";
  basePriceEur: string;
  currency: string;
  dueDate: string;
  priceSelector: string;
  selectionPricesJson: string;
};

export type BillingPriceParseResult = { ok: true; cents: number } | { ok: false; error: string };

/**
 * Parses a euro amount from the admin form without `parseFloat` leniency.
 * Accepts whole euros or a dot/comma decimal separator with at most two
 * decimals, and rejects trailing text such as `15abc`.
 */
export function parseBillingBasePriceEur(raw: string): BillingPriceParseResult {
  const trimmed = raw.trim();
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: "Enter a valid non-negative base price." };
  }
  const whole = Number(match[1]);
  const fraction = match[2] ?? "";
  const cents = whole * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents < 0) {
    return { ok: false, error: "Enter a valid non-negative base price." };
  }
  if (cents > 10_000_000) {
    return { ok: false, error: "Base price is too large." };
  }
  return { ok: true, cents };
}

/**
 * Parses a `YYYY-MM-DD` due date to the end-of-day UTC timestamp stored for
 * invoices, rejecting empty or impossible calendar dates instead of throwing.
 */
export function parseBillingDueDate(
  raw: string,
): { ok: true; iso: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: "Enter a valid due date." };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 0));
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return { ok: false, error: "Enter a valid due date." };
  }
  return { ok: true, iso: date.toISOString() };
}

export function isValidSelectionPricesJson(raw: string): boolean {
  if (!raw.trim()) return true;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    return Object.values(parsed as Record<string, unknown>).every(
      (value) =>
        typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000_000,
    );
  } catch {
    return false;
  }
}

export function formatBillingDateInput(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

export function billingConfigDraftPayload(draft: BillingConfigDraft):
  | {
      ok: true;
      eventId: string;
      integrationType: "invoice" | "stripe";
      dueDate: string;
      basePriceCents: number;
      priceSelector: string | null;
      selectionPricesJson: string;
      currency: string;
    }
  | { ok: false; error: string } {
  if (!draft.eventId) return { ok: false, error: "Choose an event." };
  const price = parseBillingBasePriceEur(draft.basePriceEur);
  if (!price.ok) return price;
  if (!isValidSelectionPricesJson(draft.selectionPricesJson)) {
    return {
      ok: false,
      error:
        "Selection prices must be a JSON object mapping options to non-negative integer cent amounts.",
    };
  }
  const currency = draft.currency.trim().toUpperCase() || "EUR";
  if (currency.length !== 3) {
    return { ok: false, error: "Currency must be a 3-letter code." };
  }
  const dueDate = parseBillingDueDate(draft.dueDate);
  if (!dueDate.ok) return dueDate;
  return {
    ok: true,
    eventId: draft.eventId,
    integrationType: draft.integrationType,
    dueDate: dueDate.iso,
    basePriceCents: price.cents,
    priceSelector: draft.priceSelector.trim() || null,
    selectionPricesJson: draft.selectionPricesJson.trim() || "{}",
    currency,
  };
}
