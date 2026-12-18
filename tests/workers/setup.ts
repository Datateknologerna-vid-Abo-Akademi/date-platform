import { reset } from "cloudflare:test";
import { registerAssociationConfigs } from "@associations/index";
import { beforeAll } from "vitest";
import { TEST_ASSOCIATIONS } from "../fixtures/associations";

registerAssociationConfigs(Object.values(TEST_ASSOCIATIONS));

// Clear binding data before each file's migrations and fixtures run.
// Tests within a file can still share their suite's seeded data.
beforeAll(async () => {
  await reset();
});
