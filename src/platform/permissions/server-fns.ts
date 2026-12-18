import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { ForbiddenError, requirePermission } from "@/platform/auth/session";
import { getEnv, type PlatformEnv } from "@/platform/env";
import { isPermissionKey, type PermissionKey } from "./catalogue";
import { type AuthActor, canActorAccessMemberByScope, isLifetimeScopedActor } from "./index";
import {
  addMemberToGroup,
  createStaffGroup,
  deleteStaffGroup,
  getMemberEffectivePermissions,
  getMemberMembershipTypeName,
  getStaffGroupDetail,
  grantDirectPermission,
  listAdminAuditLogPage,
  listPermissionCataloguePage,
  listStaffGroups,
  listStaffGroupsPage,
  removeMemberFromGroup,
  revokeDirectPermission,
  searchGroupCandidateMembers,
  setMemberGroups,
  updateStaffGroup,
} from "./service";

async function assertActorCanAccessTargetMember(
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

const PermissionKeySchema = z
  .string()
  .refine((val): val is PermissionKey => isPermissionKey(val), "Unknown permission key");

export const listStaffGroupsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "system.group.view");
  return listStaffGroups(env);
});

const StaffGroupAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  kind: z.enum(["all", "system", "custom"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listStaffGroupsPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => StaffGroupAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "system.group.view");
    return listStaffGroupsPage(env, data);
  });

export const searchGroupCandidateMembersFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({
        groupId: z.string().min(1),
        query: z.string().trim().max(200).default(""),
        limit: z.number().int().min(1).max(25).optional(),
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
    return searchGroupCandidateMembers(env, data.groupId, data.query, data.limit, {
      lifetimeOnly: isLifetimeScopedActor(actor),
    });
  });

export const getStaffGroupFn = createServerFn({ method: "GET" })
  .validator((groupId: string) => z.string().min(1).parse(groupId))
  .handler(async ({ data: groupId }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "system.group.view");
    const detail = await getStaffGroupDetail(env, groupId);
    return {
      detail,
      canManageGroups:
        actor.isSuperuser || (actor.permissions?.has("system.group.manage") ?? false),
      canManageMembers:
        actor.isSuperuser || (actor.permissions?.has("members.member.manage_groups") ?? false),
      isSuperuser: actor.isSuperuser,
    };
  });

export const createStaffGroupFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500).default(""),
        permissionKeys: z.array(PermissionKeySchema).default([]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "system.group.manage");
    return createStaffGroup(env, actor, data);
  });

export const updateStaffGroupFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        groupId: z.string().min(1),
        name: z.string().trim().min(1).max(120).optional(),
        description: z.string().trim().max(500).optional(),
        permissionKeys: z.array(PermissionKeySchema).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "system.group.manage");
    const { groupId, ...patch } = data;
    return updateStaffGroup(env, actor, groupId, patch);
  });

export const deleteStaffGroupFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        groupId: z.string().min(1),
        moveMembersToGroupId: z.string().min(1).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "system.group.manage");
    return deleteStaffGroup(env, actor, data.groupId, {
      moveMembersToGroupId: data.moveMembersToGroupId ?? null,
    });
  });

export const addMemberToGroupFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ userId: z.string().min(1), groupId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.manage_groups",
    );
    await assertActorCanAccessTargetMember(env, actor, data.userId);
    return addMemberToGroup(env, actor, data.userId, data.groupId);
  });

export const removeMemberFromGroupFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ userId: z.string().min(1), groupId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.manage_groups",
    );
    await assertActorCanAccessTargetMember(env, actor, data.userId);
    return removeMemberFromGroup(env, actor, data.userId, data.groupId);
  });

export const setMemberGroupsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        userId: z.string().min(1),
        groupIds: z.array(z.string().min(1)),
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
    await assertActorCanAccessTargetMember(env, actor, data.userId);
    return setMemberGroups(env, actor, data.userId, data.groupIds);
  });

export const getMemberEffectivePermissionsFn = createServerFn({ method: "GET" })
  .validator((userId: string) => z.string().min(1).parse(userId))
  .handler(async ({ data: userId }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.view");
    await assertActorCanAccessTargetMember(env, actor, userId);
    return getMemberEffectivePermissions(env, userId);
  });

export const grantDirectPermissionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ userId: z.string().min(1), permissionKey: PermissionKeySchema }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.manage_groups",
    );
    return grantDirectPermission(env, actor, data.userId, data.permissionKey);
  });

export const revokeDirectPermissionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ userId: z.string().min(1), permissionKey: PermissionKeySchema }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.manage_groups",
    );
    return revokeDirectPermission(env, actor, data.userId, data.permissionKey);
  });

const PermissionCatalogueAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  area: z.string().trim().max(120).optional(),
  kind: z.enum(["all", "action", "scope"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listPermissionCataloguePageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => PermissionCatalogueAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "system.permission.view");
    return listPermissionCataloguePage(env, data);
  });

const AdminAuditLogPageSchema = z.object({
  query: z.string().trim().max(200).optional(),
  action: z.string().trim().max(200).optional(),
  targetType: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAdminAuditLogPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AdminAuditLogPageSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "system.audit.view");
    return listAdminAuditLogPage(env, data);
  });
