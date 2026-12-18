import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/platform/database/schema.ts",
  out: "./migrations",
  dialect: "sqlite",
  strict: true,
  verbose: true,
});
