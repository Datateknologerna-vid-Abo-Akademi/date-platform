import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, "migrations");
  const migrations = await readD1Migrations(migrationsPath).catch(() => []);

  return {
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
        "@associations": path.resolve(import.meta.dirname, "./associations"),
        "virtual:association-bundle": path.resolve(
          import.meta.dirname,
          "./associations/runtime-bundle.ts",
        ),
      },
    },
    plugins: [
      cloudflareTest({
        main: "./tests/workers/test-worker.ts",
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            ASSOCIATION_ID: "date",
            TEST_MIGRATIONS: migrations,
            BETTER_AUTH_SECRET: "test-secret-key-minimum-32-characters-long",
            BETTER_AUTH_URL: "http://localhost:8787",
            SIGNING_SECRET: "test-signing-secret-for-hmac-tokens",
          },
        },
      }),
    ],
    test: {
      // Reuse the Worker module graph while resetting bindings for each file.
      isolate: false,
      maxWorkers: 2,
      setupFiles: ["./tests/workers/setup.ts"],
      include: ["tests/workers/**/*.test.ts"],
    },
  };
});
