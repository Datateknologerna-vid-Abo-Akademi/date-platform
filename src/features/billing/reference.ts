/**
 * Finnish domestic bank reference number (viitenumero / referensnummer) generator
 * and validator using the standard 7-3-1 weighting algorithm.
 *
 * Parity target: `billing/util.py::generate_reference_number()` in DaTe 2.0.
 */

const WEIGHTS = [7, 3, 1] as const;

export function calculateFinnishCheckDigit(baseDigits: string): string {
  const normalized = baseDigits.replace(/\s+/g, "");
  if (!/^\d{3,19}$/.test(normalized)) {
    throw new Error("Finnish reference base must consist of 3 to 19 digits.");
  }

  let sum = 0;
  let weightIndex = 0;
  for (let i = normalized.length - 1; i >= 0; i--) {
    const digit = normalized.charCodeAt(i) - 48;
    sum += digit * (WEIGHTS[weightIndex % 3] ?? 1);
    weightIndex++;
  }

  const checkDigit = (10 - (sum % 10)) % 10;
  return String(checkDigit);
}

export function generateFinnishReferenceNumber(baseDigits: string): string {
  const normalized = baseDigits.replace(/\s+/g, "").replace(/^0+/, "");
  const checkDigit = calculateFinnishCheckDigit(normalized);
  return `${normalized}${checkDigit}`;
}

export function isValidFinnishReferenceNumber(referenceNumber: string): boolean {
  const normalized = referenceNumber.replace(/\s+/g, "");
  if (!/^\d{4,20}$/.test(normalized) || /^0+$/.test(normalized)) {
    return false;
  }
  const base = normalized.slice(0, -1);
  const providedCheckDigit = normalized.slice(-1);
  return calculateFinnishCheckDigit(base) === providedCheckDigit;
}

/**
 * Formats a Finnish reference number into right-aligned groups of 5 digits for invoices.
 */
export function formatFinnishReferenceNumber(referenceNumber: string): string {
  const normalized = referenceNumber.replace(/\s+/g, "");
  return normalized.replace(/\B(?=(\d{5})+(?!\d))/g, " ");
}

/**
 * Resolves the invoice amount in euro cents for an event registration, matching
 * Django's `billing/util.py::get_selection_price()`.
 */
export function resolveSelectionPriceCents(params: {
  basePriceCents: number;
  priceSelector: string | null;
  selectionPrices: Record<string, number>;
  attendeePreferences: Record<string, unknown>;
}): number {
  if (!params.priceSelector) {
    return params.basePriceCents;
  }

  const chosenValue = params.attendeePreferences[params.priceSelector];
  if (typeof chosenValue !== "string") {
    throw new Error(`Missing price selector answer for field "${params.priceSelector}".`);
  }

  const matchedPrice = Object.hasOwn(params.selectionPrices, chosenValue)
    ? params.selectionPrices[chosenValue]
    : undefined;
  if (typeof matchedPrice !== "number") {
    throw new Error(
      `No configured price for selection "${chosenValue}" on field "${params.priceSelector}".`,
    );
  }
  return matchedPrice;
}
