import { useRouter } from "@tanstack/react-router";
import { ExternalLink, Receipt, Upload } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { AdminDeleteAction, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  ALLOWED_RECEIPT_EXTENSIONS,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS_PER_CLAIM,
  MAX_TOTAL_RECEIPT_BYTES,
} from "../display";
import { adminAddExpenseReceiptsFn, adminDeleteExpenseReceiptFn } from "../receipt-server-fns";
import { uploadExpenseReceipt } from "../uploads";
import type { ClaimDetailData } from "./expenses-admin-types";

function receiptSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${Math.ceil(sizeBytes / 1024)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function ExpenseClaimReceiptsSection({
  claimId,
  receipts,
  canEditReceipts,
  busy,
  onBusyChange,
  onNotice,
  onError,
}: {
  claimId: string;
  receipts: ClaimDetailData["receipts"];
  canEditReceipts: boolean;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: { tone: "success" | "error"; message: string } | null) => void;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = React.useState(false);

  const remainingSlots = Math.max(0, MAX_RECEIPTS_PER_CLAIM - receipts.length);
  const existingTotalBytes = receipts.reduce((sum, r) => sum + r.sizeBytes, 0);

  async function handleFilesSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;
    onNotice(null);
    onError(null);

    if (files.length > remainingSlots) {
      onError(
        translateAdminPhrase("A claim can have at most {max} receipts.").replace(
          "{max}",
          String(MAX_RECEIPTS_PER_CLAIM),
        ),
      );
      event.target.value = "";
      return;
    }

    let combinedBytes = existingTotalBytes;
    for (const file of files) {
      const ext = fileExtension(file.name);
      if (!ALLOWED_RECEIPT_EXTENSIONS.has(ext)) {
        onError(
          translateAdminPhrase("Unsupported file format. Upload JPG, PNG, GIF, WebP, or PDF."),
        );
        event.target.value = "";
        return;
      }
      if (file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
        onError(translateAdminPhrase("Each receipt must be 10 MB or smaller."));
        event.target.value = "";
        return;
      }
      combinedBytes += file.size;
    }
    if (combinedBytes > MAX_TOTAL_RECEIPT_BYTES) {
      onError(translateAdminPhrase("Total receipt size cannot exceed 30 MB per claim."));
      event.target.value = "";
      return;
    }

    setUploading(true);
    onBusyChange(true);
    try {
      const uploaded: Array<{ storageKey: string; sizeBytes: number }> = [];
      for (const file of files) {
        uploaded.push(await uploadExpenseReceipt(file));
      }
      const result = await adminAddExpenseReceiptsFn({
        data: { claimId, receipts: uploaded },
      });
      if (!result.ok) {
        onError(
          result.code === "signed_claim_locked" || result.code === "paid_claim_locked"
            ? translateAdminPhrase(
                "This claim is locked and must be unlocked before modifying receipts.",
              )
            : result.code === "too_many_receipts"
              ? translateAdminPhrase("A claim can have at most {max} receipts.").replace(
                  "{max}",
                  String(MAX_RECEIPTS_PER_CLAIM),
                )
              : result.code === "total_receipts_too_large"
                ? translateAdminPhrase("Total receipt size cannot exceed 30 MB per claim.")
                : translateAdminPhrase("Could not attach the uploaded receipts."),
        );
        return;
      }
      await router.invalidate();
      onNotice({
        tone: "success",
        message: translateAdminPhrase(
          uploaded.length === 1 ? "Receipt attached." : "Receipts attached.",
        ),
      });
    } catch (err) {
      onError(
        err instanceof Error ? err.message : translateAdminPhrase("Could not upload the receipt."),
      );
    } finally {
      setUploading(false);
      onBusyChange(false);
      event.target.value = "";
    }
  }

  async function removeReceipt(receiptId: string) {
    onNotice(null);
    onError(null);
    onBusyChange(true);
    try {
      const result = await adminDeleteExpenseReceiptFn({
        data: { claimId, receiptId },
      });
      if (!result.ok) {
        onError(
          result.code === "signed_claim_locked" || result.code === "paid_claim_locked"
            ? translateAdminPhrase(
                "This claim is locked and must be unlocked before modifying receipts.",
              )
            : translateAdminPhrase("Could not remove receipt."),
        );
        return;
      }
      await router.invalidate();
      onNotice({ tone: "success", message: translateAdminPhrase("Receipt removed.") });
    } catch (err) {
      onError(
        err instanceof Error ? err.message : translateAdminPhrase("Could not remove receipt."),
      );
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <AdminSection
      icon={<Receipt className="h-4 w-4" />}
      title="Receipts"
      description={
        canEditReceipts
          ? "Receipts open through short-lived download links. You can attach or remove receipts while this claim is unsigned."
          : "Receipts submitted with this claim open through short-lived download links."
      }
      actions={
        canEditReceipts && remainingSlots > 0 ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.gif,.webp,.pdf"
              className="sr-only"
              onChange={(event) => void handleFilesSelected(event)}
              disabled={busy || uploading}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />{" "}
              {uploading
                ? translateAdminPhrase("Uploading...")
                : translateAdminPhrase("Add receipts")}
            </Button>
          </>
        ) : null
      }
    >
      {receipts.length === 0 ? (
        <p className="text-sm text-stone-500">{translateAdminPhrase("No receipts attached.")}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {receipts.map((receipt) => (
            <li
              key={receipt.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
            >
              <span className="text-stone-700">
                {formatAdminDateTime(receipt.createdAt)} · {receiptSize(receipt.sizeBytes)}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {receipt.url ? (
                  <a
                    href={receipt.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-stone-700 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> {translateAdminPhrase("Open receipt")}
                  </a>
                ) : (
                  <span className="text-xs text-stone-400">
                    {translateAdminPhrase("Receipt unavailable")}
                  </span>
                )}
                {canEditReceipts ? (
                  <AdminDeleteAction
                    layout="inline"
                    label="Remove"
                    confirmLabel="Confirm"
                    prompt="Remove?"
                    disabled={busy || uploading}
                    onConfirm={() => removeReceipt(receipt.id)}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </AdminSection>
  );
}
