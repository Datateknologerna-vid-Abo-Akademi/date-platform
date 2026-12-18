import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

export type SubscriptionScale = "year" | "month" | "day";

export type SubscriptionDraft = {
  name: string;
  priceEur: string;
  doesExpire: boolean;
  renewalScale: SubscriptionScale;
  renewalPeriod: string;
};

export const EMPTY_SUBSCRIPTION_DRAFT: SubscriptionDraft = {
  name: "",
  priceEur: "10.00",
  doesExpire: true,
  renewalScale: "year",
  renewalPeriod: "1",
};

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

export function parseWholeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) ? value : null;
}

export function subscriptionDraftPayload(draft: SubscriptionDraft):
  | {
      ok: true;
      name: string;
      priceCents: number;
      doesExpire: boolean;
      renewalScale: SubscriptionScale | null;
      renewalPeriod: number | null;
    }
  | { ok: false; error: string } {
  const name = draft.name.trim();
  if (!name) return { ok: false, error: "Subscription name is required." };
  const priceCents = parseNonNegativeDecimalToCents(draft.priceEur);
  if (priceCents === null) {
    return { ok: false, error: "Enter a valid non-negative price." };
  }
  if (priceCents > 10_000_000) {
    return { ok: false, error: "Price must be 100000 EUR or less." };
  }
  if (!draft.doesExpire) {
    return {
      ok: true,
      name,
      priceCents,
      doesExpire: false,
      renewalScale: null,
      renewalPeriod: null,
    };
  }
  const period = parseWholeNumber(draft.renewalPeriod);
  if (period === null || period < 1 || period > 100) {
    return { ok: false, error: "Renewal period must be a whole number between 1 and 100." };
  }
  return {
    ok: true,
    name,
    priceCents,
    doesExpire: true,
    renewalScale: draft.renewalScale,
    renewalPeriod: period,
  };
}

export function subscriptionExpiryLabel(plan: {
  doesExpire: boolean;
  renewalPeriod: number | null;
  renewalScale: string | null;
}): string {
  if (!plan.doesExpire) return translateAdminPhrase("Lifetime");
  const period = plan.renewalPeriod ?? 1;
  const scale = plan.renewalScale ?? "year";
  const singular = period === 1;
  if (scale !== "year" && scale !== "month" && scale !== "day") {
    return `${period} ${scale}(s)`;
  }
  const templates = {
    year: singular ? "{period} year" : "{period} years",
    month: singular ? "{period} month" : "{period} months",
    day: singular ? "{period} day" : "{period} days",
  } as const;
  return translateAdminPhrase(templates[scale]).replace("{period}", String(period));
}

export function SubscriptionFields({
  value,
  onChange,
  idPrefix = "subscription",
}: {
  value: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  idPrefix?: string;
}) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-name`}>
          {translateAdminPhrase("Name")}
          <Input
            id={`${idPrefix}-name`}
            required
            maxLength={120}
            value={value.name}
            onChange={(event) => onChange({ name: event.target.value })}
            placeholder={translateAdminPhrase("e.g. Årsmedlemskap 2026")}
          />
          <span className="admin-help">
            {translateAdminPhrase("Shown on member signup and renewal pages.")}
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-price`}>
          {translateAdminPhrase("Price (EUR)")}
          <Input
            id={`${idPrefix}-price`}
            type="number"
            step="0.01"
            min="0"
            value={value.priceEur}
            onChange={(event) => onChange({ priceEur: event.target.value })}
          />
          <span className="admin-help">
            {translateAdminPhrase("Stored in cents to avoid rounding drift.")}
          </span>
        </label>
      </div>

      <div>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={value.doesExpire}
            onChange={(event) => onChange({ doesExpire: event.target.checked })}
          />
          <span>
            {translateAdminPhrase("Expires (uncheck for lifetime plans)")}
            <span className="admin-help block">
              {translateAdminPhrase(
                "Unchecked plans never expire and do not ask for a renewal period.",
              )}
            </span>
          </span>
        </label>
      </div>

      {value.doesExpire ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="admin-label" htmlFor={`${idPrefix}-period`}>
            {translateAdminPhrase("Renewal period")}
            <Input
              id={`${idPrefix}-period`}
              type="number"
              min={1}
              max={100}
              required
              value={value.renewalPeriod}
              onChange={(event) => onChange({ renewalPeriod: event.target.value })}
            />
            <span className="admin-help">
              {translateAdminPhrase("A whole number between 1 and 100.")}
            </span>
          </label>
          <label className="admin-label" htmlFor={`${idPrefix}-scale`}>
            {translateAdminPhrase("Renews every")}
            <select
              id={`${idPrefix}-scale`}
              className="admin-input"
              value={value.renewalScale}
              onChange={(event) =>
                onChange({ renewalScale: event.target.value as SubscriptionScale })
              }
            >
              <option value="year">{translateAdminPhrase("year(s)")}</option>
              <option value="month">{translateAdminPhrase("month(s)")}</option>
              <option value="day">{translateAdminPhrase("day(s)")}</option>
            </select>
          </label>
        </div>
      ) : null}
    </div>
  );
}
