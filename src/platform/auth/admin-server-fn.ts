import type { AssociationFeatures } from "@associations/schema";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { getAssociationConfig, getEnv, type PlatformEnv } from "@/platform/env";
import type { AuthActor, PermissionKey } from "@/platform/permissions";
import { requireAnyPermission, requirePermission, type SessionActorSummary } from "./session";

export interface AdminServerFnContext<TData = undefined> {
  env: PlatformEnv;
  headers: Headers;
  actor: AuthActor;
  summary: SessionActorSummary;
  data: TData;
}

export interface AdminFeatureGate<TFallback> {
  /** Association feature flag checked before auth; returns `disabledResult` when disabled. */
  feature: keyof AssociationFeatures;
  disabledResult: TFallback;
}

type AdminHandlerFn<TData, TResult> = (
  ctx: AdminServerFnContext<TData>,
) => Promise<TResult> | TResult;

/**
 * Wraps a TanStack Start `createServerFn(...).handler(...)` callback with
 * `requirePermission`, injecting request-scoped `env`, `headers`, `actor`,
 * `summary`, and validated `data`.
 *
 * Call this directly inside `.handler(...)` so TanStack Start's compiler
 * strips all server-only imports from client bundles.
 */
export function adminHandler<TData, TResult>(
  permission: PermissionKey,
  handler: AdminHandlerFn<TData, TResult>,
): (args: { data: TData }) => Promise<TResult>;
export function adminHandler<TData, TResult, TFallback>(
  permission: PermissionKey,
  gate: AdminFeatureGate<TFallback>,
  handler: AdminHandlerFn<TData, TResult>,
): (args: { data: TData }) => Promise<TResult | TFallback>;
export function adminHandler<TData, TResult, TFallback = never>(
  permission: PermissionKey,
  gateOrHandler: AdminFeatureGate<TFallback> | AdminHandlerFn<TData, TResult>,
  maybeHandler?: AdminHandlerFn<TData, TResult>,
): (args: { data: TData }) => Promise<TResult | TFallback> {
  const gate = typeof gateOrHandler === "function" ? undefined : gateOrHandler;
  const handler = typeof gateOrHandler === "function" ? gateOrHandler : maybeHandler;
  if (!handler) {
    throw new Error("adminHandler requires a handler function.");
  }

  return async ({ data }) => {
    const env = getEnv();
    if (gate && !getAssociationConfig(env).features[gate.feature]) {
      return gate.disabledResult;
    }
    const headers = getRequestHeaders();
    const { actor, summary } = await requirePermission(env, headers, permission);
    return handler({ env, headers, actor, summary, data });
  };
}

/**
 * Wraps a TanStack Start `createServerFn(...).handler(...)` callback with
 * `requireAnyPermission`, injecting request-scoped `env`, `headers`, `actor`,
 * `summary`, and validated `data`.
 */
export function adminAnyHandler<TData, TResult>(
  permissions: readonly PermissionKey[],
  handler: AdminHandlerFn<TData, TResult>,
): (args: { data: TData }) => Promise<TResult>;
export function adminAnyHandler<TData, TResult, TFallback>(
  permissions: readonly PermissionKey[],
  gate: AdminFeatureGate<TFallback>,
  handler: AdminHandlerFn<TData, TResult>,
): (args: { data: TData }) => Promise<TResult | TFallback>;
export function adminAnyHandler<TData, TResult, TFallback = never>(
  permissions: readonly PermissionKey[],
  gateOrHandler: AdminFeatureGate<TFallback> | AdminHandlerFn<TData, TResult>,
  maybeHandler?: AdminHandlerFn<TData, TResult>,
): (args: { data: TData }) => Promise<TResult | TFallback> {
  const gate = typeof gateOrHandler === "function" ? undefined : gateOrHandler;
  const handler = typeof gateOrHandler === "function" ? gateOrHandler : maybeHandler;
  if (!handler) {
    throw new Error("adminAnyHandler requires a handler function.");
  }

  return async ({ data }) => {
    const env = getEnv();
    if (gate && !getAssociationConfig(env).features[gate.feature]) {
      return gate.disabledResult;
    }
    const headers = getRequestHeaders();
    const { actor, summary } = await requireAnyPermission(env, headers, permissions);
    return handler({ env, headers, actor, summary, data });
  };
}
