import { uploadFileToStorage } from "@/lib/uploads";
import { buildReceiptStorageKey, buildSignatureStorageKey } from "./validation";

export async function uploadExpenseReceipt(
  file: File,
): Promise<{ storageKey: string; sizeBytes: number }> {
  const relativeKey = buildReceiptStorageKey(file.name);
  const finalized = await uploadFileToStorage({
    scope: "expenses",
    relativeKey,
    contentType: file.type || "application/octet-stream",
    file,
    errors: {
      presign: "Could not prepare the receipt upload.",
      put: "Could not upload the receipt.",
      finalize: "Could not confirm the receipt upload.",
    },
  });
  return { storageKey: finalized.storageKey, sizeBytes: file.size };
}

async function normalizeSignatureImageForPdf(file: File): Promise<File> {
  if (file.type === "image/png" || file.type === "image/jpeg") {
    return file;
  }
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return file;
    const baseName = file.name.replace(/\.[^.]+$/, "");
    return new File([blob], `${baseName}.png`, { type: "image/png" });
  } catch {
    return file;
  }
}

export async function uploadExpenseSignature(
  file: File,
): Promise<{ storageKey: string; sizeBytes: number }> {
  const normalized = await normalizeSignatureImageForPdf(file);
  const relativeKey = buildSignatureStorageKey(normalized.name);
  const finalized = await uploadFileToStorage({
    scope: "expense_signatures",
    relativeKey,
    contentType: normalized.type || "image/png",
    file: normalized,
    errors: {
      presign: "Could not prepare the signature upload.",
      put: "Could not upload the signature image.",
      finalize: "Could not confirm the signature upload.",
    },
  });
  return { storageKey: finalized.storageKey, sizeBytes: normalized.size };
}
