import { PermissionProfileSchema } from "@associations/schema";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { ForbiddenError } from "@/platform/auth/session";
import { AdminIdSchema, AdminListPageSchema } from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  type AuthActor,
  canActorAccessMemberByScope,
  getRestrictedMembershipTypeName,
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
  const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(env));
  const target = await getMemberMembershipTypeName(env, userId);
  if (
    target.exists &&
    !canActorAccessMemberByScope(actor, target.membershipTypeName, restrictedType)
  ) {
    throw new ForbiddenError("Lifetime member scope required.");
  }
}

const MembershipTypeAdminListSchema = AdminListPageSchema.extend({
  profile: z.union([z.literal("all"), PermissionProfileSchema]).optional(),
});

export const listMembershipTypesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => MembershipTypeAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("members.membership_type.view", ({ env, data }) =>
      listMembershipTypesAdminPage(env, data),
    ),
  );

export const getMembershipTypeAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("members.membership_type.view", ({ env, data }) =>
      getMembershipTypeAdmin(env, data.id),
    ),
  );

export const createMembershipTypeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(120),
        permissionProfile: PermissionProfileSchema,
      })
      .parse(input),
  )
  .handler(
    adminHandler("members.membership_type.add", ({ env, data }) =>
      createMembershipTypeAdmin(env, data),
    ),
  );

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
  .handler(
    adminHandler("members.membership_type.change", ({ env, data }) =>
      updateMembershipTypeAdmin(env, data.id, {
        name: data.name,
        permissionProfile: data.permissionProfile,
      }),
    ),
  );

export const deleteMembershipTypeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("members.membership_type.delete", ({ env, data }) =>
      deleteMembershipTypeAdmin(env, data.id),
    ),
  );

const SubscriptionInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  priceCents: z.number().int().min(0).max(10_000_000),
  doesExpire: z.boolean().default(true),
  renewalScale: z.enum(["year", "month", "day"]).nullable().default("year"),
  renewalPeriod: z.number().int().min(1).max(100).nullable().default(1),
});

const SubscriptionAdminListSchema = AdminListPageSchema.extend({
  expiry: z.enum(["all", "expiring", "lifetime"]).optional(),
});

export const listSubscriptionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => SubscriptionAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("members.subscription.view", ({ env, data }) =>
      listSubscriptionsAdminPage(env, data),
    ),
  );

export const getSubscriptionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("members.subscription.view", ({ env, data }) =>
      getSubscriptionAdmin(env, data.id),
    ),
  );

export const createSubscriptionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => SubscriptionInputSchema.parse(input))
  .handler(
    adminHandler("members.subscription.add", ({ env, data }) => createSubscriptionAdmin(env, data)),
  );

export const updateSubscriptionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    SubscriptionInputSchema.extend({ id: z.string().min(1) }).parse(input),
  )
  .handler(
    adminHandler("members.subscription.change", ({ env, data }) => {
      const { id, ...rest } = data;
      return updateSubscriptionAdmin(env, id, rest);
    }),
  );

export const deleteSubscriptionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("members.subscription.delete", ({ env, data }) =>
      deleteSubscriptionAdmin(env, data.id),
    ),
  );

const SubscriptionPaymentAdminListSchema = AdminListPageSchema.extend({
  status: z.enum(["all", "active", "expired"]).optional(),
});

export const listSubscriptionPaymentsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => SubscriptionPaymentAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("members.payment.view", ({ env, actor, data }) =>
      listSubscriptionPaymentsAdminPage(env, {
        ...data,
        lifetimeOnly: isLifetimeScopedActor(actor),
      }),
    ),
  );

export const getSubscriptionPaymentAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("members.payment.view", async ({ env, actor, data }) => {
      const detail = await getSubscriptionPaymentAdmin(env, data.id);
      if (!detail) return null;
      await assertActorCanAccessPaymentMember(env, actor, detail.userId);
      return detail;
    }),
  );

export const listPaymentFormOptionsAdminFn = createServerFn({ method: "GET" }).handler(
  adminHandler("members.payment.add", ({ env, actor }) =>
    listPaymentFormOptionsAdmin(env, {
      lifetimeOnly: isLifetimeScopedActor(actor),
    }),
  ),
);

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
  .handler(
    adminHandler("members.payment.add", async ({ env, actor, data }) => {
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
    }),
  );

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
  .handler(
    adminHandler("members.payment.change", async ({ env, actor, data }) => {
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
    }),
  );

export const deleteSubscriptionPaymentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("members.payment.delete", async ({ env, actor, data }) => {
      if (isLifetimeScopedActor(actor)) {
        const ownerUserId = await getSubscriptionPaymentOwnerUserId(env, data.id);
        if (ownerUserId) {
          await assertActorCanAccessPaymentMember(env, actor, ownerUserId);
        }
      }
      return deleteSubscriptionPaymentAdmin(env, data.id);
    }),
  );
