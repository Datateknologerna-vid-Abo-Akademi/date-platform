import { asc, eq, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import type { createDb } from "@/platform/database";
import { ctfFlags } from "../schema";

// Sort CTF flags in creation order (legacy PK for migrated rows, SQLite rowid
// for newly created rows, with id as deterministic tie-breaker) so numbered
// flags ("Flag 2", "Flag 10") never sort lexicographically.
export const CTF_FLAG_CREATION_ORDER = [
  sql`${ctfFlags.legacyId} IS NULL ASC`,
  asc(ctfFlags.legacyId),
  sql`ctf_flags.rowid ASC`,
  asc(ctfFlags.id),
] as const;

export class CtfDuplicateSlugError extends Error {
  readonly code = "duplicate_slug" as const;

  constructor(slug: string) {
    super(`CTF slug already exists: ${slug}`);
    this.name = "CtfDuplicateSlugError";
  }
}

export function isForeignKeyConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (
      message.includes("foreign key constraint") ||
      message.includes("constraint failed: foreign key")
    ) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export function selectCtfFlagsAdmin(db: ReturnType<typeof createDb>, ctfId: string) {
  return db
    .select({
      id: ctfFlags.id,
      legacyId: ctfFlags.legacyId,
      ctfId: ctfFlags.ctfId,
      slug: ctfFlags.slug,
      title: ctfFlags.title,
      flagValue: ctfFlags.flagValue,
      clues: ctfFlags.clues,
      solution: ctfFlags.solution,
      solverId: ctfFlags.solverId,
      solvedAt: ctfFlags.solvedAt,
      solverName: user.name,
      solverUsername: user.username,
    })
    .from(ctfFlags)
    .leftJoin(user, eq(ctfFlags.solverId, user.id))
    .where(eq(ctfFlags.ctfId, ctfId))
    .orderBy(...CTF_FLAG_CREATION_ORDER);
}
