import type { AssociationConfig } from "@associations/schema";
import type { ExpensePdfFormLogo } from "./pdf";

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Resolves the association's reimbursement form header mark from the external
 * association config (`expensesPdf.formLogoBase64`, injected at deploy/dev load
 * time from `expensesPdf.formLogoFile`) so PDF generation works identically
 * inside HTTP requests, Queue consumers, Workers tests, and Node unit tests
 * with zero network dependency.
 */
export function resolveExpenseFormLogo(association: AssociationConfig): ExpensePdfFormLogo | null {
  const pdf = association.expensesPdf;
  if (!pdf?.formLogoBase64) return null;
  return {
    bytes: decodeBase64ToBytes(pdf.formLogoBase64),
    mimeType: pdf.formLogoMimeType ?? "image/png",
    visibleBounds: pdf.formLogoVisibleBounds,
  };
}
