import { bindings, defineConfig, exports, triggers } from "cf/config";

// Base Cloudflare Worker topology for local development, tests, and typegen.
// Production and staging association targets (domains, D1/KV IDs, queues, B2 buckets)
// are injected at deploy time via `scripts/build-deploy-config.mjs` from
// GitHub Environment vars/secrets or an external target JSON file.
export default defineConfig({
  worker: {
    name: "date-platform",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/server.ts",
    placement: {
      mode: "smart",
    },
    cache: {
      enabled: true,
    },
    observability: {
      enabled: true,
      headSamplingRate: 1,
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
      },
    },
    triggers: [
      triggers.scheduled({
        schedule: "*/5 * * * *",
      }),
      triggers.scheduled({
        schedule: "0 3 * * *",
      }),
      triggers.queue({
        name: "date-platform-local-jobs",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 3,
      }),
    ],
    env: {
      ASSOCIATION_ID: bindings.text("default"),
      ENABLE_LANGUAGE_FEATURES: bindings.text("true"),
      PUBLIC_SITE_URL: bindings.text("http://localhost:5173"),
      B2_ENDPOINT_URL: bindings.text("https://s3.eu-central-003.backblazeb2.com"),
      B2_REGION: bindings.text("eu-central-003"),
      B2_PUBLIC_BUCKET: bindings.text("local-media-public"),
      B2_PRIVATE_BUCKET: bindings.text("local-media-private"),
      B2_PUBLIC_PREFIX: bindings.text("public"),
      B2_PRIVATE_PREFIX: bindings.text("media"),
      B2_PUBLIC_CUSTOM_DOMAIN: bindings.text(""),
      B2_PRIVATE_CUSTOM_DOMAIN: bindings.text(""),
      // Provision D1 databases with EU jurisdiction:
      //   cf d1 create --name date-platform-<target> --jurisdiction eu
      DB: bindings.d1({
        name: "date-platform-local",
        id: "00000000-0000-4000-8000-000000000001",
      }),
      CACHE: bindings.kv({
        id: "00000000000000000000000000000001",
      }),
      EMAIL: bindings.sendEmail({}),
      JOBS: bindings.queue({
        name: "date-platform-local-jobs",
      }),
      EVENT_ROOM: bindings.durableObject({
        worker: "date-platform",
        exportName: "EventRegistrationRoom",
      }),
    },
    exports: {
      EventRegistrationRoom: exports.durableObject({
        storage: "sqlite",
      }),
    },
  },
});
