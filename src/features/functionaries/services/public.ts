import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { user } from "@/platform/auth/schema";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { functionaryAssignments, functionaryRoles } from "../schema";
import {
  functionaryYear,
  groupFunctionariesBySection,
  MemberAssignmentSchema,
  resolveEffectiveFunctionaryFilters,
} from "../validation";

export async function listPublicFunctionaries(
  env: PlatformEnv,
  options: {
    requestedYear?: number;
    allYears?: boolean;
    requestedRoleId?: string;
    isAuthenticated: boolean;
  },
) {
  const db = createDb(env.DB);
  const association = getAssociationConfig(env);

  const defaultYear = functionaryYear();
  const canFilter = options.isAuthenticated || association.features.functionariesAnonymousFilters;

  const effective = resolveEffectiveFunctionaryFilters({
    requestedYear: options.requestedYear,
    requestedRoleId: options.requestedRoleId,
    defaultYear,
    isAuthenticated: options.isAuthenticated,
    allowAnonymousFilters: association.features.functionariesAnonymousFilters,
  });

  const effectiveAllYears = Boolean(canFilter && options.allYears);
  const numericRoleId =
    effective.roleId && /^\d+$/.test(effective.roleId)
      ? Number.parseInt(effective.roleId, 10)
      : null;
  const conditions = [];
  if (!effectiveAllYears) {
    conditions.push(eq(functionaryAssignments.year, effective.year));
  }
  if (effective.roleId) {
    conditions.push(
      numericRoleId !== null
        ? or(
            eq(functionaryAssignments.roleId, effective.roleId),
            eq(functionaryRoles.legacyId, numericRoleId),
          )
        : eq(functionaryAssignments.roleId, effective.roleId),
    );
  }

  const baseQuery = db
    .select({
      id: functionaryAssignments.id,
      roleId: functionaryAssignments.roleId,
      displayName: functionaryAssignments.displayName,
      memberName: sql<string | null>`${user.name}`.as("member_name"),
      year: functionaryAssignments.year,
      role: {
        titleSv: functionaryRoles.titleSv,
        titleEn: functionaryRoles.titleEn,
        titleFi: functionaryRoles.titleFi,
        isBoard: functionaryRoles.isBoard,
        isTutor: functionaryRoles.isTutor,
        sortOrder: functionaryRoles.sortOrder,
      },
    })
    .from(functionaryAssignments)
    .innerJoin(functionaryRoles, eq(functionaryRoles.id, functionaryAssignments.roleId))
    .leftJoin(user, eq(user.id, functionaryAssignments.userId));

  const assignmentsQuery = (
    conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery
  ).orderBy(
    asc(functionaryRoles.sortOrder),
    desc(functionaryAssignments.year),
    asc(sql`COALESCE(NULLIF(TRIM(${user.name}), ''), ${functionaryAssignments.displayName})`),
  );

  const [yearsRows, rawRows, roles] = await db.batch([
    db
      .selectDistinct({ year: functionaryAssignments.year })
      .from(functionaryAssignments)
      .orderBy(desc(functionaryAssignments.year)),
    assignmentsQuery,
    db
      .select()
      .from(functionaryRoles)
      .orderBy(asc(functionaryRoles.sortOrder), asc(functionaryRoles.titleSv)),
  ]);

  const rows = rawRows.map(({ memberName, ...row }) => ({
    ...row,
    displayName: memberName?.trim() || row.displayName,
    role: { id: row.roleId, ...row.role },
  }));

  const matchedRole = effective.roleId
    ? roles.find(
        (role) =>
          role.id === effective.roleId ||
          (numericRoleId !== null && role.legacyId === numericRoleId),
      )
    : undefined;
  const resolvedRoleId = matchedRole?.id ?? effective.roleId ?? null;

  const availableYears = yearsRows.map((row) => row.year);
  if (!availableYears.includes(defaultYear)) availableYears.push(defaultYear);
  availableYears.sort((a, b) => b - a);

  return {
    year: effective.year,
    allYears: effectiveAllYears,
    roleId: resolvedRoleId,
    filtersRestricted: effective.filtersRestricted,
    canFilter,
    availableYears,
    roles,
    sections: groupFunctionariesBySection(rows),
  };
}

export async function listMemberFunctionaryHistory(env: PlatformEnv, userId: string) {
  const db = createDb(env.DB);
  return db
    .select({
      id: functionaryAssignments.id,
      year: functionaryAssignments.year,
      roleTitleSv: functionaryRoles.titleSv,
      roleTitleEn: functionaryRoles.titleEn,
      roleTitleFi: functionaryRoles.titleFi,
      isBoard: functionaryRoles.isBoard,
      isTutor: functionaryRoles.isTutor,
    })
    .from(functionaryAssignments)
    .innerJoin(functionaryRoles, eq(functionaryRoles.id, functionaryAssignments.roleId))
    .where(eq(functionaryAssignments.userId, userId))
    .orderBy(desc(functionaryAssignments.year), asc(functionaryRoles.sortOrder));
}

export async function getOwnFunctionaries(env: PlatformEnv, userId: string) {
  const db = createDb(env.DB);
  const [roles, history] = await db.batch([
    db
      .select()
      .from(functionaryRoles)
      .where(eq(functionaryRoles.isActive, true))
      .orderBy(asc(functionaryRoles.sortOrder), asc(functionaryRoles.titleSv)),
    db
      .select({
        id: functionaryAssignments.id,
        year: functionaryAssignments.year,
        roleTitleSv: functionaryRoles.titleSv,
        roleTitleEn: functionaryRoles.titleEn,
        roleTitleFi: functionaryRoles.titleFi,
        isBoard: functionaryRoles.isBoard,
        isTutor: functionaryRoles.isTutor,
      })
      .from(functionaryAssignments)
      .innerJoin(functionaryRoles, eq(functionaryRoles.id, functionaryAssignments.roleId))
      .where(eq(functionaryAssignments.userId, userId))
      .orderBy(desc(functionaryAssignments.year), asc(functionaryRoles.sortOrder)),
  ]);
  return { roles, history, currentYear: functionaryYear() };
}

function scheduleFunctionaryCachePurge(
  waitUntil?: ((promise: Promise<unknown>) => void) | null,
): Promise<void> {
  const work = purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  if (waitUntil) {
    waitUntil(work);
    return Promise.resolve();
  }
  return work;
}

export async function addOwnFunctionary(
  env: PlatformEnv,
  userId: string,
  input: z.infer<typeof MemberAssignmentSchema>,
  options?: { waitUntil?: ((promise: Promise<unknown>) => void) | null },
) {
  const { year, roleId } = MemberAssignmentSchema.parse(input);
  const id = crypto.randomUUID();
  const result =
    await env.DB.prepare(`INSERT INTO functionary_assignments (id,user_id,role_id,year,display_name,created_at)
 SELECT ?,user.id,functionary_roles.id,?,COALESCE(NULLIF(TRIM(user.name),''),NULLIF(TRIM(user.username),''),'Member'),?
 FROM user JOIN functionary_roles ON functionary_roles.id=? AND functionary_roles.is_active=1 WHERE user.id=?
 ON CONFLICT(user_id,role_id,year) DO NOTHING`)
      .bind(id, year, Date.now(), roleId, userId)
      .run();
  if (result.meta.changes === 1) {
    await scheduleFunctionaryCachePurge(options?.waitUntil);
  }
  return { ok: result.meta.changes === 1 };
}

export async function deleteOwnFunctionary(
  env: PlatformEnv,
  userId: string,
  id: string,
  options?: { waitUntil?: ((promise: Promise<unknown>) => void) | null },
) {
  const deleted = await createDb(env.DB)
    .delete(functionaryAssignments)
    .where(and(eq(functionaryAssignments.id, id), eq(functionaryAssignments.userId, userId)))
    .returning({ id: functionaryAssignments.id });
  if (deleted.length === 1) {
    await scheduleFunctionaryCachePurge(options?.waitUntil);
  }
  return { ok: deleted.length === 1 };
}
