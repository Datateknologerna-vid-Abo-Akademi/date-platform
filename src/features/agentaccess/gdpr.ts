import { and, inArray, isNull, or } from "drizzle-orm";
import { chunkGdprValues, type GdprErasureContext } from "@/platform/gdpr/types";
import { agentAccessTokens, agentHandleMappings } from "./schema";

export async function eraseAgentAccessGdprData(ctx: GdprErasureContext): Promise<void> {
  if (ctx.dryRun) return;
  // Chunk by 25 because the agent_handle_mappings DELETE binds userIds twice (<= 50 params).
  const userIdChunks = chunkGdprValues(ctx.userIds, 25);
  for (const chunk of userIdChunks) {
    await ctx.db.batch([
      ctx.db
        .update(agentAccessTokens)
        .set({ revokedAt: ctx.now })
        .where(and(inArray(agentAccessTokens.userId, chunk), isNull(agentAccessTokens.revokedAt))),
      ctx.db
        .delete(agentHandleMappings)
        .where(
          or(
            inArray(agentHandleMappings.userId, chunk),
            inArray(agentHandleMappings.targetId, chunk),
          ),
        ),
    ]);
  }
}
