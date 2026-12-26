import { defaultAssociationConfig } from "./default";
import { type AssociationConfig, AssociationConfigSchema, AssociationIdSchema } from "./schema";

let primaryBundledConfig: AssociationConfig | null = null;
const bundledAssociationIds = new Set<string>();
const registeredAssociations = new Map<string, AssociationConfig>([
  [defaultAssociationConfig.id, defaultAssociationConfig],
]);

/**
 * Registers association configuration(s) supplied at Worker startup (from
 * `.cloudflare/output/v1/workers/default/bundle/association-bundle.mjs`) or
 * during local development (from `ASSOCIATION_CONFIG_PATH`, `ASSOCIATIONS_DIR`,
 * or `.local/association(s)`). Replaces previously bundled entries cleanly on
 * Vite HMR reloads without removing test-registered configs or `default`.
 */
export function registerBundledAssociations(
  primary: AssociationConfig | null | undefined,
  extra?: Record<string, AssociationConfig> | null,
): void {
  const nextIds = new Set<string>();
  const nextPrimary = primary ? AssociationConfigSchema.parse(primary) : null;
  primaryBundledConfig = nextPrimary;

  if (nextPrimary) {
    registeredAssociations.set(nextPrimary.id, nextPrimary);
    nextIds.add(nextPrimary.id);
  }
  if (extra) {
    for (const config of Object.values(extra)) {
      const parsed = AssociationConfigSchema.parse(config);
      registeredAssociations.set(parsed.id, parsed);
      nextIds.add(parsed.id);
    }
  }

  for (const prevId of bundledAssociationIds) {
    if (!nextIds.has(prevId)) {
      if (prevId === defaultAssociationConfig.id) {
        registeredAssociations.set(defaultAssociationConfig.id, defaultAssociationConfig);
      } else {
        registeredAssociations.delete(prevId);
      }
    }
  }
  bundledAssociationIds.clear();
  for (const id of nextIds) {
    bundledAssociationIds.add(id);
  }
}

export function getPrimaryBundledAssociation(): AssociationConfig | null {
  return primaryBundledConfig;
}

/**
 * Registers additional association configs in-memory (primarily for tests).
 */
export function registerAssociationConfigs(configs: readonly AssociationConfig[]): void {
  for (const config of configs) {
    AssociationConfigSchema.parse(config);
    registeredAssociations.set(config.id, config);
  }
}

export function getRegisteredAssociations(): Record<string, AssociationConfig> {
  return Object.fromEntries(registeredAssociations.entries());
}

export function isRegisteredAssociationId(id: string): boolean {
  return registeredAssociations.has(id);
}

export function resolveAssociationConfig(
  associationId?: string,
  inlineConfigJson?: string,
): AssociationConfig {
  if (inlineConfigJson && inlineConfigJson.trim().length > 0) {
    return AssociationConfigSchema.parse(JSON.parse(inlineConfigJson));
  }

  const normalizedId = associationId?.trim();
  if (!normalizedId) {
    return primaryBundledConfig ?? defaultAssociationConfig;
  }

  const parsedId = AssociationIdSchema.safeParse(normalizedId);
  if (!parsedId.success) {
    throw new Error(
      `Invalid ASSOCIATION_ID "${associationId}". Must be a lowercase alphanumeric slug.`,
    );
  }

  if (primaryBundledConfig && primaryBundledConfig.id === parsedId.data) {
    return primaryBundledConfig;
  }

  const registered = registeredAssociations.get(parsedId.data);
  if (registered) {
    return registered;
  }

  if (primaryBundledConfig) {
    return primaryBundledConfig;
  }

  throw new Error(
    `Unknown ASSOCIATION_ID "${associationId}". Registered associations: ${Array.from(registeredAssociations.keys()).join(", ")}. Provide an external config via build-deploy-config.mjs, ASSOCIATION_CONFIG_PATH, or ASSOCIATIONS_DIR.`,
  );
}

export { defaultAssociationConfig } from "./default";
export {
  type AssociationConfig,
  AssociationConfigSchema,
  type AssociationId,
  AssociationIdSchema,
} from "./schema";
