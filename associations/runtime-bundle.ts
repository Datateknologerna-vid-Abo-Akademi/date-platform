import type { AssociationConfig } from "./schema";

/**
 * Default stub for `virtual:association-bundle` used by TypeScript, Vitest,
 * and CLI scripts. Production builds externalize `virtual:association-bundle`
 * to `./association-bundle.mjs` inside `.cloudflare/output/v1/workers/default/bundle/`,
 * which `scripts/build-deploy-config.mjs` populates from external config files.
 */
export const bundledAssociationConfig: AssociationConfig | null = null;
export const bundledAssociations: Record<string, AssociationConfig> = {};
