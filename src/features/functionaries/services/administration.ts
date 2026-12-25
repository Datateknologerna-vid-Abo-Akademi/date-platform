import { and, asc, count, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isForeignKeyConstraintError, isUniqueConstraintError } from "@/platform/database/errors";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import type { PlatformEnv } from "@/platform/env";
import { functionaryAssignments, functionaryRoles } from "../schema";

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
  status?: "all" | "active" | "inactive";
  page?: number;
  pageSize?: number;
};

export async function listFunctionaryRolesAdminPage(
  env: PlatformEnv,
  params: FunctionaryRoleAdminListParams = {},
) {
  const db = createDb(env.DB);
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
  if (params.status === "active") {
    conditions.push(eq(functionaryRoles.isActive, true));
  } else if (params.status === "inactive") {
    conditions.push(eq(functionaryRoles.isActive, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildRowsQuery = (limit: number, offset: number) =>
    db
      .select({
        id: functionaryRoles.id,
        titleSv: functionaryRoles.titleSv,
        titleEn: functionaryRoles.titleEn,
        titleFi: functionaryRoles.titleFi,
        isBoard: functionaryRoles.isBoard,
        isTutor: functionaryRoles.isTutor,
        isActive: functionaryRoles.isActive,
        sortOrder: functionaryRoles.sortOrder,
        assignmentCount: count(functionaryAssignments.id),
      })
      .from(functionaryRoles)
      .leftJoin(functionaryAssignments, eq(functionaryAssignments.roleId, functionaryRoles.id))
      .where(whereClause)
      .groupBy(functionaryRoles.id)
      .orderBy(asc(functionaryRoles.sortOrder), asc(functionaryRoles.titleSv))
      .limit(limit)
      .offset(offset);
  const result = await runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db.select({ total: count() }).from(functionaryRoles).where(whereClause),
        buildRowsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildRowsQuery(limit, offset),
  });
  return {
    ...result,
    items: result.items.map((row) => ({ ...row, assignmentCount: Number(row.assignmentCount) })),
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
    const buildItemsQuery = (limit: number, offset: number) =>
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
        .limit(limit)
        .offset(offset);
    return runBatchedPaginatedQuery({
      ...params,
      fetchInitial: async ({ limit, offset }) => {
        const [countRows, items] = await db.batch([
          db
            .select({ total: count() })
            .from(functionaryAssignments)
            .innerJoin(functionaryRoles, roleJoin)
            .leftJoin(user, userJoin)
            .where(whereClause),
          buildItemsQuery(limit, offset),
        ]);
        return { totalCount: Number(countRows[0]?.total ?? 0), items };
      },
      fetchPage: ({ limit, offset }) => buildItemsQuery(limit, offset),
    });
  }
  const buildItemsQuery = (limit: number, offset: number) =>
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
      .limit(limit)
      .offset(offset);
  const result = await runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db
          .select({ total: count() })
          .from(functionaryAssignments)
          .innerJoin(functionaryRoles, roleJoin)
          .where(whereClause),
        buildItemsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildItemsQuery(limit, offset),
  });
  return {
    ...result,
    items: result.items.map((row) => ({ ...row, memberEmail: null as string | null })),
  };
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
    .select({
      id: functionaryRoles.id,
      titleSv: functionaryRoles.titleSv,
      isActive: functionaryRoles.isActive,
    })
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
    isActive?: boolean;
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
    isActive: input.isActive ?? true,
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
    isActive?: boolean;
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
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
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
