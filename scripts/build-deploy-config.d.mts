export function loadExternalAssociationBundle(options: {
  associationConfigPath: string;
  assetsDir?: string;
}): {
  config: Record<string, unknown> & { id: string };
  assetsDir: string | null;
};

export function stageAssociationAssets(options: { assetsDir: string | null; clientDir: string }): {
  stagedCount: number;
  brandingDir: string;
};

export function writeAssociationRuntimeBundle(options: {
  bundleDir: string;
  config: Record<string, unknown> | null;
}): string;

export interface BuildOutputTrigger {
  type: string;
  schedule?: string;
  name?: string;
  deadLetterQueue?: string;
  maxBatchSize?: number;
  maxBatchTimeout?: number;
  maxRetries?: number;
  pattern?: string;
  zone?: string;
}

export function buildDeployConfigObject(options: {
  base: Record<string, unknown>;
  fileConfig?: Record<string, unknown>;
  env?: Record<string, string | undefined>;
  targetName?: string;
  externalAssociationConfig?: { id: string; [key: string]: unknown };
}): {
  merged: {
    name: string;
    env: Record<string, { type: string; value?: string; [key: string]: unknown }>;
    triggers: BuildOutputTrigger[];
    domains?: Array<string | { hostname: string; production: boolean; previews: boolean }>;
    [key: string]: unknown;
  };
  associationId: string;
  d1DatabaseName: string;
  d1DatabaseId: string;
  queueName: string;
  deadLetterQueueName?: string;
  crons: string[];
  domains: Array<string | { hostname: string; production: boolean; previews: boolean }>;
};
