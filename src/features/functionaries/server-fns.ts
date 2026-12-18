import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import {
  ForbiddenError,
  getCurrentActor,
  requireAnyPermission,
  requirePermission,
  UnauthorizedError,
} from "@/platform/auth/session";
import { PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { hasPermission } from "@/platform/permissions";
import {
  addFunctionaryAssignmentAdmin,
  addOwnFunctionary,
  createFunctionaryRoleAdmin,
  deleteFunctionaryAssignmentAdmin,
  deleteFunctionaryRoleAdmin,
  deleteOwnFunctionary,
  getFunctionaryRoleAdmin,
  getOwnFunctionaries,
  listFunctionaryAssignmentOptionsAdmin,
  listFunctionaryAssignmentsAdminPage,
  listFunctionaryRolesAdminPage,
  listMemberFunctionaryHistory,
  listPublicFunctionaries,
  updateFunctionaryAssignmentAdmin,
  updateFunctionaryRoleAdmin,
} from "./service";
import { MemberAssignmentSchema } from "./validation";

const FunctionaryQuerySchema = z.object({
  year: z.union([z.number().int(), z.literal("all")]).optional(),
  roleId: z.string().optional(),
});

export const listPublicFunctionariesFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => FunctionaryQuerySchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.functionaries) {
      return { enabled: false as const };
    }
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    const result = await listPublicFunctionaries(env, {
      requestedYear: typeof data.year === "number" ? data.year : undefined,
      allYears: data.year === "all",
      requestedRoleId: data.roleId,
      isAuthenticated: Boolean(current),
    });
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.functionaries],
    });
    return { enabled: true as const, ...result };
  });

const FunctionaryRoleAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  section: z.enum(["all", "board", "tutor", "other"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listFunctionaryRolesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => FunctionaryRoleAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.role.view");
    return listFunctionaryRolesAdminPage(env, data);
  });

export const getFunctionaryRoleAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.role.view");
    return getFunctionaryRoleAdmin(env, data.id);
  });

const FunctionaryAssignmentAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  roleId: z.string().min(1).optional(),
  year: z.number().int().min(1900).max(3000).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listFunctionaryAssignmentsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => FunctionaryAssignmentAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "functionaries.assignment.view",
    );
    return listFunctionaryAssignmentsAdminPage(env, {
      ...data,
      includeMemberEmail: hasPermission(actor, "members.member.view"),
    });
  });

const FunctionaryAssignmentOptionsSchema = z.object({
  includeMembers: z.boolean().optional(),
  includeRolesAndYears: z.boolean().optional(),
});

export const listFunctionaryAssignmentOptionsAdminFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => FunctionaryAssignmentOptionsSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "functionaries.role.view",
      "functionaries.assignment.view",
      "functionaries.assignment.add",
    ]);
    return listFunctionaryAssignmentOptionsAdmin(env, {
      includeMembers: (data.includeMembers ?? true) && hasPermission(actor, "members.member.view"),
      includeRolesAndYears: data.includeRolesAndYears ?? true,
    });
  });

export const createFunctionaryRoleAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        titleSv: z.string().trim().min(1).max(160),
        titleEn: z.string().trim().max(160).optional(),
        titleFi: z.string().trim().max(160).optional(),
        isBoard: z.boolean().default(false),
        isTutor: z.boolean().default(false),
        sortOrder: z.number().int().min(0).max(10_000).default(0),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.role.add");
    return createFunctionaryRoleAdmin(env, data);
  });

export const updateFunctionaryRoleAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        titleSv: z.string().trim().min(1).max(160).optional(),
        titleEn: z.string().trim().max(160).optional(),
        titleFi: z.string().trim().max(160).optional(),
        isBoard: z.boolean().optional(),
        isTutor: z.boolean().optional(),
        sortOrder: z.number().int().min(0).max(10_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.role.change");
    const { id, ...patch } = data;
    return updateFunctionaryRoleAdmin(env, id, patch);
  });

export const deleteFunctionaryRoleAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.role.delete");
    return deleteFunctionaryRoleAdmin(env, data.id);
  });

export const addFunctionaryAssignmentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        roleId: z.string().min(1),
        userId: z.string().min(1).nullable().optional(),
        displayName: z.string().trim().min(1).max(160),
        year: z.number().int().min(1900).max(3000),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.assignment.add");
    return addFunctionaryAssignmentAdmin(env, data);
  });

export const updateFunctionaryAssignmentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        roleId: z.string().min(1),
        userId: z.string().min(1).nullable().optional(),
        displayName: z.string().trim().min(1).max(160),
        year: z.number().int().min(1900).max(3000),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.assignment.add");
    const { id, ...rest } = data;
    return updateFunctionaryAssignmentAdmin(env, id, rest);
  });

export const deleteFunctionaryAssignmentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.assignment.delete");
    return deleteFunctionaryAssignmentAdmin(env, data.id);
  });

export const listMemberFunctionaryHistoryFn = createServerFn({ method: "GET" })
  .validator((userId: string) => z.string().min(1).parse(userId))
  .handler(async ({ data: userId }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "functionaries.assignment.view");
    return listMemberFunctionaryHistory(env, userId);
  });

async function functionaryMember() {
  const env = getEnv();
  const current = await getCurrentActor(env, getRequestHeaders());
  if (!current) throw new UnauthorizedError();
  if (!getAssociationConfig(env).features.functionaries) throw new ForbiddenError();
  return { env, userId: current.actor.id };
}

export const getOwnFunctionariesFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  if (!getAssociationConfig(env).features.functionaries) return { status: "disabled" as const };
  const current = await getCurrentActor(env, getRequestHeaders());
  if (!current) return { status: "login" as const };
  return { status: "ok" as const, ...(await getOwnFunctionaries(env, current.actor.id)) };
});
export const addOwnFunctionaryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => MemberAssignmentSchema.parse(input))
  .handler(async ({ data }) => {
    const { env, userId } = await functionaryMember();
    const rateLimit = await consumeD1RateLimit(env, {
      key: `functionary-self-add:${userId}`,
      limit: 20,
      windowSeconds: 300,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    return addOwnFunctionary(env, userId, data);
  });
export const deleteOwnFunctionaryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.string().min(1).parse(input))
  .handler(async ({ data }) => {
    const { env, userId } = await functionaryMember();
    return deleteOwnFunctionary(env, userId, data);
  });
