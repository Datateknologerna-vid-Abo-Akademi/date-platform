import { resolveAssociationConfig } from "@associations/index";
import { and, asc, count, desc, eq, exists, inArray, or, type SQL, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  type AuthActor,
  getRestrictedMembershipTypeName,
  hasPermission,
  isLifetimeScopedActor,
  type PermissionKey,
} from "../index";
import { adminAuditLog } from "../schema";

export type AdminAuditLogPageParams = {
  query?: string;
  action?: string;
  targetType?: string;
  page?: number;
  pageSize?: number;
};

export type AdminAuditLogVisibilityScope =
  | { kind: "all" }
  | { kind: "none" }
  | {
      kind: "filtered";
      /** Known target types visible to the actor without per-member row filtering. */
      unrestrictedTargetTypes: readonly string[];
      /**
       * When true, `targetType = "member"` rows are visible only when `targetId`
       * resolves to a member holding the association's restricted lifetime
       * membership type.
       */
      includeLifetimeMembersOnly: boolean;
    };

/**
 * Maps non-member audit target types to the view permission required for a
 * non-superuser actor to read them. Unknown target types fail closed (hidden
 * from non-superusers).
 */
const TARGET_TYPE_VIEW_PERMISSIONS: ReadonlyArray<
  readonly [targetType: string, permission: PermissionKey]
> = [
  ["staff_group", "system.group.view"],
  ["event", "events.event.view"],
  ["event_attendee", "events.registration.view"],
  ["expense_claim", "expenses.claim.view"],
  ["expense_signature", "expenses.signature.view"],
];

/**
 * Resolves which audit log entries `actor` is allowed to see.
 *
 * Invariants:
 * - Omitting `actor` (`undefined`) preserves unfiltered reads for internal/direct callers.
 * - Inactive actors (`!actor?.isActive`) see nothing.
 * - Active superusers see all entries unfiltered.
 * - Non-superusers fail closed: only explicitly mapped target types matching the
 *   actor's permissions are visible.
 * - Lifetime-scoped actors (`members.member.manage_lifetime`) only see `"member"`
 *   entries whose `targetId` belongs to a member with the association's configured
 *   lifetime membership type. They cannot see `"gdpr_email"` (arbitrary email lookups)
 *   or `"group"` (bulk member-group changes in `src/features/members/services/bulk.ts`
 *   target a group ID rather than individual members and may affect non-lifetime members).
 */
export function resolveAdminAuditLogVisibilityScope(
  actor?: AuthActor | null,
): AdminAuditLogVisibilityScope {
  if (actor === undefined) {
    return { kind: "all" };
  }
  if (!actor?.isActive) {
    return { kind: "none" };
  }
  if (actor.isSuperuser) {
    return { kind: "all" };
  }

  const lifetimeScoped = isLifetimeScopedActor(actor);
  const unrestrictedTargetTypes: string[] = [];
  let includeLifetimeMembersOnly = false;

  if (hasPermission(actor, "members.member.view")) {
    if (lifetimeScoped) {
      includeLifetimeMembersOnly = true;
    } else {
      unrestrictedTargetTypes.push("member", "gdpr_email", "group");
    }
  }

  for (const [targetType, permission] of TARGET_TYPE_VIEW_PERMISSIONS) {
    if (hasPermission(actor, permission)) {
      unrestrictedTargetTypes.push(targetType);
    }
  }

  if (unrestrictedTargetTypes.length === 0 && !includeLifetimeMembersOnly) {
    return { kind: "none" };
  }

  return {
    kind: "filtered",
    unrestrictedTargetTypes,
    includeLifetimeMembersOnly,
  };
}

function buildVisibilityCondition(
  db: ReturnType<typeof createDb>,
  env: PlatformEnv,
  scope: Extract<AdminAuditLogVisibilityScope, { kind: "filtered" }>,
): SQL | undefined {
  const branches: SQL[] = [];

  if (scope.unrestrictedTargetTypes.length > 0) {
    branches.push(inArray(adminAuditLog.targetType, [...scope.unrestrictedTargetTypes]));
  }

  if (scope.includeLifetimeMembersOnly) {
    const restrictedType = getRestrictedMembershipTypeName(
      resolveAssociationConfig(env.ASSOCIATION_ID, env.ASSOCIATION_CONFIG),
    );
    const lifetimeMemberExists = exists(
      db
        .select({ ok: sql`1` })
        .from(memberProfiles)
        .innerJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
        .where(
          and(
            eq(memberProfiles.userId, adminAuditLog.targetId),
            eq(membershipTypes.name, restrictedType),
          ),
        ),
    );
    const memberBranch = and(eq(adminAuditLog.targetType, "member"), lifetimeMemberExists);
    if (memberBranch) {
      branches.push(memberBranch);
    }
  }

  if (branches.length === 0) {
    return undefined;
  }
  return branches.length === 1 ? branches[0] : or(...branches);
}

export async function listAdminAuditLogPage(
  env: PlatformEnv,
  params: AdminAuditLogPageParams = {},
  actor?: AuthActor | null,
) {
  const pageSize = Math.min(Math.max(params.pageSize ?? 50, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const visibilityScope = resolveAdminAuditLogVisibilityScope(actor);

  if (visibilityScope.kind === "none") {
    return {
      items: [],
      totalCount: 0,
      page: 1,
      pageSize,
      totalPages: 1,
      actions: [],
      targetTypes: [],
    };
  }

  const db = createDb(env.DB);
  const visibilityCondition =
    visibilityScope.kind === "filtered"
      ? buildVisibilityCondition(db, env, visibilityScope)
      : undefined;

  const conditions: SQL[] = [];
  if (visibilityCondition) {
    conditions.push(visibilityCondition);
  }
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
      .where(visibilityCondition)
      .orderBy(asc(adminAuditLog.action)),
    db
      .selectDistinct({ targetType: adminAuditLog.targetType })
      .from(adminAuditLog)
      .where(visibilityCondition)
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
