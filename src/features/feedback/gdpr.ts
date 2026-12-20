import { sql } from "drizzle-orm";
import type { GdprErasureContext } from "@/platform/gdpr/types";
import { feedbackSubmissions } from "./schema";

export async function anonymizeFeedbackGdprData(ctx: GdprErasureContext): Promise<void> {
  if (ctx.dryRun) return;
  await ctx.db
    .update(feedbackSubmissions)
    .set({ email: null })
    .where(sql`LOWER(${feedbackSubmissions.email}) = ${ctx.normalizedEmail}`);
}
