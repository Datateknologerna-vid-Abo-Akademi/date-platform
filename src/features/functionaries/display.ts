import { helsinkiParts } from "@/platform/i18n/helsinki-time";

export function functionarySectionLabel(entry: { isBoard: boolean; isTutor: boolean }): string {
  if (entry.isBoard && entry.isTutor) return "Board and tutor";
  if (entry.isBoard) return "Board";
  if (entry.isTutor) return "Tutor";
  return "Functionary";
}

export function functionaryYear(now = new Date()) {
  return helsinkiParts(now).year;
}
