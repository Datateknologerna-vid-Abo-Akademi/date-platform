import { inArray } from "drizzle-orm";
import { chunkGdprValues, type GdprExportContext } from "@/platform/gdpr/types";
import { attendanceChanges } from "./schema";

export interface GdprAttendanceChangeRow {
  id: string;
  eventId: string;
  changeType: number;
  timestamp: Date;
}

export async function exportAttendanceGdprData(
  ctx: GdprExportContext,
): Promise<GdprAttendanceChangeRow[]> {
  const userIdChunks = chunkGdprValues(ctx.subject.userIds, 50);
  if (userIdChunks.length === 0) return [];

  const results = await Promise.all(
    userIdChunks.map((chunk) =>
      ctx.db
        .select({
          id: attendanceChanges.id,
          eventId: attendanceChanges.eventId,
          changeType: attendanceChanges.changeType,
          timestamp: attendanceChanges.timestamp,
        })
        .from(attendanceChanges)
        .where(inArray(attendanceChanges.userId, chunk)),
    ),
  );
  return results.flat();
}
