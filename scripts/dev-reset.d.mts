export function resetLocalDevState(options?: {
  rootDir?: string;
  persistTo?: string;
  keepMedia?: boolean;
  seed?: boolean;
  quiet?: boolean;
  execStep?: (bin: string, args: string[], extraEnv: Record<string, string>) => void;
}): {
  stateDir: string;
  removedMedia: boolean;
  bootstrap: {
    devVars: { created: boolean; path: string };
    artifacts: { cfTypes: boolean; i18n: boolean };
    migrations: { applied: boolean; stateDir: string; signature: string };
  };
};
