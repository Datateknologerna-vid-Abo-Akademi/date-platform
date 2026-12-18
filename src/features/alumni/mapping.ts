import { generateFinnishReferenceNumber } from "@/features/billing/reference";
import { helsinkiParts } from "@/platform/i18n/helsinki-time";
import type { SheetCell } from "./sheets";

export const MEMBER_COLUMNS = {
  memberId: 1,
  firstName: 2,
  lastName: 3,
  address: 4,
  zip: 5,
  city: 6,
  country: 7,
  employer: 8,
  workTitle: 9,
  phoneNumber: 10,
  email: 11,
  tfifMembership: 12,
  alumniNewsletterConsent: 13,
  yearOfAdmission: 14,
  createdDate: 15,
  updatedDate: 16,
  paidStatus: 17,
  reference: 18,
} as const;

export function formatFinnishDate(date: Date): string {
  const parts = helsinkiParts(date);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(parts.day)}.${pad(parts.month)}.${parts.year}`;
}

export function generateAlumniReferenceNumber(): string {
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  const invoiceNumber = 24000000 + ((random[0] ?? 0) % 100000);
  return generateFinnishReferenceNumber(String(invoiceNumber));
}

export function collectAlumniSheetReferences(rows: string[][]): Set<string> {
  const references = new Set<string>();
  for (let i = 1; i < rows.length; i++) {
    const value = (rows[i]?.[MEMBER_COLUMNS.reference - 1] ?? "").trim();
    if (value) references.add(value);
  }
  return references;
}

/**
 * Computes the next numeric member ID by scanning all data rows in the sheet
 * and returning `Math.max(0, ...numericIds) + 1`, so trailing blank or
 * out-of-order rows never cause member ID collisions.
 */
export function computeNextAlumniMemberId(rows: string[][]): number {
  let maxId = 0;
  for (let i = 1; i < rows.length; i++) {
    const raw = (rows[i]?.[MEMBER_COLUMNS.memberId - 1] ?? "").trim();
    if (!/^\d+$/.test(raw)) continue;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isSafeInteger(parsed) && parsed > maxId) {
      maxId = parsed;
    }
  }
  return maxId + 1;
}

export function generateUnusedAlumniReference(
  usedReferences: ReadonlySet<string>,
  generate: () => string = generateAlumniReferenceNumber,
  maxAttempts = 50,
): string | null {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = generate();
    if (!usedReferences.has(candidate)) return candidate;
  }
  return null;
}

export function parseAlumniPayload(payloadJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(payloadJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to an empty payload.
  }
  return {};
}

function pickValue(payload: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in payload && payload[key] !== undefined) {
      return payload[key];
    }
  }
  return undefined;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function cellPresent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  return typeof value === "number" || typeof value === "boolean";
}

function booleanCell(value: unknown): SheetCell {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "yes" || normalized === "1") return true;
    if (normalized === "false" || normalized === "no" || normalized === "0") return false;
  }
  return value === null || value === undefined ? "" : String(value);
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const trimmed = fullName.trim();
  const index = trimmed.indexOf(" ");
  if (index === -1) return { firstName: trimmed, lastName: "" };
  return {
    firstName: trimmed.slice(0, index).trim(),
    lastName: trimmed.slice(index + 1).trim(),
  };
}

export function buildAlumniCreateRow(params: {
  memberId: number;
  email: string;
  fullName: string;
  graduationYear: number | null;
  payload: Record<string, unknown>;
  reference: string;
  createdAt: Date;
}): SheetCell[] {
  const { payload } = params;
  const fallbackName = splitName(params.fullName);
  const firstName =
    cellText(pickValue(payload, "firstName", "firstname", "first_name")) || fallbackName.firstName;
  const lastName =
    cellText(pickValue(payload, "lastName", "lastname", "last_name")) || fallbackName.lastName;
  const yearOfAdmission =
    pickValue(payload, "yearOfAdmission", "year_of_admission", "graduationYear") ??
    params.graduationYear ??
    "";
  const createdDate = formatFinnishDate(params.createdAt);
  return [
    params.memberId,
    firstName,
    lastName,
    cellText(pickValue(payload, "address")),
    cellText(pickValue(payload, "zip", "postalCode", "postal_code")),
    cellText(pickValue(payload, "city")),
    cellText(pickValue(payload, "country")),
    cellText(pickValue(payload, "employer")),
    cellText(pickValue(payload, "workTitle", "work_title")),
    cellText(pickValue(payload, "phoneNumber", "phone_number")),
    params.email,
    cellText(pickValue(payload, "tfifMembership", "tfif_membership")),
    booleanCell(pickValue(payload, "alumniNewsletterConsent", "alumni_newsletter_consent")),
    typeof yearOfAdmission === "number" || typeof yearOfAdmission === "string"
      ? yearOfAdmission
      : "",
    createdDate,
    createdDate,
    0,
    params.reference,
  ];
}

export function buildAlumniUpdateCells(params: {
  rowNumber: number;
  graduationYear: number | null;
  payload: Record<string, unknown>;
  createdAt: Date;
}): Array<{ row: number; column: number; value: SheetCell }> {
  const { payload } = params;
  const updates: Array<{ row: number; column: number; value: SheetCell }> = [];
  const add = (column: number, value: unknown) => {
    if (!cellPresent(value)) return;
    updates.push({ row: params.rowNumber, column, value: cellText(value) });
  };

  add(MEMBER_COLUMNS.firstName, pickValue(payload, "firstName", "firstname", "first_name"));
  add(MEMBER_COLUMNS.lastName, pickValue(payload, "lastName", "lastname", "last_name"));
  add(MEMBER_COLUMNS.address, pickValue(payload, "address"));
  add(MEMBER_COLUMNS.zip, pickValue(payload, "zip", "postalCode", "postal_code"));
  add(MEMBER_COLUMNS.city, pickValue(payload, "city"));
  add(MEMBER_COLUMNS.country, pickValue(payload, "country"));
  add(MEMBER_COLUMNS.employer, pickValue(payload, "employer"));
  add(MEMBER_COLUMNS.workTitle, pickValue(payload, "workTitle", "work_title"));
  add(MEMBER_COLUMNS.phoneNumber, pickValue(payload, "phoneNumber", "phone_number"));
  add(MEMBER_COLUMNS.tfifMembership, pickValue(payload, "tfifMembership", "tfif_membership"));
  const newsletterValue = pickValue(
    payload,
    "alumniNewsletterConsent",
    "alumni_newsletter_consent",
  );
  if (newsletterValue !== undefined && newsletterValue !== null) {
    updates.push({
      row: params.rowNumber,
      column: MEMBER_COLUMNS.alumniNewsletterConsent,
      value: booleanCell(newsletterValue),
    });
  }
  const yearValue =
    pickValue(payload, "yearOfAdmission", "year_of_admission") ?? params.graduationYear;
  add(MEMBER_COLUMNS.yearOfAdmission, yearValue);
  updates.push({
    row: params.rowNumber,
    column: MEMBER_COLUMNS.updatedDate,
    value: formatFinnishDate(params.createdAt),
  });
  return updates;
}
