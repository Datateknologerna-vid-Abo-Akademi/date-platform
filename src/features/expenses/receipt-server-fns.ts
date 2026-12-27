import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { hasB2Credentials, isSafeStorageKey } from "@/platform/storage";
import { consumeVerifiedUpload } from "@/platform/storage/uploads";
import { adminAddExpenseReceipts, adminDeleteExpenseReceipt } from "./service";
import { MAX_RECEIPTS_PER_CLAIM } from "./validation";

const nativeFetchReference = globalThis.fetch;

const AdminReceiptInputSchema = z.object({
  storageKey: z
    .string()
    .trim()
    .refine((value) => isSafeStorageKey(value, "expenses/receipts/"), {
      message: "Invalid receipt storage key.",
    }),
  sizeBytes: z.number().int().positive(),
});

export const adminAddExpenseReceiptsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        claimId: z.string().min(1),
        receipts: z.array(AdminReceiptInputSchema).min(1).max(MAX_RECEIPTS_PER_CLAIM),
      })
      .parse(input),
  )
  .handler(
    adminHandler("expenses.claim.change", async ({ env, actor, data }) => {
      const requireFinalized =
        hasB2Credentials(env) &&
        !(import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference);
      if (requireFinalized) {
        for (const receipt of data.receipts) {
          const verified = await consumeVerifiedUpload(env, {
            scope: "expenses",
            storageKey: receipt.storageKey,
            expectedUserId: actor.id,
          });
          if (!verified.ok) {
            return { ok: false as const, code: "receipt_not_finalized" as const };
          }
        }
      }
      return adminAddExpenseReceipts(env, data.claimId, actor.id, data.receipts);
    }),
  );

export const adminDeleteExpenseReceiptFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        claimId: z.string().min(1),
        receiptId: z.string().min(1),
      })
      .parse(input),
  )
  .handler(
    adminHandler("expenses.claim.change", ({ env, actor, data }) =>
      adminDeleteExpenseReceipt(env, data.claimId, data.receiptId, actor.id),
    ),
  );
