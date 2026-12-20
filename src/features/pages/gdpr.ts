import { inArray } from "drizzle-orm";
import { chunkGdprValues, type GdprExportContext } from "@/platform/gdpr/types";
import { newsPosts } from "./schema";

export interface GdprAuthoredNewsRow {
  id: string;
  slug: string;
  titleSv: string;
  publishedAt: Date | null;
  createdAt: Date;
}

export async function exportPagesGdprData(ctx: GdprExportContext): Promise<GdprAuthoredNewsRow[]> {
  const userIdChunks = chunkGdprValues(ctx.subject.userIds, 50);
  if (userIdChunks.length === 0) return [];

  const results = await Promise.all(
    userIdChunks.map((chunk) =>
      ctx.db
        .select({
          id: newsPosts.id,
          slug: newsPosts.slug,
          titleSv: newsPosts.titleSv,
          publishedAt: newsPosts.publishedAt,
          createdAt: newsPosts.createdAt,
        })
        .from(newsPosts)
        .where(inArray(newsPosts.authorId, chunk)),
    ),
  );
  return results.flat();
}
