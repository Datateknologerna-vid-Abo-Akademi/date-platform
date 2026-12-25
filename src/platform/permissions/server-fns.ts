import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { ForbiddenError, requirePermission } from "@/platform/auth/session";
import { getAssociationConfig, getEnv, type PlatformEnv } from "@/platform/env";
import { isPermissionKey, type PermissionKey } from "./catalogue";
import {
  type AuthActor,
  canActorAccessMemberByScope,
  getRestrictedMembershipTypeName,
  isLifetimeScopedActor,
} from "./index";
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
  if (!isLifetimeScopedActor(actor)) return;
  const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(env));
  const target = await getMemberMembershipTypeName(env, userId);
  if (
    target.exists &&
    !canActorAccessMemberByScope(actor, target.membershipTypeName, restrictedType)
  ) {
    throw new ForbiddenError("Lifetime member scope required.");
  }
}

const NonEmptyId = z.string().min(1);
const PermissionKeySchema = z
  .string()
  .refine((val): val is PermissionKey => isPermissionKey(val), "Unknown permission key");
const PageQueryFields = {
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
};
const MemberGroupSchema = z.object({ userId: NonEmptyId, groupId: NonEmptyId });
const MemberPermissionSchema = z.object({
  userId: NonEmptyId,
  permissionKey: PermissionKeySchema,
});

export const listStaffGroupsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "system.group.view");
  return listStaffGroups(env);
});

export const listStaffGroupsPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) =>
    z
      .object({ ...PageQueryFields, kind: z.enum(["all", "system", "custom"]).optional() })
      .parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "system.group.view");
    return listStaffGroupsPage(env, data);
  });

export const searchGroupCandidateMembersFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({
        groupId: NonEmptyId,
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
  .validator((groupId: string) => NonEmptyId.parse(groupId))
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
        groupId: NonEmptyId,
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
        groupId: NonEmptyId,
        moveMembersToGroupId: NonEmptyId.nullable().optional(),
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
  .validator((input: unknown) => MemberGroupSchema.parse(input))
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
  .validator((input: unknown) => MemberGroupSchema.parse(input))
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
    z.object({ userId: NonEmptyId, groupIds: z.array(NonEmptyId) }).parse(input),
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
  .validator((userId: string) => NonEmptyId.parse(userId))
  .handler(async ({ data: userId }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "members.member.view");
    await assertActorCanAccessTargetMember(env, actor, userId);
    return getMemberEffectivePermissions(env, userId);
  });

export const grantDirectPermissionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => MemberPermissionSchema.parse(input))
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
  .validator((input: unknown) => MemberPermissionSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "members.member.manage_groups",
    );
    return revokeDirectPermission(env, actor, data.userId, data.permissionKey);
  });

export const listPermissionCataloguePageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) =>
    z
      .object({
        ...PageQueryFields,
        area: z.string().trim().max(120).optional(),
        kind: z.enum(["all", "action", "scope"]).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "system.permission.view");
    return listPermissionCataloguePage(env, data);
  });

export const listAdminAuditLogPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) =>
    z
      .object({
        ...PageQueryFields,
        action: z.string().trim().max(200).optional(),
        targetType: z.string().trim().max(200).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "system.audit.view");
    return listAdminAuditLogPage(env, data, actor);
  });
