import { PermissionProfileSchema } from "@associations/schema";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { ForbiddenError, requirePermission } from "@/platform/auth/session";
import { getEnv, type PlatformEnv } from "@/platform/env";
import {
  type AuthActor,
  canActorAccessMemberByScope,
  isLifetimeScopedActor,
} from "@/platform/permissions";
import { getMemberMembershipTypeName } from "@/platform/permissions/service";
import {
  createMembershipTypeAdmin,
  createSubscriptionAdmin,
  createSubscriptionPaymentAdmin,
  deleteMembershipTypeAdmin,
  deleteSubscriptionAdmin,
  deleteSubscriptionPaymentAdmin,
  getMembershipTypeAdmin,
  getSubscriptionAdmin,
  getSubscriptionPaymentAdmin,
  getSubscriptionPaymentOwnerUserId,
  listMembershipTypesAdminPage,
  listPaymentFormOptionsAdmin,
  listSubscriptionPaymentsAdminPage,
  listSubscriptionsAdminPage,
  SubscriptionPaymentInputError,
  updateMembershipTypeAdmin,
  updateSubscriptionAdmin,
  updateSubscriptionPaymentAdmin,
} from "./products-service";

async function assertActorCanAccessPaymentMember(
  env: PlatformEnv,
  actor: AuthActor,
  userId: string,
): Promise<void> {
  if (!isLifetimeScopedActor(actor)) {
    return;
  }
  const target = await getMemberMembershipTypeName(env, userId);
  if (target.exists && !canActorAccessMemberByScope(actor, target.membershipTypeName)) {
    throw new ForbiddenError("Lifetime member scope required.");
  }
}

const MembershipTypeAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  profile: z.union([z.literal("all"), PermissionProfileSchema]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listMembershipTypesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => MembershipTypeAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.membership_type.view");
    return listMembershipTypesAdminPage(env, data);
  });

export const getMembershipTypeAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.membership_type.view");
    return getMembershipTypeAdmin(env, data.id);
  });

export const createMembershipTypeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(120),
        permissionProfile: PermissionProfileSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.membership_type.add");
    return createMembershipTypeAdmin(env, data);
  });

export const updateMembershipTypeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        name: z.string().trim().min(1).max(120),
        permissionProfile: PermissionProfileSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.membership_type.change");
    return updateMembershipTypeAdmin(env, data.id, {
      name: data.name,
      permissionProfile: data.permissionProfile,
    });
  });

export const deleteMembershipTypeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.membership_type.delete");
    return deleteMembershipTypeAdmin(env, data.id);
  });

const SubscriptionInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  priceCents: z.number().int().min(0).max(10_000_000),
  doesExpire: z.boolean().default(true),
  renewalScale: z.enum(["year", "month", "day"]).nullable().default("year"),
  renewalPeriod: z.number().int().min(1).max(100).nullable().default(1),
});

const SubscriptionAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  expiry: z.enum(["all", "expiring", "lifetime"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listSubscriptionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => SubscriptionAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.subscription.view");
    return listSubscriptionsAdminPage(env, data);
  });

export const getSubscriptionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.subscription.view");
    return getSubscriptionAdmin(env, data.id);
  });

export const createSubscriptionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => SubscriptionInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.subscription.add");
    return createSubscriptionAdmin(env, data);
  });

export const updateSubscriptionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    SubscriptionInputSchema.extend({ id: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.subscription.change");
    const { id, ...rest } = data;
    return updateSubscriptionAdmin(env, id, rest);
  });

export const deleteSubscriptionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "members.subscription.delete");
    return deleteSubscriptionAdmin(env, data.id);
  });

const SubscriptionPaymentAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "active", "expired"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listSubscriptionPaymentsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => SubscriptionPaymentAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.payment.view");
    return listSubscriptionPaymentsAdminPage(env, {
      ...data,
      lifetimeOnly: isLifetimeScopedActor(actor),
    });
  });

export const getSubscriptionPaymentAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.payment.view");
    const detail = await getSubscriptionPaymentAdmin(env, data.id);
    if (!detail) return null;
    await assertActorCanAccessPaymentMember(env, actor, detail.userId);
    return detail;
  });

export const listPaymentFormOptionsAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const { actor } = await requirePermission(env, getRequestHeaders(), "members.payment.add");
  return listPaymentFormOptionsAdmin(env, {
    lifetimeOnly: isLifetimeScopedActor(actor),
  });
});

export const createSubscriptionPaymentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        userId: z.string().min(1),
        subscriptionId: z.string().min(1),
        datePaid: z.string().datetime(),
        dateExpires: z.string().datetime().nullable(),
        amountPaidCents: z.number().int().min(0).max(1_000_000_000).nullable(),
      })
      .refine(
        (d) =>
          !d.dateExpires || new Date(d.dateExpires).getTime() >= new Date(d.datePaid).getTime(),
        {
          message: "Expiry date must be on or after the payment date.",
          path: ["dateExpires"],
        },
      )
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.payment.add");
    await assertActorCanAccessPaymentMember(env, actor, data.userId);
    try {
      return await createSubscriptionPaymentAdmin(env, {
        userId: data.userId,
        subscriptionId: data.subscriptionId,
        datePaid: new Date(data.datePaid),
        dateExpires: data.dateExpires ? new Date(data.dateExpires) : null,
        amountPaidCents: data.amountPaidCents,
      });
    } catch (error) {
      if (error instanceof SubscriptionPaymentInputError) {
        return { ok: false as const, code: error.code };
      }
      throw error;
    }
  });

export const updateSubscriptionPaymentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        datePaid: z.string().datetime(),
        dateExpires: z.string().datetime().nullable(),
        amountPaidCents: z.number().int().min(0).max(1_000_000_000).nullable(),
      })
      .refine(
        (d) =>
          !d.dateExpires || new Date(d.dateExpires).getTime() >= new Date(d.datePaid).getTime(),
        {
          message: "Expiry date must be on or after the payment date.",
          path: ["dateExpires"],
        },
      )
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.payment.change");
    if (isLifetimeScopedActor(actor)) {
      const ownerUserId = await getSubscriptionPaymentOwnerUserId(env, data.id);
      if (ownerUserId) {
        await assertActorCanAccessPaymentMember(env, actor, ownerUserId);
      }
    }
    return updateSubscriptionPaymentAdmin(env, data.id, {
      datePaid: new Date(data.datePaid),
      dateExpires: data.dateExpires ? new Date(data.dateExpires) : null,
      amountPaidCents: data.amountPaidCents,
    });
  });

export const deleteSubscriptionPaymentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.payment.delete");
    if (isLifetimeScopedActor(actor)) {
      const ownerUserId = await getSubscriptionPaymentOwnerUserId(env, data.id);
      if (ownerUserId) {
        await assertActorCanAccessPaymentMember(env, actor, ownerUserId);
      }
    }
    return deleteSubscriptionPaymentAdmin(env, data.id);
  });
