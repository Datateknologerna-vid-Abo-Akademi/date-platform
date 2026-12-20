import { count, inArray } from "drizzle-orm";
import { chunkGdprValues, type GdprExportContext } from "@/platform/gdpr/types";
import { pollVotes } from "./schema";

export async function exportPollsGdprData(
  ctx: GdprExportContext,
): Promise<{ pollVotesCount: number }> {
  const userIdChunks = chunkGdprValues(ctx.subject.userIds, 50);
  if (userIdChunks.length === 0) return { pollVotesCount: 0 };

  const results = await Promise.all(
    userIdChunks.map((chunk) =>
      ctx.db.select({ total: count() }).from(pollVotes).where(inArray(pollVotes.userId, chunk)),
    ),
  );
  const pollVotesCount = results.reduce((sum, rows) => sum + Number(rows[0]?.total ?? 0), 0);
  return { pollVotesCount };
}
