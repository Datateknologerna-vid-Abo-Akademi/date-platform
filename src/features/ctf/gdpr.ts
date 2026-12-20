import { inArray } from "drizzle-orm";
import {
  chunkGdprValues,
  type GdprErasureContext,
  type GdprExportContext,
} from "@/platform/gdpr/types";
import { ctfGuesses } from "./schema";

export interface GdprCtfGuessRow {
  id: string;
  ctfId: string;
  flagId: string;
  guess: string;
  correct: boolean;
  createdAt: Date;
}

export async function exportCtfGdprData(ctx: GdprExportContext): Promise<GdprCtfGuessRow[]> {
  const userIdChunks = chunkGdprValues(ctx.subject.userIds, 50);
  if (userIdChunks.length === 0) return [];

  const results = await Promise.all(
    userIdChunks.map((chunk) =>
      ctx.db
        .select({
          id: ctfGuesses.id,
          ctfId: ctfGuesses.ctfId,
          flagId: ctfGuesses.flagId,
          guess: ctfGuesses.guess,
          correct: ctfGuesses.correct,
          createdAt: ctfGuesses.createdAt,
        })
        .from(ctfGuesses)
        .where(inArray(ctfGuesses.userId, chunk)),
    ),
  );
  return results.flat();
}

export async function eraseCtfGdprData(ctx: GdprErasureContext): Promise<void> {
  if (ctx.dryRun) return;
  const userIdChunks = chunkGdprValues(ctx.userIds, 50);
  for (const chunk of userIdChunks) {
    await ctx.db.delete(ctfGuesses).where(inArray(ctfGuesses.userId, chunk));
  }
}
