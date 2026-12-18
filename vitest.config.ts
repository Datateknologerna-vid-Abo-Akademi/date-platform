import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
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
  test: {
    setupFiles: ["./tests/setup-associations.ts"],
    include: ["tests/unit/**/*.test.ts", "tests/parity/**/*.test.ts"],
    environment: "node",
  },
});
