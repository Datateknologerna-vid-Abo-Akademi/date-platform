import { inArray } from "drizzle-orm";
import {
  chunkGdprValues,
  type GdprErasureContext,
  type GdprExportContext,
} from "@/platform/gdpr/types";
import { functionaryAssignments } from "./schema";

export interface GdprFunctionaryAssignmentRow {
  id: string;
  roleId: string;
  year: number;
}

export async function exportFunctionariesGdprData(
  ctx: GdprExportContext,
): Promise<GdprFunctionaryAssignmentRow[]> {
  const userIdChunks = chunkGdprValues(ctx.subject.userIds, 50);
  if (userIdChunks.length === 0) return [];

  const results = await Promise.all(
    userIdChunks.map((chunk) =>
      ctx.db
        .select({
          id: functionaryAssignments.id,
          roleId: functionaryAssignments.roleId,
          year: functionaryAssignments.year,
        })
        .from(functionaryAssignments)
        .where(inArray(functionaryAssignments.userId, chunk)),
    ),
  );
  return results.flat();
}

export async function anonymizeFunctionariesGdprData(ctx: GdprErasureContext): Promise<void> {
  if (ctx.dryRun) return;
  const userIdChunks = chunkGdprValues(ctx.userIds, 50);
  for (const chunk of userIdChunks) {
    await ctx.db
      .update(functionaryAssignments)
      .set({ displayName: "Deleted member" })
      .where(inArray(functionaryAssignments.userId, chunk));
  }
}
