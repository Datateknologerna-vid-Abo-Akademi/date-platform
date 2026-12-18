import { z } from "zod";

export const ALLOWED_RECEIPT_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp", "pdf"]);
export const ALLOWED_SIGNATURE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);
export const MAX_RECEIPTS_PER_CLAIM = 10;
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_RECEIPT_BYTES = 30 * 1024 * 1024;
export const MAX_BOARD_EMAIL_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
export const MIN_SIGNATURE_SCALE = 50;
export const MAX_SIGNATURE_SCALE = 150;
export const DEFAULT_SIGNATURE_SCALE = 100;
export const MAX_DECISION_NOTE_LENGTH = 2000;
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

export function formatIban(raw: string): string {
  return raw
    .replace(/\s+/g, "")
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, "$1 ");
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

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function todayHelsinkiIsoDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Parses a strict YYYY-MM-DD calendar date and rejects future dates relative to
 * Europe/Helsinki local today. Stores at 12:00 UTC so calendar day never shifts
 * across UTC/Helsinki conversions.
 */
export function parseIsoDateNotFuture(raw: string, now = new Date()): Date | null {
  const trimmed = raw.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return null;
  const year = Number.parseInt(match[1] ?? "0", 10);
  const month = Number.parseInt(match[2] ?? "0", 10);
  const day = Number.parseInt(match[3] ?? "0", 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  const today = todayHelsinkiIsoDate(now);
  if (trimmed > today) {
    return null;
  }
  return parsed;
}

export const ExpenseClaimInputSchema = z
  .object({
    recipientName: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(2000),
    amountCents: z.number().int().min(1).max(MAX_EXPENSE_AMOUNT_CENTS),
    paymentMethod: z.enum(["bank", "cash"]),
    bankAccount: z.string().trim().default(""),
  })
  .superRefine((data, ctx) => {
    if (data.paymentMethod === "bank") {
      if (!data.bankAccount || !isValidIban(data.bankAccount)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["bankAccount"],
          message: "A valid IBAN is required for bank transfers.",
        });
      }
    }
  });

export type ExpenseClaimInput = z.infer<typeof ExpenseClaimInputSchema>;

export const ExpenseAdminUpdateSchema = ExpenseClaimInputSchema.and(
  z.object({
    decisionNote: z.string().trim().max(MAX_DECISION_NOTE_LENGTH).optional(),
  }),
);

export type ExpenseAdminUpdateInput = z.infer<typeof ExpenseAdminUpdateSchema>;

export const ExpenseDecisionInputSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    decisionDate: z.string().regex(ISO_DATE_RE, "Enter a valid decision date (YYYY-MM-DD)."),
    decisionNote: z.string().trim().max(MAX_DECISION_NOTE_LENGTH).default(""),
  })
  .superRefine((data, ctx) => {
    if (data.decision === "rejected" && data.decisionNote.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["decisionNote"],
        message: "A reason is required when rejecting a claim.",
      });
    }
  });

export type ExpenseDecisionInput = z.infer<typeof ExpenseDecisionInputSchema>;

export const ExpensePaidInputSchema = z.object({
  paidDate: z.string().regex(ISO_DATE_RE, "Enter a valid payment date (YYYY-MM-DD)."),
});

export type ExpensePaidInput = z.infer<typeof ExpensePaidInputSchema>;

export const ExpenseSignatureCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  storageKey: z.string().trim().min(1),
  scale: z
    .number()
    .int()
    .min(MIN_SIGNATURE_SCALE)
    .max(MAX_SIGNATURE_SCALE)
    .default(DEFAULT_SIGNATURE_SCALE),
  isActive: z.boolean().default(false),
});

export type ExpenseSignatureCreateInput = z.infer<typeof ExpenseSignatureCreateSchema>;

export const ExpenseSignatureUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  storageKey: z.string().trim().min(1).optional(),
  scale: z.number().int().min(MIN_SIGNATURE_SCALE).max(MAX_SIGNATURE_SCALE),
  isActive: z.boolean(),
});

export type ExpenseSignatureUpdateInput = z.infer<typeof ExpenseSignatureUpdateSchema>;

export type ExpenseStage = "pending" | "approved" | "rejected" | "signed" | "paid";

export function getExpenseStage(claim: {
  status: string;
  signedById?: string | null;
  treasurerSignatureDate?: Date | null;
  paidAt?: Date | null;
}): ExpenseStage {
  if (claim.paidAt != null) return "paid";
  if (claim.treasurerSignatureDate != null || claim.signedById != null) return "signed";
  if (claim.status === "approved") return "approved";
  if (claim.status === "rejected") return "rejected";
  return "pending";
}

export function expenseStageLabel(stage: ExpenseStage): string {
  switch (stage) {
    case "paid":
      return "Paid";
    case "signed":
      return "Signed";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    default:
      return "Pending";
  }
}

export function formatExpenseStage(stage: ExpenseStage, locale: "sv" | "en" | "fi"): string {
  if (stage === "paid") {
    return locale === "en" ? "Paid" : locale === "fi" ? "Maksettu" : "Betald";
  }
  if (stage === "signed") {
    return locale === "en" ? "Signed" : locale === "fi" ? "Allekirjoitettu" : "Signerad";
  }
  return formatExpenseStatus(stage, locale);
}

export function expenseStageTone(
  stage: ExpenseStage,
): "warning" | "success" | "info" | "neutral" | "danger" {
  switch (stage) {
    case "pending":
      return "warning";
    case "approved":
      return "success";
    case "signed":
      return "info";
    case "paid":
      return "neutral";
    case "rejected":
      return "danger";
  }
}

/**
 * Parity rule (`docs/dev/expenses.md`):
 * A signed claim cannot be moved off `approved` without removing the signing first.
 */
export function canTransitionExpenseStatus(params: {
  isSigned: boolean;
  nextStatus: "pending" | "approved" | "rejected";
}): boolean {
  if (params.isSigned && params.nextStatus !== "approved") {
    return false;
  }
  return true;
}

export type ReceiptValidationResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | "too_many_receipts"
        | "receipt_too_large"
        | "total_receipts_too_large"
        | "invalid_receipt_extension"
        | "invalid_receipt_size";
    };

/**
 * Enforces Django `expenses` receipt safety limits (`ReceiptSafetyLimitTests`):
 * - Max 10 receipts per claim
 * - Max 10 MB per receipt, > 0 bytes
 * - Max 30 MB combined across all receipts
 * - Allowed extensions: jpg, jpeg, png, gif, webp, pdf
 */
export function validateExpenseReceipts(
  receipts: Array<{ storageKey: string; sizeBytes: number }>,
): ReceiptValidationResult {
  if (receipts.length > MAX_RECEIPTS_PER_CLAIM) {
    return { ok: false, code: "too_many_receipts" };
  }
  let totalBytes = 0;
  for (const r of receipts) {
    if (r.sizeBytes <= 0) {
      return { ok: false, code: "invalid_receipt_size" };
    }
    if (r.sizeBytes > MAX_RECEIPT_BYTES) {
      return { ok: false, code: "receipt_too_large" };
    }
    const dot = r.storageKey.lastIndexOf(".");
    const ext = dot >= 0 ? r.storageKey.slice(dot + 1).toLowerCase() : "";
    if (!ALLOWED_RECEIPT_EXTENSIONS.has(ext)) {
      return { ok: false, code: "invalid_receipt_extension" };
    }
    totalBytes += r.sizeBytes;
  }
  if (totalBytes > MAX_TOTAL_RECEIPT_BYTES) {
    return { ok: false, code: "total_receipts_too_large" };
  }
  return { ok: true };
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

export function expenseStatusLabel(status: string): string {
  if (status === "pending") return "Pending";
  if (status === "approved") return "Approved";
  if (status === "rejected") return "Rejected";
  return status;
}

export function expenseStatusTone(status: string): "warning" | "success" | "neutral" {
  if (status === "pending") return "warning";
  if (status === "approved") return "success";
  return "neutral";
}
