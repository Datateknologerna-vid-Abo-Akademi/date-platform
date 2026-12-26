import { and, count, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { getRestrictedMembershipTypeName } from "@/platform/permissions";
import { staffGroupMembers, staffGroups } from "@/platform/permissions/schema";
import { memberProfiles, membershipTypes, subscriptionPayments, subscriptions } from "../schema";
import { buildPhoneSearchVariants } from "../validation";

export interface AdminMemberAccessSummary {
  id: string;
  membershipTypeName: string | null;
  isSuperuser: boolean;
  isActive: boolean;
}

export async function getAdminMemberAccessSummaries(
  env: PlatformEnv,
  memberUserIds: readonly string[],
): Promise<AdminMemberAccessSummary[]> {
  const ids = Array.from(new Set(memberUserIds));
  if (ids.length === 0) return [];
  const db = createDb(env.DB);
  const chunks = Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) =>
    ids.slice(index * 50, index * 50 + 50),
  );
  const buildChunkQuery = (chunk: string[]) =>
    db
      .select({
        id: sql<string>`${user.id}`.as("member_access_user_id"),
        membershipTypeName: sql<string | null>`${membershipTypes.name}`.as(
          "member_access_type_name",
        ),
        isSuperuser: user.isSuperuser,
        isActive: user.isActive,
      })
      .from(user)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(inArray(user.id, chunk));

  const [firstChunk, ...restChunks] = chunks;
  if (!firstChunk) return [];
  if (restChunks.length === 0) {
    return buildChunkQuery(firstChunk);
  }
  const batchResults = await db.batch([
    buildChunkQuery(firstChunk),
    ...restChunks.map((chunk) => buildChunkQuery(chunk)),
  ]);
  return batchResults.flat();
}

export interface AdminMemberSearchParams {
  query?: string;
  status?: "all" | "active" | "pending";
  membershipTypeName?: string;
  groupName?: string;
  yearOfAdmission?: number;
  twoFactor?: "all" | "enabled" | "disabled";
  joined?: "any" | "30d" | "year";
  page?: number;
  pageSize?: number;
  lifetimeOnly?: boolean;
}

/**
 * Server-side search, filtering, and pagination for `/admin/members` across all
 * association members (no 100-row ceiling) using live `staff_group_members` joins.
 */
export async function searchAdminMembers(env: PlatformEnv, params: AdminMemberSearchParams = {}) {
  const db = createDb(env.DB);

  const conditions = [];
  if (params.lifetimeOnly) {
    const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(env));
    conditions.push(eq(membershipTypes.name, restrictedType));
  }
  const rawQuery = params.query?.trim() ?? "";
  if (rawQuery) {
    const normalizedPhoneExpr = sql`REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${memberProfiles.phone}, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', ''), '/', '')`;
    const scalarBlob = sql`LOWER(COALESCE(${user.name}, '') || ' ' || COALESCE(${user.email}, '') || ' ' || COALESCE(${user.username}, '') || ' ' || COALESCE(${memberProfiles.firstName}, '') || ' ' || COALESCE(${memberProfiles.lastName}, '') || ' ' || COALESCE(${memberProfiles.phone}, '') || ' ' || COALESCE(${memberProfiles.address}, '') || ' ' || COALESCE(${memberProfiles.city}, '') || ' ' || COALESCE(${memberProfiles.postalCode}, '') || ' ' || COALESCE(${memberProfiles.country}, '') || ' ' || COALESCE(${membershipTypes.name}, ''))`;
    const wholePhoneVariants = buildPhoneSearchVariants(rawQuery);
    const terms = rawQuery.split(/\s+/).filter(Boolean).slice(0, 8);
    const termConditions = terms.map((rawTerm) => {
      const term = rawTerm.toLowerCase();
      const pattern = `%${term}%`;
      const orParts = [
        sql`${scalarBlob} LIKE ${pattern}`,
        sql`EXISTS (SELECT 1 FROM ${staffGroupMembers} INNER JOIN ${staffGroups} ON ${staffGroups.id} = ${staffGroupMembers.groupId} WHERE ${staffGroupMembers.userId} = ${user.id} AND LOWER(${staffGroups.name}) LIKE ${pattern})`,
        sql`EXISTS (SELECT 1 FROM ${subscriptionPayments} INNER JOIN ${subscriptions} ON ${subscriptions.id} = ${subscriptionPayments.subscriptionId} WHERE ${subscriptionPayments.userId} = ${user.id} AND LOWER(${subscriptions.name}) LIKE ${pattern})`,
      ];
      if (/^\d+$/.test(term)) {
        const numeric = Number.parseInt(term, 10);
        if (Number.isSafeInteger(numeric)) {
          orParts.push(eq(memberProfiles.yearOfAdmission, numeric));
        }
      }
      const termPhoneVariants = buildPhoneSearchVariants(rawTerm);
      for (const variant of termPhoneVariants) {
        orParts.push(sql`${normalizedPhoneExpr} LIKE ${`%${variant}%`}`);
      }
      return sql`(${sql.join(orParts, sql` OR `)})`;
    });

    if (wholePhoneVariants.length > 0 && terms.length > 1) {
      const wholePhoneCondition = sql`(${sql.join(
        wholePhoneVariants.map((variant) => sql`${normalizedPhoneExpr} LIKE ${`%${variant}%`}`),
        sql` OR `,
      )})`;
      conditions.push(sql`((${sql.join(termConditions, sql` AND `)}) OR ${wholePhoneCondition})`);
    } else if (termConditions.length > 0) {
      conditions.push(sql`(${sql.join(termConditions, sql` AND `)})`);
    }
  }
  if (params.status === "active") {
    conditions.push(eq(user.isActive, true));
  } else if (params.status === "pending") {
    conditions.push(eq(user.isActive, false));
  }
  if (params.membershipTypeName && params.membershipTypeName !== "all") {
    conditions.push(eq(membershipTypes.name, params.membershipTypeName));
  }
  if (params.groupName && params.groupName !== "all") {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM ${staffGroupMembers} INNER JOIN ${staffGroups} ON ${staffGroups.id} = ${staffGroupMembers.groupId} WHERE ${staffGroupMembers.userId} = ${user.id} AND ${staffGroups.name} = ${params.groupName})`,
    );
  }
  if (params.yearOfAdmission !== undefined) {
    conditions.push(eq(memberProfiles.yearOfAdmission, params.yearOfAdmission));
  }
  if (params.twoFactor === "enabled") {
    conditions.push(eq(user.twoFactorEnabled, true));
  } else if (params.twoFactor === "disabled") {
    conditions.push(eq(user.twoFactorEnabled, false));
  }
  if (params.joined === "30d" || params.joined === "year") {
    const cutoffMs = Date.now() - (params.joined === "30d" ? 30 : 365) * 86_400_000;
    conditions.push(gte(user.createdAt, new Date(cutoffMs)));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const buildRowsQuery = (limit: number, offset: number) =>
    db
      .select({
        id: user.id,
        username: user.username,
        name: user.name,
        email: user.email,
        isActive: user.isActive,
        twoFactorEnabled: user.twoFactorEnabled,
        membershipTypeName: sql<string | null>`${membershipTypes.name}`.as("membership_type_name"),
        city: memberProfiles.city,
        yearOfAdmission: memberProfiles.yearOfAdmission,
        createdAt: user.createdAt,
      })
      .from(user)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(whereClause)
      .orderBy(desc(user.createdAt), desc(user.id))
      .limit(limit)
      .offset(offset);

  const result = await runBatchedPaginatedQuery({
    ...params,
    defaultPageSize: 50,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db
          .select({ total: count() })
          .from(user)
          .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
          .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
          .where(whereClause),
        buildRowsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildRowsQuery(limit, offset),
  });
  const rows = result.items;

  if (rows.length === 0) {
    return {
      ...result,
      items: rows.map((row) => ({ ...row, staffGroups: [] as string[] })),
    };
  }

  const groupsByUser = new Map<string, string[]>();
  const userIds = rows.map((r) => r.id);
  const idChunks: string[][] = [];
  for (let i = 0; i < userIds.length; i += 50) {
    idChunks.push(userIds.slice(i, i + 50));
  }
  const buildGroupQuery = (chunk: string[]) =>
    db
      .select({
        userId: staffGroupMembers.userId,
        groupName: sql<string>`${staffGroups.name}`.as("member_staff_group_name"),
      })
      .from(staffGroupMembers)
      .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
      .where(inArray(staffGroupMembers.userId, chunk));

  const [firstIdChunk, ...restIdChunks] = idChunks;
  if (firstIdChunk) {
    const linkBatches =
      restIdChunks.length === 0
        ? [await buildGroupQuery(firstIdChunk)]
        : await db.batch([
            buildGroupQuery(firstIdChunk),
            ...restIdChunks.map((chunk) => buildGroupQuery(chunk)),
          ]);
    for (const links of linkBatches) {
      for (const link of links) {
        const list = groupsByUser.get(link.userId) ?? [];
        list.push(link.groupName);
        groupsByUser.set(link.userId, list);
      }
    }
  }

  return {
    ...result,
    items: rows.map((row) => {
      const dbNames = groupsByUser.get(row.id);
      return {
        ...row,
        staffGroups: dbNames ? dbNames.sort() : [],
      };
    }),
  };
}

export async function getAdminMemberDetail(env: PlatformEnv, memberUserId: string) {
  const db = createDb(env.DB);
  const [rows, groupRows] = await db.batch([
    db
      .select({
        id: user.id,
        legacyId: user.legacyId,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        username: user.username,
        isActive: user.isActive,
        isSuperuser: user.isSuperuser,
        twoFactorEnabled: user.twoFactorEnabled,
        createdAt: user.createdAt,
        firstName: memberProfiles.firstName,
        lastName: memberProfiles.lastName,
        phone: memberProfiles.phone,
        address: memberProfiles.address,
        postalCode: memberProfiles.postalCode,
        city: memberProfiles.city,
        country: memberProfiles.country,
        yearOfAdmission: memberProfiles.yearOfAdmission,
        membershipTypeId: memberProfiles.membershipTypeId,
        membershipTypeName: sql<string | null>`${membershipTypes.name}`.as("membership_type_name"),
        archiveAccessEligible: memberProfiles.archiveAccessEligible,
        gdprAnonymizedAt: memberProfiles.gdprAnonymizedAt,
      })
      .from(user)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(eq(user.id, memberUserId))
      .limit(1),
    db
      .select({ name: staffGroups.name })
      .from(staffGroupMembers)
      .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
      .where(eq(staffGroupMembers.userId, memberUserId)),
  ]);
  const member = rows[0];
  if (!member) return null;
  return {
    ...member,
    staffGroups: groupRows.map((row) => row.name).sort(),
  };
}

export async function listMemberAdminOptions(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [types, groups, yearRows] = await db.batch([
    db.select().from(membershipTypes).orderBy(membershipTypes.name),
    db
      .select({
        id: staffGroups.id,
        name: staffGroups.name,
        description: staffGroups.description,
        isSystem: staffGroups.isSystem,
      })
      .from(staffGroups)
      .orderBy(staffGroups.name),
    db
      .selectDistinct({ year: memberProfiles.yearOfAdmission })
      .from(memberProfiles)
      .where(isNotNull(memberProfiles.yearOfAdmission))
      .orderBy(desc(memberProfiles.yearOfAdmission)),
  ]);
  return {
    membershipTypes: types,
    staffGroups: getAssociationConfig(env).staffGroups,
    dbGroups: groups,
    admissionYears: yearRows.map((row) => row.year).filter((year): year is number => year !== null),
  };
}
