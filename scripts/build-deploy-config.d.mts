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
  serverDir: string;
  config: Record<string, unknown> | null;
}): string;

export function buildDeployConfigObject(options: {
  base: Record<string, unknown>;
  fileConfig?: Record<string, unknown>;
  env?: Record<string, string | undefined>;
  targetName?: string;
  migrationsDir: string;
  externalAssociationConfig?: { id: string; [key: string]: unknown };
}): {
  merged: {
    name: string;
    vars: Record<string, string>;
    queues: {
      producers: Array<{ binding: string; queue: string }>;
      consumers: Array<{
        queue: string;
        max_batch_size: number;
        max_batch_timeout: number;
        max_retries: number;
        dead_letter_queue?: string;
      }>;
    };
    [key: string]: unknown;
  };
  associationId: string;
  d1DatabaseName: string;
  queueName: string;
  deadLetterQueueName?: string;
};
