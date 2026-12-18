import { defaultAssociationConfig } from "./default";
import { type AssociationConfig, AssociationConfigSchema, AssociationIdSchema } from "./schema";

let primaryBundledConfig: AssociationConfig | null = null;
const registeredAssociations = new Map<string, AssociationConfig>([
  [defaultAssociationConfig.id, defaultAssociationConfig],
]);

/**
 * Registers association configuration(s) supplied at Worker startup (from
 * `.cloudflare/output/v1/workers/default/bundle/association-bundle.mjs`) or
 * during local development (from `ASSOCIATION_CONFIG_PATH` / `ASSOCIATIONS_DIR`).
 */
export function registerBundledAssociations(
  primary: AssociationConfig | null | undefined,
  extra?: Record<string, AssociationConfig> | null,
): void {
  if (primary) {
    const parsed = AssociationConfigSchema.parse(primary);
    primaryBundledConfig = parsed;
    registeredAssociations.set(parsed.id, parsed);
  }
  if (extra) {
    for (const config of Object.values(extra)) {
      const parsed = AssociationConfigSchema.parse(config);
      registeredAssociations.set(parsed.id, parsed);
    }
  }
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
