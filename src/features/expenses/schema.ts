import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const expenseSignatures = sqliteTable(
  "expense_signatures",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    name: text("name").notNull(),
    /** Private B2 key `expenses/signatures/<year>/<uuid>.<ext>`. */
    storageKey: text("storage_key").notNull().unique(),
    /** Rendered size percentage (50..150, 100 fills the signature line box). */
    scale: integer("scale").notNull().default(100),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(false),
    createdById: text("created_by_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_expense_signatures_created_by").on(table.createdById),
    index("idx_expense_signatures_active").on(table.isActive),
  ],
);

export const expenseClaims = sqliteTable(
  "expense_claims",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    submittedById: text("submitted_by_id").references(() => user.id, { onDelete: "set null" }),
    recipientName: text("recipient_name").notNull(),
    description: text("description").notNull(),
    /** Stored in euro cents (> 0). */
    amountCents: integer("amount_cents").notNull(),
    /** bank | cash */
    paymentMethod: text("payment_method").notNull(),
    bankAccount: text("bank_account").notNull().default(""),
    /** pending | approved | rejected */
    status: text("status").notNull().default("pending"),
    reviewedById: text("reviewed_by_id").references(() => user.id, { onDelete: "set null" }),
    /** Decision date recorded by the board (Beslutsdatum). */
    reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
    /** Decision motivation shown to the member (required when rejecting). */
    decisionNote: text("decision_note").notNull().default(""),
    signatureId: text("signature_id").references(() => expenseSignatures.id, {
      onDelete: "restrict",
    }),
    signedById: text("signed_by_id").references(() => user.id, { onDelete: "set null" }),
    treasurerSignatureDate: integer("treasurer_signature_date", { mode: "timestamp_ms" }),
    /** Day the reimbursement was paid out; non-null moves the claim to the paid archive. */
    paidAt: integer("paid_at", { mode: "timestamp_ms" }),
    pdfStorageKey: text("pdf_storage_key"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_expense_claims_submitter_created").on(table.submittedById, table.createdAt),
    index("idx_expense_claims_reviewed_by").on(table.reviewedById),
    index("idx_expense_claims_signature").on(table.signatureId),
    index("idx_expense_claims_signed_by").on(table.signedById),
    index("idx_expense_claims_paid_at").on(table.paidAt),
    index("idx_expense_claims_status").on(table.status),
    index("idx_expense_claims_created").on(table.createdAt),
  ],
);

export const expenseReceipts = sqliteTable(
  "expense_receipts",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    claimId: text("claim_id")
      .notNull()
      .references(() => expenseClaims.id, { onDelete: "cascade" }),
    /** Private B2 key `expenses/receipts/<year>/<uuid>.<ext>` (never original filename). */
    storageKey: text("storage_key").notNull().unique(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_expense_receipts_claim").on(table.claimId)],
);
