import { and, eq, ne, or } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { ctfEvents, ctfFlags } from "../schema";
import { isCtfEnded, isCtfOpen, isCtfPublished } from "../validation";
import { isForeignKeyConstraintError, selectCtfFlagsAdmin } from "./shared";

export async function getPublishedCtfFlag(
  env: PlatformEnv,
  ctfSlug: string,
  flagSlug: string,
  now = new Date(),
) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf) return null;
  const db = createDb(env.DB);
  const ctf = await db.query.ctfEvents.findFirst({ where: eq(ctfEvents.slug, ctfSlug) });
  if (!ctf || !isCtfPublished(ctf, now)) return null;

  const isOpen = isCtfOpen(ctf, now);
  const isEnded = isCtfEnded(ctf, now);
  if (!isOpen) {
    return { ctf, flag: null, isOpen: false, isEnded: false };
  }

  const flag = await db.query.ctfFlags.findFirst({
    where: and(eq(ctfFlags.ctfId, ctf.id), eq(ctfFlags.slug, flagSlug)),
  });
  if (!flag) return null;

  let solverName: string | null = null;
  if (flag.solverId) {
    const solverRows = await db
      .select({ name: user.name, username: user.username })
      .from(user)
      .where(eq(user.id, flag.solverId))
      .limit(1);
    solverName = solverRows[0]?.username || solverRows[0]?.name || null;
  }

  return {
    ctf,
    isOpen,
    isEnded,
    flag: {
      id: flag.id,
      slug: flag.slug,
      title: flag.title,
      clues: flag.clues,
      solverId: flag.solverId,
      solverName,
      solvedAt: flag.solvedAt,
    },
  };
}

export async function listCtfFlagsAdmin(env: PlatformEnv, ctfId: string) {
  const db = createDb(env.DB);
  return selectCtfFlagsAdmin(db, ctfId);
}

export type CtfFlagWriteResult =
  | { ok: true }
  | {
      ok: false;
      code: "duplicate_flag_slug" | "flag_not_found" | "solver_not_found" | "ctf_not_found";
    };

/**
 * Flag slugs are unique per CTF because `/ctf/<ctf>/<flag>` is the public route.
 * There is no database uniqueness constraint on `(ctf_id, slug)`, so this check runs
 * in the service before the insert/update.
 */
async function flagSlugTaken(
  db: ReturnType<typeof createDb>,
  ctfId: string,
  slug: string,
  exceptFlagId?: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: ctfFlags.id })
    .from(ctfFlags)
    .where(
      and(
        eq(ctfFlags.ctfId, ctfId),
        eq(ctfFlags.slug, slug),
        ...(exceptFlagId ? [ne(ctfFlags.id, exceptFlagId)] : []),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function addCtfFlag(
  env: PlatformEnv,
  input: {
    ctfId: string;
    slug: string;
    title: string;
    flagValue: string;
    clues: string;
    solution: string;
  },
): Promise<CtfFlagWriteResult> {
  const db = createDb(env.DB);
  if (await flagSlugTaken(db, input.ctfId, input.slug)) {
    return { ok: false, code: "duplicate_flag_slug" };
  }
  try {
    await db.insert(ctfFlags).values({
      id: crypto.randomUUID(),
      ctfId: input.ctfId,
      slug: input.slug,
      title: input.title,
      flagValue: input.flagValue,
      clues: input.clues,
      solution: input.solution,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_flag_slug" };
    }
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "ctf_not_found" };
    }
    throw error;
  }
  return { ok: true };
}

export async function updateCtfFlag(
  env: PlatformEnv,
  flagId: string,
  input: {
    slug: string;
    title: string;
    flagValue: string;
    clues: string;
    solution: string;
    solverIdentifier?: string | null;
    solvedAt?: Date | null;
    allowEmailLookup?: boolean;
  },
): Promise<CtfFlagWriteResult> {
  const db = createDb(env.DB);
  const existing = await db
    .select({ ctfId: ctfFlags.ctfId })
    .from(ctfFlags)
    .where(eq(ctfFlags.id, flagId))
    .limit(1);
  if (!existing[0]) {
    return { ok: false, code: "flag_not_found" };
  }
  if (await flagSlugTaken(db, existing[0].ctfId, input.slug, flagId)) {
    return { ok: false, code: "duplicate_flag_slug" };
  }

  const allowEmailLookup = input.allowEmailLookup ?? true;
  let resolvedSolverId: string | null | undefined;
  if (input.solverIdentifier !== undefined) {
    const trimmed = input.solverIdentifier?.trim() ?? "";
    if (!trimmed) {
      resolvedSolverId = null;
    } else {
      const lookupPredicate = allowEmailLookup
        ? or(eq(user.id, trimmed), eq(user.username, trimmed), eq(user.email, trimmed))
        : or(eq(user.id, trimmed), eq(user.username, trimmed));
      const found = await db.select({ id: user.id }).from(user).where(lookupPredicate).limit(1);
      if (!found[0]) {
        return { ok: false, code: "solver_not_found" };
      }
      resolvedSolverId = found[0].id;
    }
  }

  try {
    const updated = await db
      .update(ctfFlags)
      .set({
        slug: input.slug,
        title: input.title,
        flagValue: input.flagValue,
        clues: input.clues,
        solution: input.solution,
        ...(resolvedSolverId !== undefined ? { solverId: resolvedSolverId } : {}),
        ...(input.solvedAt !== undefined ? { solvedAt: input.solvedAt } : {}),
      })
      .where(eq(ctfFlags.id, flagId))
      .returning({ id: ctfFlags.id });
    return updated.length > 0 ? { ok: true } : { ok: false, code: "flag_not_found" };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_flag_slug" };
    }
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "solver_not_found" };
    }
    throw error;
  }
}

export async function deleteCtfFlag(env: PlatformEnv, flagId: string) {
  const db = createDb(env.DB);
  const deleted = await db.delete(ctfFlags).where(eq(ctfFlags.id, flagId)).returning({
    id: ctfFlags.id,
  });
  return deleted.length > 0;
}
