import { applyD1Migrations, env, reset } from "cloudflare:test";
import { registerAssociationConfigs } from "@associations/index";
import { beforeAll } from "vitest";
import type { PlatformEnv } from "@/platform/env";
import { TEST_ASSOCIATIONS } from "../fixtures/associations";

export interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
  BENCH_TOKEN?: string;
}

export const testEnv = env as unknown as TestEnv;

registerAssociationConfigs(Object.values(TEST_ASSOCIATIONS));

// Clear binding data and apply D1 migrations before each test file's fixtures run.
// Tests within a file can still share their suite's seeded data.
beforeAll(async () => {
  await reset();
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});
