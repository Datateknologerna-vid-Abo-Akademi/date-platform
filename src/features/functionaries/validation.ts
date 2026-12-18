import { z } from "zod";
import { helsinkiParts } from "@/platform/i18n/helsinki-time";

export const FunctionarySectionSchema = z.enum(["board", "tutor", "other"]);
export type FunctionarySection = z.infer<typeof FunctionarySectionSchema>;

export interface FunctionaryRoleLike {
  id: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  isBoard: boolean;
  isTutor: boolean;
  sortOrder: number;
}

export interface FunctionaryEntryLike {
  id: string;
  roleId: string;
  displayName: string;
  year: number;
  role: FunctionaryRoleLike;
}

/**
 * Parity rule (`docs/dev/functionaries.md`):
 * Sections are mutually exclusive: `board` wins over `tutor`, and `other` excludes both.
 */
export function classifyFunctionarySection(
  role: Pick<FunctionaryRoleLike, "isBoard" | "isTutor">,
): FunctionarySection {
  if (role.isBoard) return "board";
  if (role.isTutor) return "tutor";
  return "other";
}

export function groupFunctionariesBySection<T extends FunctionaryEntryLike>(
  entries: T[],
): Record<FunctionarySection, T[]> {
  const grouped: Record<FunctionarySection, T[]> = {
    board: [],
    tutor: [],
    other: [],
  };

  for (const entry of entries) {
    grouped[classifyFunctionarySection(entry.role)].push(entry);
  }
  return grouped;
}

/**
 * Parity rule (`docs/dev/functionaries.md`):
 * Anonymous visitors can only apply `year` and `roleId` query filters when
 * `association.features.functionariesAnonymousFilters` is enabled (`pulterit`).
 * Otherwise anonymous visitors see only the current calendar year without custom filtering.
 */
export function resolveEffectiveFunctionaryFilters(params: {
  requestedYear?: number;
  requestedRoleId?: string;
  defaultYear: number;
  isAuthenticated: boolean;
  allowAnonymousFilters: boolean;
}): { year: number; roleId?: string; filtersRestricted: boolean } {
  const canFilter = params.isAuthenticated || params.allowAnonymousFilters;
  if (!canFilter) {
    return {
      year: params.defaultYear,
      roleId: undefined,
      filtersRestricted: Boolean(params.requestedYear || params.requestedRoleId),
    };
  }
  return {
    year: params.requestedYear ?? params.defaultYear,
    roleId: params.requestedRoleId,
    filtersRestricted: false,
  };
}

export const MemberAssignmentSchema = z.object({
  roleId: z.string().trim().min(1),
  year: z.number().int().min(1999).max(3000),
});

export function functionarySectionLabel(entry: { isBoard: boolean; isTutor: boolean }): string {
  if (entry.isBoard && entry.isTutor) return "Board and tutor";
  if (entry.isBoard) return "Board";
  if (entry.isTutor) return "Tutor";
  return "Functionary";
}

export function functionaryYear(now = new Date()) {
  return helsinkiParts(now).year;
}
