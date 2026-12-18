import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { getAdminFeatureForPath } from "@/platform/features";
import {
  ALL_PERMISSION_KEYS,
  getAdminAccessStatus,
  type PermissionKey,
} from "@/platform/permissions";
import { readCookieValue } from "@/platform/security/cookies";
import { getCurrentActor } from "./session";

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
