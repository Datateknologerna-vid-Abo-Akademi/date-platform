import { and, asc, count, desc, eq, getTableColumns, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { user } from "@/platform/auth/schema";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { functionaryAssignments, functionaryRoles } from "./schema";
import {
  functionaryYear,
  groupFunctionariesBySection,
  MemberAssignmentSchema,
  resolveEffectiveFunctionaryFilters,
} from "./validation";

function isForeignKeyConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (
      message.includes("foreign key constraint") ||
      message.includes("constraint failed: foreign key")
    ) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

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

export async function listFunctionariesAdmin(
  env: PlatformEnv,
  options: {
    includeRoles?: boolean;
    includeAssignments?: boolean;
    includeMembers?: boolean;
  } = {},
) {
  const includeRoles = options.includeRoles ?? true;
  const includeAssignments = options.includeAssignments ?? true;
  const includeMembers = options.includeMembers ?? true;
  const db = createDb(env.DB);
  const [roles, rawAssignments, members] = await Promise.all([
    includeRoles
      ? db
          .select()
          .from(functionaryRoles)
          .orderBy(asc(functionaryRoles.sortOrder), asc(functionaryRoles.titleSv))
      : Promise.resolve([]),
    includeAssignments
      ? db
          .select({
            id: functionaryAssignments.id,
            roleId: functionaryAssignments.roleId,
            roleTitleSv: functionaryRoles.titleSv,
            isBoard: functionaryRoles.isBoard,
            isTutor: functionaryRoles.isTutor,
            userId: functionaryAssignments.userId,
            memberEmail: user.email,
            displayName: functionaryAssignments.displayName,
            year: functionaryAssignments.year,
            createdAt: functionaryAssignments.createdAt,
          })
          .from(functionaryAssignments)
          .innerJoin(functionaryRoles, eq(functionaryRoles.id, functionaryAssignments.roleId))
          .leftJoin(user, eq(user.id, functionaryAssignments.userId))
          .orderBy(
            desc(functionaryAssignments.year),
            asc(functionaryRoles.sortOrder),
            asc(functionaryAssignments.displayName),
          )
          .limit(400)
      : Promise.resolve([]),
    includeMembers
      ? db
          .select({ id: user.id, name: user.name, email: user.email })
          .from(user)
          .orderBy(asc(user.name))
          .limit(500)
      : Promise.resolve([]),
  ]);
  const assignments = includeMembers
    ? rawAssignments
    : rawAssignments.map((row) => ({ ...row, memberEmail: null }));
  return { roles, assignments, members };
}

export type FunctionaryRoleAdminListParams = {
  query?: string;
  section?: "all" | "board" | "tutor" | "other";
  page?: number;
  pageSize?: number;
};

export async function listFunctionaryRolesAdminPage(
  env: PlatformEnv,
  params: FunctionaryRoleAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${functionaryRoles.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${functionaryRoles.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${functionaryRoles.titleFi}, '')) LIKE ${pattern})`,
    );
  }
  if (params.section === "board") {
    conditions.push(eq(functionaryRoles.isBoard, true));
  } else if (params.section === "tutor") {
    conditions.push(eq(functionaryRoles.isTutor, true), eq(functionaryRoles.isBoard, false));
  } else if (params.section === "other") {
    conditions.push(eq(functionaryRoles.isBoard, false), eq(functionaryRoles.isTutor, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: functionaryRoles.id,
        titleSv: functionaryRoles.titleSv,
        titleEn: functionaryRoles.titleEn,
        titleFi: functionaryRoles.titleFi,
        isBoard: functionaryRoles.isBoard,
        isTutor: functionaryRoles.isTutor,
        sortOrder: functionaryRoles.sortOrder,
        assignmentCount: count(functionaryAssignments.id),
      })
      .from(functionaryRoles)
      .leftJoin(functionaryAssignments, eq(functionaryAssignments.roleId, functionaryRoles.id))
      .where(whereClause)
      .groupBy(functionaryRoles.id)
      .orderBy(asc(functionaryRoles.sortOrder), asc(functionaryRoles.titleSv))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialRows] = await db.batch([
    db.select({ total: count() }).from(functionaryRoles).where(whereClause),
    buildRowsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows =
    page === requestedPage || totalCount === 0
      ? initialRows
      : await buildRowsQuery((page - 1) * pageSize);
  return {
    items: rows.map((row) => ({ ...row, assignmentCount: Number(row.assignmentCount) })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getFunctionaryRoleAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const roles = await db
    .select({
      ...getTableColumns(functionaryRoles),
      assignmentCount: count(functionaryAssignments.id),
    })
    .from(functionaryRoles)
    .leftJoin(functionaryAssignments, eq(functionaryAssignments.roleId, functionaryRoles.id))
    .where(eq(functionaryRoles.id, id))
    .groupBy(functionaryRoles.id)
    .limit(1);
  const role = roles[0];
  if (!role) return null;
  return { ...role, assignmentCount: Number(role.assignmentCount) };
}

export type FunctionaryAssignmentAdminListParams = {
  query?: string;
  roleId?: string;
  year?: number;
  page?: number;
  pageSize?: number;
  includeMemberEmail?: boolean;
};

export async function listFunctionaryAssignmentsAdminPage(
  env: PlatformEnv,
  params: FunctionaryAssignmentAdminListParams = {},
) {
  const db = createDb(env.DB);
  const includeMemberEmail = params.includeMemberEmail ?? false;
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      includeMemberEmail
        ? sql`(LOWER(${functionaryAssignments.displayName}) LIKE ${pattern} OR LOWER(COALESCE(${user.email}, '')) LIKE ${pattern} OR LOWER(${functionaryRoles.titleSv}) LIKE ${pattern})`
        : sql`(LOWER(${functionaryAssignments.displayName}) LIKE ${pattern} OR LOWER(${functionaryRoles.titleSv}) LIKE ${pattern})`,
    );
  }
  if (params.roleId) {
    conditions.push(eq(functionaryAssignments.roleId, params.roleId));
  }
  if (params.year) {
    conditions.push(eq(functionaryAssignments.year, params.year));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const roleJoin = eq(functionaryAssignments.roleId, functionaryRoles.id);
  const userJoin = eq(functionaryAssignments.userId, user.id);
  if (includeMemberEmail) {
    const buildItemsQuery = (offset: number) =>
      db
        .select({
          id: functionaryAssignments.id,
          roleId: functionaryAssignments.roleId,
          roleTitleSv: functionaryRoles.titleSv,
          isBoard: functionaryRoles.isBoard,
          isTutor: functionaryRoles.isTutor,
          userId: functionaryAssignments.userId,
          memberEmail: user.email,
          displayName: functionaryAssignments.displayName,
          year: functionaryAssignments.year,
          createdAt: functionaryAssignments.createdAt,
        })
        .from(functionaryAssignments)
        .innerJoin(functionaryRoles, roleJoin)
        .leftJoin(user, userJoin)
        .where(whereClause)
        .orderBy(
          desc(functionaryAssignments.year),
          asc(functionaryRoles.sortOrder),
          asc(functionaryAssignments.displayName),
        )
        .limit(pageSize)
        .offset(offset);
    const [countRows, initialItems] = await db.batch([
      db
        .select({ total: count() })
        .from(functionaryAssignments)
        .innerJoin(functionaryRoles, roleJoin)
        .leftJoin(user, userJoin)
        .where(whereClause),
      buildItemsQuery((requestedPage - 1) * pageSize),
    ]);
    const totalCount = Number(countRows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const items =
      page === requestedPage || totalCount === 0
        ? initialItems
        : await buildItemsQuery((page - 1) * pageSize);
    return { items, totalCount, page, pageSize, totalPages };
  }
  const buildItemsQuery = (offset: number) =>
    db
      .select({
        id: functionaryAssignments.id,
        roleId: functionaryAssignments.roleId,
        roleTitleSv: functionaryRoles.titleSv,
        isBoard: functionaryRoles.isBoard,
        isTutor: functionaryRoles.isTutor,
        userId: functionaryAssignments.userId,
        displayName: functionaryAssignments.displayName,
        year: functionaryAssignments.year,
        createdAt: functionaryAssignments.createdAt,
      })
      .from(functionaryAssignments)
      .innerJoin(functionaryRoles, roleJoin)
      .where(whereClause)
      .orderBy(
        desc(functionaryAssignments.year),
        asc(functionaryRoles.sortOrder),
        asc(functionaryAssignments.displayName),
      )
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialItems] = await db.batch([
    db
      .select({ total: count() })
      .from(functionaryAssignments)
      .innerJoin(functionaryRoles, roleJoin)
      .where(whereClause),
    buildItemsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rawItems =
    page === requestedPage || totalCount === 0
      ? initialItems
      : await buildItemsQuery((page - 1) * pageSize);
  const items = rawItems.map((row) => ({ ...row, memberEmail: null as string | null }));
  return { items, totalCount, page, pageSize, totalPages };
}

export async function listFunctionaryAssignmentOptionsAdmin(
  env: PlatformEnv,
  options: { includeMembers?: boolean; includeRolesAndYears?: boolean } = {},
) {
  const includeMembers = options.includeMembers ?? false;
  const includeRolesAndYears = options.includeRolesAndYears ?? true;
  if (!includeMembers && !includeRolesAndYears) {
    return { roles: [], members: [], years: [] };
  }
  const db = createDb(env.DB);
  const rolesQuery = db
    .select({ id: functionaryRoles.id, titleSv: functionaryRoles.titleSv })
    .from(functionaryRoles)
    .orderBy(asc(functionaryRoles.sortOrder), asc(functionaryRoles.titleSv));
  const membersQuery = db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .orderBy(asc(user.name))
    .limit(500);
  const yearsQuery = db
    .selectDistinct({ year: functionaryAssignments.year })
    .from(functionaryAssignments)
    .orderBy(desc(functionaryAssignments.year));

  if (includeRolesAndYears && includeMembers) {
    const [roles, members, yearRows] = await db.batch([rolesQuery, membersQuery, yearsQuery]);
    return { roles, members, years: yearRows.map((row) => row.year) };
  }
  if (includeRolesAndYears) {
    const [roles, yearRows] = await db.batch([rolesQuery, yearsQuery]);
    return { roles, members: [], years: yearRows.map((row) => row.year) };
  }
  const members = await membersQuery;
  return { roles: [], members, years: [] };
}

export async function createFunctionaryRoleAdmin(
  env: PlatformEnv,
  input: {
    titleSv: string;
    titleEn?: string;
    titleFi?: string;
    isBoard: boolean;
    isTutor: boolean;
    sortOrder: number;
  },
) {
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  await db.insert(functionaryRoles).values({
    id,
    titleSv: input.titleSv.trim(),
    titleEn: input.titleEn?.trim() || null,
    titleFi: input.titleFi?.trim() || null,
    isBoard: input.isBoard,
    isTutor: input.isTutor,
    sortOrder: input.sortOrder,
  });
  await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  return { ok: true as const, id };
}

export async function updateFunctionaryRoleAdmin(
  env: PlatformEnv,
  id: string,
  input: {
    titleSv?: string;
    titleEn?: string;
    titleFi?: string;
    isBoard?: boolean;
    isTutor?: boolean;
    sortOrder?: number;
  },
) {
  const db = createDb(env.DB);
  const updated = await db
    .update(functionaryRoles)
    .set({
      ...(input.titleSv !== undefined ? { titleSv: input.titleSv.trim() } : {}),
      ...(input.titleEn !== undefined ? { titleEn: input.titleEn.trim() || null } : {}),
      ...(input.titleFi !== undefined ? { titleFi: input.titleFi.trim() || null } : {}),
      ...(input.isBoard !== undefined ? { isBoard: input.isBoard } : {}),
      ...(input.isTutor !== undefined ? { isTutor: input.isTutor } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    })
    .where(eq(functionaryRoles.id, id))
    .returning({ id: functionaryRoles.id });
  if (updated.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  }
  return updated.length > 0 ? { ok: true as const } : { ok: false as const };
}

export async function deleteFunctionaryRoleAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(functionaryRoles)
    .where(eq(functionaryRoles.id, id))
    .returning({ id: functionaryRoles.id });
  if (deleted.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  }
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}

export async function addFunctionaryAssignmentAdmin(
  env: PlatformEnv,
  input: {
    roleId: string;
    userId?: string | null;
    displayName: string;
    year: number;
  },
): Promise<
  { ok: true; id: string } | { ok: false; code: "duplicate_assignment" | "invalid_reference" }
> {
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  try {
    await db.insert(functionaryAssignments).values({
      id,
      roleId: input.roleId,
      userId: input.userId || null,
      displayName: input.displayName.trim(),
      year: input.year,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false as const, code: "duplicate_assignment" as const };
    }
    if (isForeignKeyConstraintError(error)) {
      return { ok: false as const, code: "invalid_reference" as const };
    }
    throw error;
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  return { ok: true as const, id };
}

export async function updateFunctionaryAssignmentAdmin(
  env: PlatformEnv,
  id: string,
  input: {
    roleId: string;
    userId?: string | null;
    displayName: string;
    year: number;
  },
): Promise<
  { ok: true } | { ok: false; code: "not_found" | "duplicate_assignment" | "invalid_reference" }
> {
  const db = createDb(env.DB);
  try {
    const updated = await db
      .update(functionaryAssignments)
      .set({
        roleId: input.roleId,
        userId: input.userId || null,
        displayName: input.displayName.trim(),
        year: input.year,
      })
      .where(eq(functionaryAssignments.id, id))
      .returning({ id: functionaryAssignments.id });
    if (updated.length === 0) {
      return { ok: false as const, code: "not_found" as const };
    }
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false as const, code: "duplicate_assignment" as const };
    }
    if (isForeignKeyConstraintError(error)) {
      return { ok: false as const, code: "invalid_reference" as const };
    }
    throw error;
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  return { ok: true as const };
}

export async function deleteFunctionaryAssignmentAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(functionaryAssignments)
    .where(eq(functionaryAssignments.id, id))
    .returning({ id: functionaryAssignments.id });
  if (deleted.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  }
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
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

export async function addOwnFunctionary(
  env: PlatformEnv,
  userId: string,
  input: z.infer<typeof MemberAssignmentSchema>,
) {
  const { year, roleId } = MemberAssignmentSchema.parse(input);
  const id = crypto.randomUUID();
  const result =
    await env.DB.prepare(`INSERT INTO functionary_assignments (id,user_id,role_id,year,display_name,created_at)
 SELECT ?,user.id,functionary_roles.id,?,COALESCE(NULLIF(TRIM(user.name),''),NULLIF(TRIM(user.username),''),'Member'),?
 FROM user JOIN functionary_roles ON functionary_roles.id=? WHERE user.id=?
 ON CONFLICT(user_id,role_id,year) DO NOTHING`)
      .bind(id, year, Date.now(), roleId, userId)
      .run();
  if (result.meta.changes === 1) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  }
  return { ok: result.meta.changes === 1 };
}

export async function deleteOwnFunctionary(env: PlatformEnv, userId: string, id: string) {
  const deleted = await createDb(env.DB)
    .delete(functionaryAssignments)
    .where(and(eq(functionaryAssignments.id, id), eq(functionaryAssignments.userId, userId)))
    .returning({ id: functionaryAssignments.id });
  if (deleted.length === 1) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.functionaries]);
  }
  return { ok: deleted.length === 1 };
}
