import { resolveAssociationConfig } from "@associations/index";
import type { AssociationFeatures } from "@associations/schema";
import type { PlatformEnv } from "@/platform/env";
import { FeatureDisabledError, type FeatureKey } from "@/platform/features";

/**
 * Server-only feature flag resolution helpers that load association configs via
 * `@associations/index`. Kept separate from `@/platform/features` so client route
 * bundles do not eagerly pull `@associations/schema` and Zod into the entry chunk.
 */
export function getFeatureFlags(
  env: Pick<PlatformEnv, "ASSOCIATION_ID"> & { ASSOCIATION_CONFIG?: string },
): AssociationFeatures {
  return resolveAssociationConfig(env.ASSOCIATION_ID, env.ASSOCIATION_CONFIG).features;
}

export function assertFeatureFlag(
  env: Pick<PlatformEnv, "ASSOCIATION_ID">,
  feature: FeatureKey,
): void {
  if (!getFeatureFlags(env)[feature]) {
    throw new FeatureDisabledError(feature);
  }
}
