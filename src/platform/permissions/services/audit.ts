import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { adminAuditLog } from "../schema";

export type AdminAuditLogPageParams = {
  query?: string;
  action?: string;
  targetType?: string;
  page?: number;
  pageSize?: number;
};

export async function listAdminAuditLogPage(
  env: PlatformEnv,
  params: AdminAuditLogPageParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 50, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${adminAuditLog.action}) LIKE ${pattern} OR LOWER(${adminAuditLog.summary}) LIKE ${pattern} OR LOWER(${adminAuditLog.targetType}) LIKE ${pattern} OR LOWER(${adminAuditLog.targetId}) LIKE ${pattern} OR LOWER(COALESCE(${user.name}, '')) LIKE ${pattern} OR LOWER(COALESCE(${user.email}, '')) LIKE ${pattern})`,
    );
  }
  if (params.action) {
    conditions.push(eq(adminAuditLog.action, params.action));
  }
  if (params.targetType) {
    conditions.push(eq(adminAuditLog.targetType, params.targetType));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(user.id, adminAuditLog.actorUserId);
  const requestedOffset = (requestedPage - 1) * pageSize;
  const countQuery = needle
    ? db.select({ total: count() }).from(adminAuditLog).leftJoin(user, join).where(whereClause)
    : db.select({ total: count() }).from(adminAuditLog).where(whereClause);
  const selectItemsPage = (offset: number) =>
    db
      .select({
        id: adminAuditLog.id,
        actorUserId: adminAuditLog.actorUserId,
        actorName: user.name,
        actorEmail: user.email,
        action: adminAuditLog.action,
        targetType: adminAuditLog.targetType,
        targetId: adminAuditLog.targetId,
        summary: adminAuditLog.summary,
        detailsJson: adminAuditLog.detailsJson,
        createdAt: adminAuditLog.createdAt,
      })
      .from(adminAuditLog)
      .leftJoin(user, join)
      .where(whereClause)
      .orderBy(desc(adminAuditLog.createdAt), desc(adminAuditLog.id))
      .limit(pageSize)
      .offset(offset);

  const [countRows, requestedItems, actionRows, targetTypeRows] = await db.batch([
    countQuery,
    selectItemsPage(requestedOffset),
    db
      .selectDistinct({ action: adminAuditLog.action })
      .from(adminAuditLog)
      .orderBy(asc(adminAuditLog.action)),
    db
      .selectDistinct({ targetType: adminAuditLog.targetType })
      .from(adminAuditLog)
      .orderBy(asc(adminAuditLog.targetType)),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items =
    page === requestedPage ? requestedItems : await selectItemsPage((page - 1) * pageSize);
  return {
    items,
    totalCount,
    page,
    pageSize,
    totalPages,
    actions: actionRows.map((row) => row.action),
    targetTypes: targetTypeRows.map((row) => row.targetType),
  };
}
