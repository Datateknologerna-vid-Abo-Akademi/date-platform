import { z } from "zod";
import { helsinkiDateKey } from "@/platform/i18n/helsinki-time";
import {
  ALLOWED_RECEIPT_EXTENSIONS,
  ALLOWED_SIGNATURE_EXTENSIONS,
  buildReceiptStorageKey,
  buildSignatureStorageKey,
  formatExpenseStatus,
  formatPaymentMethod,
  isValidIban,
  MAX_EXPENSE_AMOUNT_CENTS,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS_PER_CLAIM,
  MAX_TOTAL_RECEIPT_BYTES,
  parsePositiveEurToCents,
} from "./display";

export {
  ALLOWED_RECEIPT_EXTENSIONS,
  ALLOWED_SIGNATURE_EXTENSIONS,
  buildReceiptStorageKey,
  buildSignatureStorageKey,
  formatExpenseStatus,
  formatPaymentMethod,
  isValidIban,
  MAX_EXPENSE_AMOUNT_CENTS,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS_PER_CLAIM,
  MAX_TOTAL_RECEIPT_BYTES,
  parsePositiveEurToCents,
};

export const MAX_BOARD_EMAIL_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
export const MIN_SIGNATURE_SCALE = 50;
export const MAX_SIGNATURE_SCALE = 150;
export const DEFAULT_SIGNATURE_SCALE = 100;
export const MAX_DECISION_NOTE_LENGTH = 2000;

export function formatIban(raw: string): string {
  return raw
    .replace(/\s+/g, "")
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, "$1 ");
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function todayHelsinkiIsoDate(now = new Date()): string {
  return helsinkiDateKey(now);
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
