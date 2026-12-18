import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { createAuth } from "@/platform/auth";
import { deletePasskeyAccountForUser, unlinkGithubAccount } from "@/platform/auth/passkey";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { account } from "@/platform/auth/schema";
import {
  ForbiddenError,
  getCurrentActor,
  requirePermission,
  UnauthorizedError,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import {
  canActorAccessMemberByScope,
  hasAdminAccess,
  hasPermission,
  isLifetimeScopedActor,
} from "@/platform/permissions";
import {
  assertActorCanAssignGroupByName,
  assertActorDominatesTargetMember,
  assertActorDominatesTargetMembers,
  PermissionGuardError,
} from "@/platform/permissions/service";
import { verifyTurnstile } from "@/platform/security/turnstile";
import { confirmOwnEmailChange, requestOwnEmailChange } from "./email-change";
import {
  anonymizeGdprDataByEmail,
  bulkDisableMembersTwoFactorAdmin,
  bulkSetMemberStaffGroup,
  bulkSetMembersActive,
  createAdminMember,
  disableMemberTwoFactorAdmin,
  eraseGdprDataByEmailAdmin,
  eraseMemberGdprAdmin,
  exportGdprDataByEmailAdmin,
  exportMemberGdprAdmin,
  getAdminMemberAccessSummaries,
  getAdminMemberDetail,
  getMemberProfileByUserId,
  getMemberTwoFactorSummaryAdmin,
  getSignupOptions,
  listMemberAdminOptions,
  registerPublicMember,
  searchAdminMembers,
  setAdminMemberPassword,
  updateAdminMember,
  updateMemberProfile,
} from "./service";
import { MemberSignupSchema, RealEmailSchema, UsernameSchema } from "./validation";

const AdminMemberSearchSchema = z.object({
  query: z.string().trim().max(150).optional(),
  status: z.enum(["all", "active", "pending"]).optional(),
  membershipTypeName: z.string().trim().max(120).optional(),
  groupName: z.string().trim().max(120).optional(),
  yearOfAdmission: z.number().int().min(1900).max(3000).optional(),
  twoFactor: z.enum(["all", "enabled", "disabled"]).optional(),
  joined: z.enum(["any", "30d", "year"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const searchAdminMembersFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AdminMemberSearchSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requirePermission(env, headers, "members.member.view");
    return searchAdminMembers(env, {
      ...data,
      lifetimeOnly: isLifetimeScopedActor(actor),
    });
  });

export const getSignupOptionsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  assertFeatureEnabled(getAssociationConfig(env), "membersSignup");
  return getSignupOptions(env);
});

export const signupMemberFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => MemberSignupSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.membersSignup) {
      return { ok: false as const, code: "signup_disabled" as const };
    }
    const clientIp = getRequestHeaders().get("cf-connecting-ip");
    const rateLimitKey = `member-signup:${clientIp?.trim().toLowerCase() || "unknown"}`;
    const rateLimit = await consumeD1RateLimit(env, {
      key: rateLimitKey,
      limit: 5,
      windowSeconds: 900,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const captcha = await verifyTurnstile(env, data.turnstileToken, clientIp);
    if (!captcha.ok) {
      return { ok: false as const, code: "captcha_failed" as const };
    }
    return registerPublicMember(env, data);
  });

export const getOwnMemberProfileFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const headers = getRequestHeaders();
  const current = await getCurrentActor(env, headers);
  if (!current) {
    return null;
  }
  return getMemberProfileByUserId(env, current.actor.id);
});

const UpdateOwnProfileSchema = z.object({
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(50).default(""),
  address: z.string().trim().max(200).default(""),
  postalCode: z.string().trim().max(20).default(""),
  city: z.string().trim().max(120).default(""),
  country: z.string().trim().max(120).default("Finland"),
});

export const updateOwnMemberProfileFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => UpdateOwnProfileSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      throw new UnauthorizedError();
    }
    await updateMemberProfile(env, current.actor.id, data);
    return { ok: true as const };
  });

export const getSecurityOverviewFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const headers = getRequestHeaders();
  const current = await getCurrentActor(env, headers);
  if (!current) {
    throw new UnauthorizedError();
  }

  const association = getAssociationConfig(env);
  const db = createDb(env.DB);
  const [accounts, twoFactorSummary] = await Promise.all([
    db
      .select({ providerId: account.providerId, password: account.password })
      .from(account)
      .where(eq(account.userId, current.actor.id)),
    getMemberTwoFactorSummaryAdmin(env, current.actor.id),
  ]);

  return {
    email: current.summary.email,
    githubLinked: accounts.some((row) => row.providerId === "github"),
    hasPassword: accounts.some((row) => row.providerId === "credential" && Boolean(row.password)),
    githubAvailable: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
    passkeys: twoFactorSummary.passkeys,
    twoFactorEnabled: current.summary.twoFactorEnabled,
    backupCodeCount: twoFactorSummary.activeBackupCodeCount,
    staffMfaRequired:
      association.requireStaffMfa &&
      hasAdminAccess(current.actor) &&
      current.actor.staffMfaSatisfied === false,
  };
});

export const deletePasskeyFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.string().min(1).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      throw new UnauthorizedError();
    }

    return deletePasskeyAccountForUser(env, current.actor.id, data);
  });

export const unlinkGithubAccountFn = createServerFn({ method: "POST" }).handler(async () => {
  const env = getEnv();
  const headers = getRequestHeaders();
  const current = await getCurrentActor(env, headers);
  if (!current) {
    throw new UnauthorizedError();
  }
  return unlinkGithubAccount(env, current.actor.id);
});

export const changeOwnPasswordFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        currentPassword: z.string().min(1).max(200),
        newPassword: z.string().min(8).max(200),
        revokeOtherSessions: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      throw new UnauthorizedError();
    }
    const auth = createAuth(env);
    try {
      await auth.api.changePassword({
        body: {
          currentPassword: data.currentPassword,
          newPassword: data.newPassword,
          revokeOtherSessions: data.revokeOtherSessions,
        },
        headers,
      });
      return { ok: true as const };
    } catch {
      return { ok: false as const, code: "invalid_current_password" as const };
    }
  });

export const requestOwnEmailChangeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        newEmail: z.string().trim().min(3).max(254),
        currentPassword: z.string().max(200).optional(),
        locale: z.enum(["sv", "en", "fi"]).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      throw new UnauthorizedError();
    }
    return requestOwnEmailChange(env, {
      userId: current.actor.id,
      newEmail: data.newEmail,
      currentPassword: data.currentPassword,
      locale: data.locale,
    });
  });

export const confirmOwnEmailChangeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        token: z.string().trim().min(1).max(512),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    const clientIp =
      headers.get("cf-connecting-ip")?.trim() ||
      headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      null;
    return confirmOwnEmailChange(env, {
      token: data.token,
      signedInUserId: current?.actor.id ?? null,
      clientIp,
    });
  });

export const listMemberAdminOptionsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.view");
  const isLifetimeScoped = isLifetimeScopedActor(actor);
  return {
    ...(await listMemberAdminOptions(env)),
    canManageAccess: actor.isSuperuser,
    canGdprByEmail: actor.isSuperuser,
    canManageGroups: hasPermission(actor, "members.member.manage_groups"),
    canChangeMembers: hasPermission(actor, "members.member.change"),
    canAddMembers: hasPermission(actor, "members.member.add") && !isLifetimeScoped,
    canDisable2fa: hasPermission(actor, "members.member.disable_2fa"),
    isLifetimeScoped,
  };
});

export const getAdminMemberFn = createServerFn({ method: "GET" })
  .validator((memberId: string) => z.string().min(1).parse(memberId))
  .handler(async ({ data: memberId }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.view");
    const member = await getAdminMemberDetail(env, memberId);
    if (member && !canActorAccessMemberByScope(actor, member.membershipTypeName)) {
      throw new ForbiddenError("Lifetime member scope required.");
    }
    const db = createDb(env.DB);
    const [githubAccount, twoFactorSummary] = member
      ? await Promise.all([
          db
            .select({ id: account.id })
            .from(account)
            .where(and(eq(account.userId, memberId), eq(account.providerId, "github")))
            .limit(1),
          getMemberTwoFactorSummaryAdmin(env, memberId),
        ])
      : [[], null];
    return {
      member,
      twoFactorSummary,
      githubLinked: githubAccount.length > 0,
      githubAvailable: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
      canManageAccess: actor.isSuperuser,
      canManageGroups: hasPermission(actor, "members.member.manage_groups"),
      canDisable2fa: hasPermission(actor, "members.member.disable_2fa"),
      canGdprExport: hasPermission(actor, "members.member.gdpr_export"),
      canGdprErase: hasPermission(actor, "members.member.gdpr_erase"),
      isLifetimeScoped: isLifetimeScopedActor(actor),
    };
  });

export const createAdminMemberFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(200),
        email: z.string().trim().max(254).default(""),
        allowMissingEmail: z.boolean().default(false),
        username: UsernameSchema,
        password: z.string().min(8).max(200),
        firstName: z.string().trim().max(120).default(""),
        lastName: z.string().trim().max(120).default(""),
        membershipTypeId: z.string().min(1).nullable().default(null),
        isActive: z.boolean().default(true),
      })
      .superRefine((data, ctx) => {
        if (!data.allowMissingEmail) {
          const parsed = RealEmailSchema.safeParse(data.email);
          if (!parsed.success) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["email"],
              message: "A valid email address is required unless the no-email override is enabled.",
            });
          }
          return;
        }
        if (data.email.length > 0) {
          const parsed = RealEmailSchema.safeParse(data.email);
          if (!parsed.success) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["email"],
              message: "Enter a valid non-placeholder email address or leave email blank.",
            });
          }
        }
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.add");
    if (isLifetimeScopedActor(actor)) {
      throw new ForbiddenError("Lifetime member scope cannot add members.");
    }
    return createAdminMember(env, data);
  });

export const updateAdminMemberFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        memberId: z.string().min(1),
        name: z.string().trim().min(1).max(200),
        email: z.string().trim().max(254).default(""),
        allowMissingEmail: z.boolean().default(false),
        username: UsernameSchema,
        isActive: z.boolean(),
        membershipTypeId: z.string().min(1).nullable(),
        yearOfAdmission: z.number().int().min(1900).max(3000).nullable(),
        archiveAccessEligible: z.boolean(),
        firstName: z.string().trim().max(120).optional(),
        lastName: z.string().trim().max(120).optional(),
        phone: z.string().trim().max(50).optional(),
        address: z.string().trim().max(200).optional(),
        postalCode: z.string().trim().max(20).optional(),
        city: z.string().trim().max(120).optional(),
        country: z.string().trim().max(120).optional(),
      })
      .superRefine((data, ctx) => {
        if (!data.allowMissingEmail) {
          const parsed = RealEmailSchema.safeParse(data.email);
          if (!parsed.success) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["email"],
              message: "A valid email address is required unless the no-email override is enabled.",
            });
          }
          return;
        }
        if (data.email.length > 0 && !isPlaceholderEmail(data.email)) {
          const parsed = RealEmailSchema.safeParse(data.email);
          if (!parsed.success) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["email"],
              message: "Enter a valid email address or leave email blank with the override.",
            });
          }
        }
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.change");
    const target = await getAdminMemberDetail(env, data.memberId);
    if (!target) {
      return { ok: false as const, code: "not_found" as const };
    }
    if (!canActorAccessMemberByScope(actor, target.membershipTypeName)) {
      throw new ForbiddenError("Lifetime member scope required.");
    }
    if (isLifetimeScopedActor(actor) && data.membershipTypeId !== target.membershipTypeId) {
      throw new ForbiddenError("Lifetime member scope cannot change membership type.");
    }
    if (target.isSuperuser && !actor.isSuperuser) {
      return { ok: false as const, code: "forbidden" as const };
    }
    const { memberId, ...input } = data;
    let result: Awaited<ReturnType<typeof updateAdminMember>>;
    try {
      await assertActorDominatesTargetMember(env, actor, memberId);
      result = await updateAdminMember(env, memberId, input);
    } catch (error) {
      if (error instanceof PermissionGuardError) {
        return { ok: false as const, code: "forbidden" as const };
      }
      throw error;
    }

    return result;
  });

export const bulkSetMembersActiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        memberIds: z.array(z.string().min(1)).min(1).max(50),
        isActive: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.change");
    const targets = new Map(
      (await getAdminMemberAccessSummaries(env, data.memberIds)).map((target) => [
        target.id,
        target,
      ]),
    );
    for (const memberId of data.memberIds) {
      const target = targets.get(memberId);
      if (!target) continue;
      if (!canActorAccessMemberByScope(actor, target.membershipTypeName)) {
        throw new ForbiddenError("Lifetime member scope required.");
      }
      if (target.isSuperuser && !actor.isSuperuser) {
        throw new ForbiddenError("Only a superuser can modify a superuser account.");
      }
    }
    try {
      await assertActorDominatesTargetMembers(env, actor, data.memberIds);
    } catch (error) {
      if (error instanceof PermissionGuardError) {
        throw new ForbiddenError(error.message);
      }
      throw error;
    }
    return bulkSetMembersActive(env, data.memberIds, data.isActive);
  });

export const bulkSetMemberStaffGroupFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        memberIds: z.array(z.string().min(1)).min(1).max(50),
        group: z.string().min(1),
        enabled: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.manage_groups",
    );
    if (!actor.isSuperuser) {
      await assertActorCanAssignGroupByName(env, actor, data.group, {
        mode: data.enabled ? "add" : "remove",
      });
      const targets = new Map(
        (await getAdminMemberAccessSummaries(env, data.memberIds)).map((target) => [
          target.id,
          target,
        ]),
      );
      for (const memberId of data.memberIds) {
        const target = targets.get(memberId);
        if (!target) continue;
        if (target.isSuperuser) {
          throw new ForbiddenError("Only a superuser can modify a superuser's staff groups.");
        }
        if (
          isLifetimeScopedActor(actor) &&
          !canActorAccessMemberByScope(actor, target.membershipTypeName)
        ) {
          throw new ForbiddenError("Lifetime member scope required.");
        }
      }
    }
    return bulkSetMemberStaffGroup(env, data.memberIds, data.group, data.enabled, actor.id);
  });

export const disableMemberTwoFactorAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ memberId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.disable_2fa",
    );
    const target = await getAdminMemberDetail(env, data.memberId);
    if (target && !canActorAccessMemberByScope(actor, target.membershipTypeName)) {
      throw new ForbiddenError("Lifetime member scope required.");
    }
    if (target?.isSuperuser && !actor.isSuperuser) {
      throw new ForbiddenError("Only a superuser can disable 2FA for a superuser.");
    }
    try {
      await assertActorDominatesTargetMember(env, actor, data.memberId);
    } catch (error) {
      if (error instanceof PermissionGuardError) {
        throw new ForbiddenError(error.message);
      }
      throw error;
    }
    return disableMemberTwoFactorAdmin(env, actor.id, data.memberId);
  });

export const bulkDisableMembersTwoFactorAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        memberIds: z.array(z.string().min(1)).min(1).max(50),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.disable_2fa",
    );
    const targets = new Map(
      (await getAdminMemberAccessSummaries(env, data.memberIds)).map((target) => [
        target.id,
        target,
      ]),
    );
    for (const memberId of data.memberIds) {
      const target = targets.get(memberId);
      if (!target) continue;
      if (!canActorAccessMemberByScope(actor, target.membershipTypeName)) {
        throw new ForbiddenError("Lifetime member scope required.");
      }
      if (target.isSuperuser && !actor.isSuperuser) {
        throw new ForbiddenError("Only a superuser can disable 2FA for a superuser.");
      }
    }
    try {
      await assertActorDominatesTargetMembers(env, actor, data.memberIds);
    } catch (error) {
      if (error instanceof PermissionGuardError) {
        throw new ForbiddenError(error.message);
      }
      throw error;
    }
    return bulkDisableMembersTwoFactorAdmin(env, actor, data.memberIds);
  });

export const exportMemberGdprAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ memberId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.gdpr_export",
    );
    const target = await getAdminMemberDetail(env, data.memberId);
    if (!target) {
      return null;
    }
    if (!canActorAccessMemberByScope(actor, target.membershipTypeName)) {
      throw new ForbiddenError("Lifetime member scope required.");
    }
    return exportMemberGdprAdmin(env, actor.id, data.memberId, target.email);
  });

export const previewMemberGdprAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ memberId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.gdpr_erase",
    );
    const target = await getAdminMemberDetail(env, data.memberId);
    if (!target) {
      return { ok: false as const, code: "not_found" as const };
    }
    if (!canActorAccessMemberByScope(actor, target.membershipTypeName)) {
      throw new ForbiddenError("Lifetime member scope required.");
    }
    if (target.isSuperuser && !actor.isSuperuser) {
      throw new ForbiddenError("Only a superuser can erase a superuser account.");
    }
    try {
      await assertActorDominatesTargetMember(env, actor, data.memberId);
    } catch (error) {
      if (error instanceof PermissionGuardError) {
        throw new ForbiddenError(error.message);
      }
      throw error;
    }
    const preview = await anonymizeGdprDataByEmail(env, target.email, { dryRun: true });
    return { ok: true as const, preview };
  });

const GdprEmailInputSchema = z.object({
  email: z.string().trim().email().max(254),
});

export const previewGdprErasureByEmailAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => GdprEmailInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.gdpr_erase",
    );
    if (!actor.isSuperuser) {
      throw new ForbiddenError("Superuser access is required for GDPR lookup by email.");
    }
    return anonymizeGdprDataByEmail(env, data.email, { dryRun: true });
  });

export const exportGdprDataByEmailAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => GdprEmailInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.gdpr_export",
    );
    if (!actor.isSuperuser) {
      throw new ForbiddenError("Superuser access is required for GDPR lookup by email.");
    }
    return exportGdprDataByEmailAdmin(env, actor.id, data.email);
  });

export const eraseGdprDataByEmailAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => GdprEmailInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.gdpr_erase",
    );
    if (!actor.isSuperuser) {
      throw new ForbiddenError("Superuser access is required for GDPR lookup by email.");
    }
    return eraseGdprDataByEmailAdmin(env, actor.id, data.email);
  });

export const eraseMemberGdprAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ memberId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.gdpr_erase",
    );
    const target = await getAdminMemberDetail(env, data.memberId);
    if (!target) {
      return { ok: false as const, code: "not_found" as const };
    }
    if (!canActorAccessMemberByScope(actor, target.membershipTypeName)) {
      throw new ForbiddenError("Lifetime member scope required.");
    }
    if (target.isSuperuser && !actor.isSuperuser) {
      throw new ForbiddenError("Only a superuser can erase a superuser account.");
    }
    try {
      await assertActorDominatesTargetMember(env, actor, data.memberId);
    } catch (error) {
      if (error instanceof PermissionGuardError) {
        throw new ForbiddenError(error.message);
      }
      throw error;
    }
    return eraseMemberGdprAdmin(env, actor.id, data.memberId, target.email);
  });

export const setAdminMemberPasswordFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        memberId: z.string().min(1),
        newPassword: z.string().min(8).max(128),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.change");
    const target = await getAdminMemberDetail(env, data.memberId);
    if (!target) {
      return { ok: false as const, code: "not_found" as const };
    }
    if (!canActorAccessMemberByScope(actor, target.membershipTypeName)) {
      throw new ForbiddenError("Lifetime member scope required.");
    }
    if (target.isSuperuser && !actor.isSuperuser) {
      throw new ForbiddenError("Only a superuser can reset a superuser password.");
    }
    try {
      await assertActorDominatesTargetMember(env, actor, data.memberId);
    } catch (error) {
      if (error instanceof PermissionGuardError) {
        throw new ForbiddenError(error.message);
      }
      throw error;
    }
    return setAdminMemberPassword(env, actor.id, data.memberId, data.newPassword);
  });
