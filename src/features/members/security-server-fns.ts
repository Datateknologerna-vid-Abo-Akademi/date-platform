import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { ForbiddenError } from "@/platform/auth/session";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  type AuthActor,
  canActorAccessMemberByScope,
  getRestrictedMembershipTypeName,
} from "@/platform/permissions";
import {
  assertActorDominatesTargetMember,
  PermissionGuardError,
} from "@/platform/permissions/service";
import { getAdminMemberDetail, removeMemberPasskeyAdmin, removeMemberTotpAdmin } from "./service";

async function assertCanManageMemberDevices(
  env: PlatformEnv,
  actor: AuthActor,
  memberId: string,
): Promise<void> {
  const target = await getAdminMemberDetail(env, memberId);
  const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(env));
  if (target && !canActorAccessMemberByScope(actor, target.membershipTypeName, restrictedType)) {
    throw new ForbiddenError("Lifetime member scope required.");
  }
  if (target?.isSuperuser && !actor.isSuperuser) {
    throw new ForbiddenError("Only a superuser can disable 2FA for a superuser.");
  }
  try {
    await assertActorDominatesTargetMember(env, actor, memberId);
  } catch (error) {
    if (error instanceof PermissionGuardError) {
      throw new ForbiddenError(error.message);
    }
    throw error;
  }
}

export const removeMemberTotpAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ memberId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("members.member.disable_2fa", async ({ env, actor, data }) => {
      await assertCanManageMemberDevices(env, actor, data.memberId);
      return removeMemberTotpAdmin(env, actor.id, data.memberId);
    }),
  );

export const removeMemberPasskeyAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        memberId: z.string().min(1),
        passkeyId: z.string().min(1),
      })
      .parse(input),
  )
  .handler(
    adminHandler("members.member.disable_2fa", async ({ env, actor, data }) => {
      await assertCanManageMemberDevices(env, actor, data.memberId);
      return removeMemberPasskeyAdmin(env, actor.id, data.memberId, data.passkeyId);
    }),
  );
