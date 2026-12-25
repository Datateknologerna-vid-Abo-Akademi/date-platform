export const ALLOWED_RECEIPT_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp", "pdf"]);
export const ALLOWED_SIGNATURE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);
export const MAX_RECEIPTS_PER_CLAIM = 10;
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_RECEIPT_BYTES = 30 * 1024 * 1024;
export const MAX_EXPENSE_AMOUNT_CENTS = 100_000_000;

const STRICT_EUR_AMOUNT_RE = /^(\d+)(?:[.,](\d{1,2}))?$/;

/**
 * Strictly parses a positive EUR decimal string (using either `.` or `,` as the
 * decimal separator, up to 2 fractional digits) into integer cents. Rejects
 * trailing garbage (`25abc`), ambiguous thousands/decimal punctuation (`1,000.50`),
 * zero/negative values, and amounts above `MAX_EXPENSE_AMOUNT_CENTS`.
 */
export function parsePositiveEurToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = STRICT_EUR_AMOUNT_RE.exec(trimmed);
  if (!match) return null;
  const euros = Number.parseInt(match[1] ?? "0", 10);
  const centsPart = (match[2] ?? "").padEnd(2, "0");
  const cents = Number.parseInt(centsPart || "0", 10);
  if (!Number.isSafeInteger(euros) || !Number.isSafeInteger(cents)) {
    return null;
  }
  const totalCents = euros * 100 + cents;
  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents <= 0 ||
    totalCents > MAX_EXPENSE_AMOUNT_CENTS
  ) {
    return null;
  }
  return totalCents;
}

/**
 * ISO 13616 mod-97 IBAN validator (parity with Django `expenses` schwifty check).
 */
export function isValidIban(raw: string): boolean {
  const normalized = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(normalized)) {
    return false;
  }
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const val = code - 55; // A=10 .. Z=35
      remainder = (remainder * 100 + val) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

/**
 * Generates an opaque private Backblaze B2 key `expenses/receipts/<year>/<uuid>.<ext>`
 * so original filenames can never leak or be guessed (parity with `docs/dev/expenses.md`).
 */
export function buildReceiptStorageKey(
  originalFilename: string,
  year = new Date().getUTCFullYear(),
): string {
  const dotIndex = originalFilename.lastIndexOf(".");
  const ext = dotIndex >= 0 ? originalFilename.slice(dotIndex + 1).toLowerCase() : "";
  const safeExt = ALLOWED_RECEIPT_EXTENSIONS.has(ext) ? `.${ext}` : "";
  return `expenses/receipts/${year}/${crypto.randomUUID()}${safeExt}`;
}

export function buildSignatureStorageKey(
  originalFilename: string,
  year = new Date().getUTCFullYear(),
): string {
  const dotIndex = originalFilename.lastIndexOf(".");
  const ext = dotIndex >= 0 ? originalFilename.slice(dotIndex + 1).toLowerCase() : "";
  const safeExt = ALLOWED_SIGNATURE_EXTENSIONS.has(ext) ? `.${ext}` : ".png";
  return `expenses/signatures/${year}/${crypto.randomUUID()}${safeExt}`;
}

export function formatExpenseStatus(status: string, locale: "sv" | "en" | "fi"): string {
  if (status === "approved") {
    return locale === "en" ? "Approved" : locale === "fi" ? "Hyväksytty" : "Godkänd";
  }
  if (status === "rejected") {
    return locale === "en" ? "Rejected" : locale === "fi" ? "Hylätty" : "Avslagen";
  }
  return locale === "en" ? "Pending" : locale === "fi" ? "Odottaa" : "Väntar";
}

export function formatPaymentMethod(method: string, locale: "sv" | "en" | "fi"): string {
  if (method === "cash") {
    return locale === "en" ? "Cash" : locale === "fi" ? "Käteinen" : "Kontant";
  }
  return locale === "en" ? "Bank transfer" : locale === "fi" ? "Tilisiirto" : "Banköverföring";
}
