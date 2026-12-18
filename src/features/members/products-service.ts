import type { PermissionProfile } from "@associations/schema";
import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { LIFETIME_MEMBERSHIP_TYPE_NAME } from "@/platform/permissions";
import { memberProfiles, membershipTypes, subscriptionPayments, subscriptions } from "./schema";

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

export class SubscriptionPaymentInputError extends Error {
  readonly code: "invalid_date_range" | "invalid_reference";
  constructor(code: "invalid_date_range" | "invalid_reference", message: string) {
    super(message);
    this.name = "SubscriptionPaymentInputError";
    this.code = code;
  }
}

export async function listMembershipTypesAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [types, counts] = await db.batch([
    db.select().from(membershipTypes).orderBy(asc(membershipTypes.name)),
    db
      .select({ membershipTypeId: memberProfiles.membershipTypeId, total: count() })
      .from(memberProfiles)
      .groupBy(memberProfiles.membershipTypeId),
  ]);
  const countMap = new Map<string, number>();
  for (const row of counts) {
    if (row.membershipTypeId) {
      countMap.set(row.membershipTypeId, Number(row.total));
    }
  }
  return types.map((mt) => ({
    ...mt,
    memberCount: countMap.get(mt.id) ?? 0,
  }));
}

export type MembershipTypeAdminListParams = {
  query?: string;
  profile?: "all" | PermissionProfile;
  page?: number;
  pageSize?: number;
};

export async function listMembershipTypesAdminPage(
  env: PlatformEnv,
  params: MembershipTypeAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    conditions.push(sql`LOWER(${membershipTypes.name}) LIKE ${`%${needle}%`}`);
  }
  if (params.profile && params.profile !== "all") {
    conditions.push(eq(membershipTypes.permissionProfile, params.profile));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: membershipTypes.id,
        legacyId: membershipTypes.legacyId,
        name: membershipTypes.name,
        permissionProfile: membershipTypes.permissionProfile,
        createdAt: membershipTypes.createdAt,
        memberCount: count(memberProfiles.userId),
      })
      .from(membershipTypes)
      .leftJoin(memberProfiles, eq(memberProfiles.membershipTypeId, membershipTypes.id))
      .where(whereClause)
      .groupBy(membershipTypes.id)
      .orderBy(asc(membershipTypes.name))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialRows] = await db.batch([
    db.select({ total: count() }).from(membershipTypes).where(whereClause),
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
    items: rows.map((row) => ({ ...row, memberCount: Number(row.memberCount) })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getMembershipTypeAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const [rows, countRows] = await db.batch([
    db.select().from(membershipTypes).where(eq(membershipTypes.id, id)).limit(1),
    db
      .select({ total: count() })
      .from(memberProfiles)
      .where(eq(memberProfiles.membershipTypeId, id)),
  ]);
  const type = rows[0];
  if (!type) return null;
  return { ...type, memberCount: Number(countRows[0]?.total ?? 0) };
}

export async function createMembershipTypeAdmin(
  env: PlatformEnv,
  input: { name: string; permissionProfile: PermissionProfile },
): Promise<{ ok: true; id: string } | { ok: false; code: "duplicate_name" }> {
  const db = createDb(env.DB);
  const name = input.name.trim();
  const existing = await db
    .select({ id: membershipTypes.id })
    .from(membershipTypes)
    .where(eq(membershipTypes.name, name))
    .limit(1);
  if (existing.length > 0) {
    return { ok: false, code: "duplicate_name" };
  }
  const id = crypto.randomUUID();
  try {
    await db.insert(membershipTypes).values({
      id,
      name,
      permissionProfile: input.permissionProfile,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_name" };
    }
    throw error;
  }
  return { ok: true, id };
}

export async function updateMembershipTypeAdmin(
  env: PlatformEnv,
  id: string,
  input: { name: string; permissionProfile: PermissionProfile },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "duplicate_name" }> {
  const db = createDb(env.DB);
  const name = input.name.trim();
  const duplicate = await db
    .select({ id: membershipTypes.id })
    .from(membershipTypes)
    .where(eq(membershipTypes.name, name))
    .limit(2);
  if (duplicate.some((row) => row.id !== id)) {
    return { ok: false, code: "duplicate_name" };
  }
  try {
    const updated = await db
      .update(membershipTypes)
      .set({ name, permissionProfile: input.permissionProfile })
      .where(eq(membershipTypes.id, id))
      .returning({ id: membershipTypes.id });
    return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_name" };
    }
    throw error;
  }
}

export async function deleteMembershipTypeAdmin(
  env: PlatformEnv,
  id: string,
): Promise<
  | { ok: true }
  | { ok: false; code: "in_use"; memberCount: number }
  | { ok: false; code: "not_found" }
> {
  const db = createDb(env.DB);
  try {
    const deleted = await db
      .delete(membershipTypes)
      .where(
        and(
          eq(membershipTypes.id, id),
          sql`NOT EXISTS (SELECT 1 FROM ${memberProfiles} WHERE ${memberProfiles.membershipTypeId} = ${membershipTypes.id})`,
        ),
      )
      .returning({ id: membershipTypes.id });
    if (deleted.length > 0) {
      return { ok: true };
    }
  } catch (error) {
    if (!isForeignKeyConstraintError(error)) {
      throw error;
    }
  }
  const [membersUsing, existing] = await db.batch([
    db
      .select({ total: count() })
      .from(memberProfiles)
      .where(eq(memberProfiles.membershipTypeId, id)),
    db
      .select({ id: membershipTypes.id })
      .from(membershipTypes)
      .where(eq(membershipTypes.id, id))
      .limit(1),
  ]);
  const memberCount = Number(membersUsing[0]?.total ?? 0);
  if (memberCount > 0) {
    return { ok: false, code: "in_use", memberCount };
  }
  return existing.length > 0
    ? { ok: false, code: "in_use", memberCount: 1 }
    : { ok: false, code: "not_found" };
}

export async function listSubscriptionsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [plans, counts] = await db.batch([
    db.select().from(subscriptions).orderBy(asc(subscriptions.name)),
    db
      .select({ subscriptionId: subscriptionPayments.subscriptionId, total: count() })
      .from(subscriptionPayments)
      .groupBy(subscriptionPayments.subscriptionId),
  ]);
  const countMap = new Map(counts.map((row) => [row.subscriptionId, Number(row.total)]));
  return plans.map((plan) => ({
    ...plan,
    paymentCount: countMap.get(plan.id) ?? 0,
  }));
}

export type SubscriptionAdminListParams = {
  query?: string;
  expiry?: "all" | "expiring" | "lifetime";
  page?: number;
  pageSize?: number;
};

export async function listSubscriptionsAdminPage(
  env: PlatformEnv,
  params: SubscriptionAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    conditions.push(sql`LOWER(${subscriptions.name}) LIKE ${`%${needle}%`}`);
  }
  if (params.expiry === "expiring") {
    conditions.push(eq(subscriptions.doesExpire, true));
  } else if (params.expiry === "lifetime") {
    conditions.push(eq(subscriptions.doesExpire, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: subscriptions.id,
        legacyId: subscriptions.legacyId,
        name: subscriptions.name,
        priceCents: subscriptions.priceCents,
        doesExpire: subscriptions.doesExpire,
        renewalScale: subscriptions.renewalScale,
        renewalPeriod: subscriptions.renewalPeriod,
        paymentCount: count(subscriptionPayments.id),
      })
      .from(subscriptions)
      .leftJoin(subscriptionPayments, eq(subscriptionPayments.subscriptionId, subscriptions.id))
      .where(whereClause)
      .groupBy(subscriptions.id)
      .orderBy(asc(subscriptions.name))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialRows] = await db.batch([
    db.select({ total: count() }).from(subscriptions).where(whereClause),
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
    items: rows.map((row) => ({ ...row, paymentCount: Number(row.paymentCount) })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getSubscriptionAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const [rows, countRows] = await db.batch([
    db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1),
    db
      .select({ total: count() })
      .from(subscriptionPayments)
      .where(eq(subscriptionPayments.subscriptionId, id)),
  ]);
  const plan = rows[0];
  if (!plan) return null;
  return { ...plan, paymentCount: Number(countRows[0]?.total ?? 0) };
}

export async function createSubscriptionAdmin(
  env: PlatformEnv,
  input: {
    name: string;
    priceCents: number;
    doesExpire: boolean;
    renewalScale: "year" | "month" | "day" | null;
    renewalPeriod: number | null;
  },
) {
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  await db.insert(subscriptions).values({
    id,
    name: input.name.trim(),
    priceCents: input.priceCents,
    doesExpire: input.doesExpire,
    renewalScale: input.doesExpire ? input.renewalScale : null,
    renewalPeriod: input.doesExpire ? input.renewalPeriod : null,
  });
  return { ok: true as const, id };
}

export async function updateSubscriptionAdmin(
  env: PlatformEnv,
  id: string,
  input: {
    name: string;
    priceCents: number;
    doesExpire: boolean;
    renewalScale: "year" | "month" | "day" | null;
    renewalPeriod: number | null;
  },
) {
  const db = createDb(env.DB);
  const updated = await db
    .update(subscriptions)
    .set({
      name: input.name.trim(),
      priceCents: input.priceCents,
      doesExpire: input.doesExpire,
      renewalScale: input.doesExpire ? input.renewalScale : null,
      renewalPeriod: input.doesExpire ? input.renewalPeriod : null,
    })
    .where(eq(subscriptions.id, id))
    .returning({ id: subscriptions.id });
  return updated.length > 0 ? { ok: true as const } : { ok: false as const };
}

export async function deleteSubscriptionAdmin(
  env: PlatformEnv,
  id: string,
): Promise<
  | { ok: true }
  | { ok: false; code: "in_use"; paymentCount: number }
  | { ok: false; code: "not_found" }
> {
  const db = createDb(env.DB);
  try {
    const deleted = await db
      .delete(subscriptions)
      .where(
        and(
          eq(subscriptions.id, id),
          sql`NOT EXISTS (SELECT 1 FROM ${subscriptionPayments} WHERE ${subscriptionPayments.subscriptionId} = ${subscriptions.id})`,
        ),
      )
      .returning({ id: subscriptions.id });
    if (deleted.length > 0) {
      return { ok: true };
    }
  } catch (error) {
    if (!isForeignKeyConstraintError(error)) {
      throw error;
    }
  }
  const [paymentsUsing, existing] = await db.batch([
    db
      .select({ total: count() })
      .from(subscriptionPayments)
      .where(eq(subscriptionPayments.subscriptionId, id)),
    db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(eq(subscriptions.id, id))
      .limit(1),
  ]);
  const paymentCount = Number(paymentsUsing[0]?.total ?? 0);
  if (paymentCount > 0) {
    return { ok: false, code: "in_use", paymentCount };
  }
  return existing.length > 0
    ? { ok: false, code: "in_use", paymentCount: 1 }
    : { ok: false, code: "not_found" };
}

export async function listSubscriptionPaymentsAdmin(env: PlatformEnv, limit = 200) {
  const db = createDb(env.DB);
  return db
    .select({
      id: subscriptionPayments.id,
      userId: subscriptionPayments.userId,
      memberName: user.name,
      memberEmail: user.email,
      memberUsername: user.username,
      subscriptionId: subscriptionPayments.subscriptionId,
      subscriptionName: subscriptions.name,
      priceCents: subscriptions.priceCents,
      datePaid: subscriptionPayments.datePaid,
      dateExpires: subscriptionPayments.dateExpires,
      amountPaidCents: subscriptionPayments.amountPaidCents,
      createdAt: subscriptionPayments.createdAt,
    })
    .from(subscriptionPayments)
    .innerJoin(user, eq(user.id, subscriptionPayments.userId))
    .innerJoin(subscriptions, eq(subscriptions.id, subscriptionPayments.subscriptionId))
    .orderBy(desc(subscriptionPayments.datePaid))
    .limit(limit);
}

export type SubscriptionPaymentAdminListParams = {
  query?: string;
  status?: "all" | "active" | "expired";
  page?: number;
  pageSize?: number;
  lifetimeOnly?: boolean;
};

const PAYMENT_ADMIN_FIELDS = {
  id: subscriptionPayments.id,
  userId: subscriptionPayments.userId,
  memberName: user.name,
  memberEmail: user.email,
  memberUsername: user.username,
  subscriptionId: subscriptionPayments.subscriptionId,
  subscriptionName: sql<string>`${subscriptions.name}`.as("subscription_name"),
  priceCents: subscriptions.priceCents,
  doesExpire: subscriptions.doesExpire,
  renewalScale: subscriptions.renewalScale,
  renewalPeriod: subscriptions.renewalPeriod,
  datePaid: subscriptionPayments.datePaid,
  dateExpires: subscriptionPayments.dateExpires,
  amountPaidCents: subscriptionPayments.amountPaidCents,
  createdAt: subscriptionPayments.createdAt,
};

export async function listSubscriptionPaymentsAdminPage(
  env: PlatformEnv,
  params: SubscriptionPaymentAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const nowMs = Date.now();
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${user.name}) LIKE ${pattern} OR LOWER(${user.email}) LIKE ${pattern} OR LOWER(COALESCE(${user.username}, '')) LIKE ${pattern} OR LOWER(${subscriptions.name}) LIKE ${pattern})`,
    );
  }
  if (params.status === "active") {
    conditions.push(
      sql`(${subscriptionPayments.dateExpires} IS NULL OR ${subscriptionPayments.dateExpires} >= ${nowMs})`,
    );
  } else if (params.status === "expired") {
    conditions.push(
      sql`(${subscriptionPayments.dateExpires} IS NOT NULL AND ${subscriptionPayments.dateExpires} < ${nowMs})`,
    );
  }
  if (params.lifetimeOnly) {
    conditions.push(eq(membershipTypes.name, LIFETIME_MEMBERSHIP_TYPE_NAME));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const userJoin = eq(user.id, subscriptionPayments.userId);
  const subscriptionJoin = eq(subscriptions.id, subscriptionPayments.subscriptionId);
  const buildRowsQuery = (offset: number) => {
    const base = db
      .select(PAYMENT_ADMIN_FIELDS)
      .from(subscriptionPayments)
      .innerJoin(user, userJoin)
      .innerJoin(subscriptions, subscriptionJoin);
    const scoped = params.lifetimeOnly
      ? base
          .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
          .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      : base;
    return scoped
      .where(whereClause)
      .orderBy(desc(subscriptionPayments.datePaid), asc(subscriptionPayments.id))
      .limit(pageSize)
      .offset(offset);
  };
  const countBase = db
    .select({ total: count() })
    .from(subscriptionPayments)
    .innerJoin(user, userJoin)
    .innerJoin(subscriptions, subscriptionJoin);
  const countQuery = params.lifetimeOnly
    ? countBase
        .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
        .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
        .where(whereClause)
    : countBase.where(whereClause);
  const [countRows, initialRows] = await db.batch([
    countQuery,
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
    items: rows.map((row) => ({
      ...row,
      isActive: row.dateExpires === null || row.dateExpires.getTime() >= nowMs,
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getSubscriptionPaymentAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const rows = await db
    .select(PAYMENT_ADMIN_FIELDS)
    .from(subscriptionPayments)
    .innerJoin(user, eq(user.id, subscriptionPayments.userId))
    .innerJoin(subscriptions, eq(subscriptions.id, subscriptionPayments.subscriptionId))
    .where(eq(subscriptionPayments.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    isActive: row.dateExpires === null || row.dateExpires.getTime() >= Date.now(),
  };
}

export async function createSubscriptionPaymentAdmin(
  env: PlatformEnv,
  input: {
    userId: string;
    subscriptionId: string;
    datePaid: Date;
    dateExpires: Date | null;
    amountPaidCents: number | null;
  },
) {
  if (input.dateExpires && input.dateExpires.getTime() < input.datePaid.getTime()) {
    throw new SubscriptionPaymentInputError(
      "invalid_date_range",
      "Expiry date must be on or after the payment date.",
    );
  }
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  try {
    await db.insert(subscriptionPayments).values({
      id,
      userId: input.userId,
      subscriptionId: input.subscriptionId,
      datePaid: input.datePaid,
      dateExpires: input.dateExpires,
      amountPaidCents: input.amountPaidCents,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      throw new SubscriptionPaymentInputError(
        "invalid_reference",
        "Referenced member or subscription plan does not exist.",
      );
    }
    throw error;
  }
  return { ok: true as const, id };
}

export async function updateSubscriptionPaymentAdmin(
  env: PlatformEnv,
  id: string,
  input: { datePaid: Date; dateExpires: Date | null; amountPaidCents: number | null },
) {
  if (input.dateExpires && input.dateExpires.getTime() < input.datePaid.getTime()) {
    return { ok: false as const, code: "invalid_date_range" as const };
  }
  const db = createDb(env.DB);
  const updated = await db
    .update(subscriptionPayments)
    .set({
      datePaid: input.datePaid,
      dateExpires: input.dateExpires,
      amountPaidCents: input.amountPaidCents,
    })
    .where(eq(subscriptionPayments.id, id))
    .returning({ id: subscriptionPayments.id });
  return updated.length > 0
    ? { ok: true as const }
    : { ok: false as const, code: "not_found" as const };
}

export async function deleteSubscriptionPaymentAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(subscriptionPayments)
    .where(eq(subscriptionPayments.id, id))
    .returning({ id: subscriptionPayments.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}

export async function getSubscriptionPaymentOwnerUserId(
  env: PlatformEnv,
  id: string,
): Promise<string | null> {
  const db = createDb(env.DB);
  const rows = await db
    .select({ userId: subscriptionPayments.userId })
    .from(subscriptionPayments)
    .where(eq(subscriptionPayments.id, id))
    .limit(1);
  return rows[0]?.userId ?? null;
}

export async function listPaymentFormOptionsAdmin(
  env: PlatformEnv,
  options?: { lifetimeOnly?: boolean },
) {
  const db = createDb(env.DB);
  const memberBase = db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
    })
    .from(user);
  const membersQuery = options?.lifetimeOnly
    ? memberBase
        .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
        .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
        .where(and(ne(user.email, ""), eq(membershipTypes.name, LIFETIME_MEMBERSHIP_TYPE_NAME)))
        .orderBy(asc(user.name))
        .limit(500)
    : memberBase.where(ne(user.email, "")).orderBy(asc(user.name)).limit(500);
  const [members, plans] = await db.batch([
    membersQuery,
    db.select().from(subscriptions).orderBy(asc(subscriptions.name)),
  ]);
  return { members, subscriptions: plans };
}
