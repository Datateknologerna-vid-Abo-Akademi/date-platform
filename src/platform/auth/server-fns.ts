import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { and, eq, isNull } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { getAdminFeatureForPath } from "@/platform/features";
import {
  ALL_PERMISSION_KEYS,
  canAccessAdmin,
  getAdminAccessStatus,
  type PermissionKey,
} from "@/platform/permissions";
import { readCookieValue } from "@/platform/security/cookies";
import { user } from "./schema";
import { ForbiddenError, getCurrentActor, UnauthorizedError } from "./session";

export const getLoginOptionsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  return {
    githubEnabled: Boolean(env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim()),
  };
});

export const getAdminAccessFn = createServerFn({ method: "GET" })
  .validator((input?: { pathname?: string }) => input ?? {})
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      return {
        status: "unauthenticated" as const,
        summary: null,
        permissions: [] as PermissionKey[],
      };
    }

    const status = getAdminAccessStatus(current.actor);
    if (status !== "authorized") {
      return {
        status,
        summary: current.summary,
        permissions: [] as PermissionKey[],
      };
    }

    const enabledFeatures = getAssociationConfig(env).features;
    const feature = data.pathname ? getAdminFeatureForPath(data.pathname) : null;
    if (feature && !enabledFeatures[feature]) {
      return {
        status: "feature_disabled" as const,
        summary: current.summary,
        permissions: [] as PermissionKey[],
      };
    }

    const effectiveKeys: PermissionKey[] = current.actor.isSuperuser
      ? [...ALL_PERMISSION_KEYS]
      : [...(current.actor.permissions ?? [])];
    const rawTheme = readCookieValue(headers.get("cookie"), "ADMIN_THEME");
    const initialTheme: "light" | "dark" | null =
      rawTheme === "dark" || rawTheme === "light" ? rawTheme : null;

    return {
      status: "authorized" as const,
      summary: current.summary,
      permissions: effectiveKeys,
      initialTheme,
      enabledFeatures,
    };
  });

/**
 * Records on the signed-in user's D1 row that they have seen or acknowledged
 * the in-admin help button cue so it stays dismissed across devices.
 */
export const markAdminHelpSeenFn = createServerFn({ method: "POST" }).handler(async () => {
  const env = getEnv();
  const headers = getRequestHeaders();
  const current = await getCurrentActor(env, headers);
  if (!current) throw new UnauthorizedError();
  if (!canAccessAdmin(current.actor)) {
    throw new ForbiddenError("Admin access required.");
  }

  const db = createDb(env.DB);
  await db
    .update(user)
    .set({ adminHelpSeenAt: new Date() })
    .where(and(eq(user.id, current.actor.id), isNull(user.adminHelpSeenAt)));

  return { ok: true as const };
});
