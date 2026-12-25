const NON_NEGATIVE_DECIMAL_RE = /^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;

/**
 * Parses a non-negative price or amount with either a dot or comma decimal
 * separator into integer cents. Rejects trailing garbage, signs, exponents,
 * and multiple separators.
 */
export function parseNonNegativeDecimalToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (!NON_NEGATIVE_DECIMAL_RE.test(trimmed)) return null;
  const [wholePart = "", fractionPart = ""] = trimmed.replace(",", ".").split(".");
  const whole = wholePart === "" ? 0 : Number.parseInt(wholePart, 10);
  if (!Number.isSafeInteger(whole)) return null;
  const fraction = fractionPart.padEnd(3, "0");
  const centsPart = Number.parseInt(fraction.slice(0, 2), 10);
  const roundingDigit = Number.parseInt(fraction.charAt(2) || "0", 10);
  const cents = whole * 100 + centsPart + (roundingDigit >= 5 ? 1 : 0);
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

export type SubscriptionPlanOption = {
  id: string;
  name: string;
  priceCents: number;
  doesExpire: boolean;
  renewalScale: string | null;
  renewalPeriod: number | null;
};

export type SubscriptionPaymentDraft = {
  userId: string;
  subscriptionId: string;
  datePaid: string;
  dateExpires: string;
  lifetime: boolean;
  amountPaidEur: string;
};

export function toPaymentDateInput(value: Date | string | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

const DATE_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDateInput(value: string): Date | null {
  const match = DATE_INPUT_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function formatUtcDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function addCalendarMonths(base: Date, months: number): Date {
  const totalMonths = base.getUTCFullYear() * 12 + base.getUTCMonth() + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const clampedDay = Math.min(base.getUTCDate(), daysInUtcMonth(targetYear, targetMonth));
  return new Date(Date.UTC(targetYear, targetMonth, clampedDay));
}

export function computeSubscriptionExpiryFromPlan(
  datePaidIso: string,
  plan: Pick<SubscriptionPlanOption, "doesExpire" | "renewalScale" | "renewalPeriod">,
): { lifetime: boolean; dateExpires: string } {
  if (!plan.doesExpire) {
    return { lifetime: true, dateExpires: "" };
  }
  const normalizedDateInput = DATE_INPUT_RE.test(datePaidIso.trim())
    ? datePaidIso.trim()
    : toPaymentDateInput(datePaidIso);
  const baseDate = parseDateInput(normalizedDateInput);
  const period =
    typeof plan.renewalPeriod === "number" &&
    Number.isInteger(plan.renewalPeriod) &&
    plan.renewalPeriod > 0
      ? plan.renewalPeriod
      : null;
  if (!baseDate || period === null) {
    return { lifetime: false, dateExpires: "" };
  }
  if (plan.renewalScale === "day") {
    const next = new Date(
      Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate() + period),
    );
    return { lifetime: false, dateExpires: formatUtcDate(next) };
  }
  if (plan.renewalScale === "month") {
    return { lifetime: false, dateExpires: formatUtcDate(addCalendarMonths(baseDate, period)) };
  }
  if (plan.renewalScale === "year") {
    return {
      lifetime: false,
      dateExpires: formatUtcDate(addCalendarMonths(baseDate, period * 12)),
    };
  }
  return { lifetime: false, dateExpires: "" };
}

export function emptySubscriptionPaymentDraft(now = new Date()): SubscriptionPaymentDraft {
  const nextYear = new Date(now);
  nextYear.setUTCFullYear(now.getUTCFullYear() + 1);
  return {
    userId: "",
    subscriptionId: "",
    datePaid: now.toISOString().slice(0, 10),
    dateExpires: nextYear.toISOString().slice(0, 10),
    lifetime: false,
    amountPaidEur: "",
  };
}

export function subscriptionPaymentDraftPayload(
  draft: SubscriptionPaymentDraft,
  options: { requireAssignment: boolean },
):
  | {
      ok: true;
      userId: string;
      subscriptionId: string;
      datePaid: string;
      dateExpires: string | null;
      amountPaidCents: number | null;
    }
  | { ok: false; error: string } {
  if (options.requireAssignment && (!draft.userId || !draft.subscriptionId)) {
    return {
      ok: false,
      error: "Select a member and a subscription plan before recording a payment.",
    };
  }
  if (!draft.datePaid) {
    return { ok: false, error: "Choose the date the payment was made." };
  }
  if (!draft.lifetime && !draft.dateExpires) {
    return {
      ok: false,
      error: "Set an expiry date, or tick the lifetime checkbox for a non-expiring payment.",
    };
  }
  const datePaid = parseDateInput(draft.datePaid);
  if (!datePaid) {
    return { ok: false, error: "Enter a valid payment date." };
  }
  const dateExpires =
    draft.lifetime || !draft.dateExpires ? null : parseDateInput(draft.dateExpires);
  if (!draft.lifetime && draft.dateExpires && !dateExpires) {
    return { ok: false, error: "Enter a valid expiry date." };
  }
  if (dateExpires && dateExpires.getTime() < datePaid.getTime()) {
    return { ok: false, error: "Expiry date cannot be before the payment date." };
  }
  let amountPaidCents: number | null = null;
  if (draft.amountPaidEur.trim() !== "") {
    const parsedAmount = parseNonNegativeDecimalToCents(draft.amountPaidEur);
    if (parsedAmount === null) {
      return { ok: false, error: "Enter a valid non-negative amount." };
    }
    amountPaidCents = parsedAmount;
    if (amountPaidCents > 1_000_000_000) {
      return { ok: false, error: "Amount is too large." };
    }
  }
  return {
    ok: true,
    userId: draft.userId,
    subscriptionId: draft.subscriptionId,
    datePaid: new Date(`${draft.datePaid}T12:00:00.000Z`).toISOString(),
    dateExpires: dateExpires ? new Date(`${draft.dateExpires}T23:59:59.000Z`).toISOString() : null,
    amountPaidCents,
  };
}
