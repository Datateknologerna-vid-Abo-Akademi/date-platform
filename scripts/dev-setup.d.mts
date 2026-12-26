export function ensureDevVars(rootDir?: string): { created: boolean; path: string };

export function computeMigrationsSignature(rootDir?: string): string;

export function resolveLocalStateDir(rootDir?: string, persistTo?: string): string;

export function ensureLocalD1Migrations(options?: {
  rootDir?: string;
  persistTo?: string;
  force?: boolean;
  execStep?: (bin: string, args: string[], extraEnv: Record<string, string>) => void;
}): { applied: boolean; stateDir: string; signature: string };

export function ensureGeneratedArtifacts(options?: {
  rootDir?: string;
  includeI18n?: boolean;
  execStep?: (bin: string, args: string[], extraEnv: Record<string, string>) => void;
}): { cfTypes: boolean; i18n: boolean };

export function bootstrapLocalDev(options?: {
  rootDir?: string;
  persistTo?: string;
  includeI18n?: boolean;
  forceMigrate?: boolean;
  quiet?: boolean;
  execStep?: (bin: string, args: string[], extraEnv: Record<string, string>) => void;
}): {
  devVars: { created: boolean; path: string };
  artifacts: { cfTypes: boolean; i18n: boolean };
  migrations: { applied: boolean; stateDir: string; signature: string };
};
