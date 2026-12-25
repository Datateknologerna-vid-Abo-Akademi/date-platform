import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CI_WORKFLOW_PATH = path.join(ROOT, ".github/workflows/ci.yml");

function parseDeployBundlePaths(ciYaml: string): string[] {
  const bundleIdx = ciYaml.indexOf("name: date-platform-bundle");
  if (bundleIdx === -1) {
    throw new Error("Could not locate date-platform-bundle in .github/workflows/ci.yml");
  }
  const slice = ciYaml.slice(bundleIdx);
  const pathBlockMatch = /path:\s*\|\n((?:\s+[^\n]+\n?)+)/.exec(slice);
  if (!pathBlockMatch?.[1]) {
    throw new Error("Could not parse date-platform-bundle path block in ci.yml");
  }
  const lines = pathBlockMatch[1].split("\n");
  const baseIndent =
    lines.find((line) => line.trim().length > 0)?.match(/^(\s+)/)?.[1]?.length ?? 0;
  const entries: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = line.match(/^(\s+)/)?.[1]?.length ?? 0;
    if (indent < baseIndent) break;
    entries.push(line.trim());
  }
  return entries;
}

describe("CI deploy bundle artifact smoke test", () => {
  it("packages every runtime dependency of build-deploy-config.mjs and preserves cron triggers with empty env vars", () => {
    const ciYaml = fs.readFileSync(CI_WORKFLOW_PATH, "utf8");
    const bundlePaths = parseDeployBundlePaths(ciYaml);
    expect(bundlePaths).toContain("scripts/build-deploy-config.mjs");
    expect(
      bundlePaths.some((entry) => entry === "scripts/lib" || entry.startsWith("scripts/lib/")),
    ).toBe(true);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-bundle-smoke-"));
    try {
      for (const relPath of bundlePaths) {
        if (relPath === ".cloudflare/output") continue;
        const src = path.join(ROOT, relPath);
        const dest = path.join(tempDir, relPath);
        expect(fs.existsSync(src), `CI artifact path missing from repo: ${relPath}`).toBe(true);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.cpSync(src, dest, { recursive: true });
      }

      // Provide a minimal Build Output v1 worker.config.json like @cloudflare/vite-plugin v2 outputs.
      const baseConfigPath = path.join(
        tempDir,
        ".cloudflare/output/v1/workers/default/worker.config.json",
      );
      fs.mkdirSync(path.dirname(baseConfigPath), { recursive: true });
      fs.writeFileSync(
        baseConfigPath,
        JSON.stringify({
          name: "date-platform",
          compatibilityDate: "2026-12-01",
          exports: {
            EventRegistrationRoom: { type: "durable-object", storage: "sqlite" },
          },
          triggers: [
            { type: "scheduled", schedule: "0 3 * * *" },
            {
              type: "queue",
              name: "base-queue",
              maxBatchSize: 10,
              maxBatchTimeout: 5,
              maxRetries: 3,
            },
          ],
          env: {
            ASSOCIATION_ID: { type: "text", value: "date" },
            ENABLE_LANGUAGE_FEATURES: { type: "text", value: "false" },
            B2_PUBLIC_CUSTOM_DOMAIN: { type: "text", value: "cdn.example.org" },
            BETTER_AUTH_SECRET: { type: "secret" },
            BETTER_AUTH_URL: { type: "secret" },
            SIGNING_SECRET: { type: "secret" },
            DB: { type: "d1", name: "date-db", id: "00000000-0000-4000-8000-000000000001" },
            EMAIL: { type: "send-email" },
            JOBS: { type: "queue", name: "base-queue" },
            EVENT_ROOM: {
              type: "durable-object",
              worker: "date-platform",
              exportName: "EventRegistrationRoom",
            },
          },
        }),
      );

      const outputPath = path.join(tempDir, "worker.deploy.json");
      const result = spawnSync(
        process.execPath,
        [
          path.join(tempDir, "scripts/build-deploy-config.mjs"),
          "--base",
          baseConfigPath,
          "--out",
          outputPath,
        ],
        {
          cwd: tempDir,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "",
            ASSOCIATION_ID: "date",
            WORKER_NAME: "date-platform-date",
            D1_DATABASE_ID: "11111111-1111-4111-8111-111111111111",
            D1_DATABASE_NAME: "date-platform-date",
            JOBS_QUEUE_NAME: "date-platform-date-jobs",
            SITE_ORIGIN: "https://datateknologerna.org",
            B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
            B2_REGION: "eu-central-003",
            B2_PUBLIC_BUCKET: "date-public",
            B2_PRIVATE_BUCKET: "date-private",
            // Simulate unset GitHub Actions Environment vars passed as empty strings.
            CRON_TRIGGERS: "",
            ENABLE_LANGUAGE_FEATURES: "",
            B2_PUBLIC_CUSTOM_DOMAIN: "",
            B2_PRIVATE_CUSTOM_DOMAIN: "",
          } as unknown as NodeJS.ProcessEnv,
        },
      );

      expect(result.status, result.stderr).toBe(0);
      const generated = JSON.parse(fs.readFileSync(outputPath, "utf8")) as {
        triggers?: Array<{ type: string; schedule?: string }>;
        env?: Record<string, { type: string; value?: string; worker?: string }>;
      };
      expect(
        generated.triggers?.filter((t) => t.type === "scheduled").map((t) => t.schedule),
      ).toEqual(["0 3 * * *"]);
      expect(generated.env?.ENABLE_LANGUAGE_FEATURES?.value).toBe("false");
      expect(generated.env?.B2_PUBLIC_CUSTOM_DOMAIN?.value).toBe("cdn.example.org");
      expect(generated.env?.EVENT_ROOM?.worker).toBe("date-platform-date");
      expect(generated.env).not.toHaveProperty("CACHE");
      expect(generated.env).not.toHaveProperty("BETTER_AUTH_SECRET");
      expect(generated.env).not.toHaveProperty("SIGNING_SECRET");
      expect(generated.env).not.toHaveProperty("BETTER_AUTH_URL");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("stages external association config, hero SVG, PDF mark, and branding assets without rebuilding", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-external-assoc-"));
    try {
      const workerDir = path.join(tempDir, ".cloudflare/output/v1/workers/default");
      const bundleDir = path.join(workerDir, "bundle");
      const clientDir = path.join(workerDir, "assets");
      const staleBrandingDir = path.join(clientDir, "branding");
      fs.mkdirSync(bundleDir, { recursive: true });
      fs.mkdirSync(staleBrandingDir, { recursive: true });
      fs.writeFileSync(path.join(staleBrandingDir, "stale-other-assoc.png"), "stale");

      fs.cpSync(
        path.join(ROOT, "scripts/build-deploy-config.mjs"),
        path.join(tempDir, "scripts/build-deploy-config.mjs"),
      );
      fs.cpSync(path.join(ROOT, "scripts/lib"), path.join(tempDir, "scripts/lib"), {
        recursive: true,
      });

      const baseConfigPath = path.join(workerDir, "worker.config.json");
      fs.writeFileSync(
        baseConfigPath,
        JSON.stringify({
          name: "date-platform",
          compatibilityDate: "2026-12-01",
          exports: {
            EventRegistrationRoom: { type: "durable-object", storage: "sqlite" },
          },
          triggers: [
            {
              type: "queue",
              name: "local-jobs",
              maxBatchSize: 10,
              maxBatchTimeout: 5,
              maxRetries: 3,
            },
          ],
          env: {
            ASSOCIATION_ID: { type: "text", value: "default" },
            ENABLE_LANGUAGE_FEATURES: { type: "text", value: "true" },
            DB: { type: "d1", name: "local", id: "00000000-0000-4000-8000-000000000001" },
            EMAIL: { type: "send-email" },
            JOBS: { type: "queue", name: "local-jobs" },
            EVENT_ROOM: {
              type: "durable-object",
              worker: "date-platform",
              exportName: "EventRegistrationRoom",
            },
          },
        }),
      );

      const externalDir = path.join(tempDir, "infra/associations/acme");
      const assetsDir = path.join(externalDir, "assets");
      fs.mkdirSync(assetsDir, { recursive: true });
      fs.writeFileSync(path.join(assetsDir, "logo.png"), Buffer.from("png-bytes"));
      fs.writeFileSync(
        path.join(assetsDir, "hero.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      );
      fs.writeFileSync(
        path.join(externalDir, "config.json"),
        JSON.stringify({
          id: "acme",
          name: "Acme Guild",
          hero: { title: "Acme", svgFile: "hero.svg" },
          expensesPdf: { formLogoFile: "logo.png" },
        }),
      );

      const targetJsonPath = path.join(tempDir, "infra/acme.json");
      fs.writeFileSync(
        targetJsonPath,
        JSON.stringify({
          name: "date-platform-acme",
          associationId: "acme",
          associationConfig: "./associations/acme/config.json",
          assetsDir: "./associations/acme/assets",
          d1DatabaseId: "11111111-1111-4111-8111-111111111111",
          kvNamespaceId: "22222222222222222222222222222222",
        }),
      );

      const result = spawnSync(
        process.execPath,
        [path.join(tempDir, "scripts/build-deploy-config.mjs"), "--config", targetJsonPath],
        { cwd: tempDir, encoding: "utf8" },
      );

      expect(result.status, result.stderr).toBe(0);
      const generatedTarget = JSON.parse(fs.readFileSync(baseConfigPath, "utf8")) as {
        env?: Record<string, unknown>;
      };
      expect(generatedTarget.env).not.toHaveProperty("CACHE");
      expect(fs.existsSync(path.join(clientDir, "branding/stale-other-assoc.png"))).toBe(false);
      expect(fs.existsSync(path.join(clientDir, "branding/logo.png"))).toBe(true);

      const bundlePath = path.join(bundleDir, "association-bundle.mjs");
      expect(fs.existsSync(bundlePath)).toBe(true);
      const bundleMod = (await import(`file://${bundlePath}`)) as {
        bundledAssociationConfig: {
          id: string;
          hero: { svgMarkup: string };
          expensesPdf: { formLogoBase64: string; formLogoMimeType: string };
        };
      };
      expect(bundleMod.bundledAssociationConfig.id).toBe("acme");
      expect(bundleMod.bundledAssociationConfig.hero.svgMarkup).toContain("<svg");
      expect(bundleMod.bundledAssociationConfig.expensesPdf.formLogoBase64).toBe(
        Buffer.from("png-bytes").toString("base64"),
      );
      expect(bundleMod.bundledAssociationConfig.expensesPdf.formLogoMimeType).toBe("image/png");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps browser-only heavy libraries (ckeditor5, pdfjs-dist, jsqr) guarded out of the Workers SSR bundle", () => {
    const guardedSources = [
      {
        relPath: "src/components/admin/ckeditor-field.tsx",
        pkgPattern: /import\("ckeditor5"\)(?!\.)/,
      },
      {
        relPath: "src/features/publications/PdfPage.tsx",
        pkgPattern: /import\("pdfjs-dist"\)/,
      },
      {
        relPath: "src/features/attendance/MeetingScanner.tsx",
        pkgPattern: /import\("jsqr"\)/,
      },
    ];

    for (const entry of guardedSources) {
      const source = fs.readFileSync(path.join(ROOT, entry.relPath), "utf8");
      expect(source, `${entry.relPath} should guard client-only dynamic import`).toContain(
        "import.meta.env.SSR",
      );
      expect(source, `${entry.relPath} should keep dynamic import`).toMatch(entry.pkgPattern);
      const ssrGuardIdx = source.indexOf("import.meta.env.SSR");
      const importMatch = entry.pkgPattern.exec(source);
      expect(
        ssrGuardIdx,
        `${entry.relPath} must check import.meta.env.SSR before dynamic import`,
      ).toBeLessThan(importMatch?.index ?? -1);
    }

    const serverRoot = path.join(ROOT, ".cloudflare/output/v1/workers/default/bundle");
    const serverAssetsDir = path.join(serverRoot, "assets");
    if (!fs.existsSync(serverAssetsDir)) {
      return;
    }

    const forbiddenServerChunks = fs
      .readdirSync(serverAssetsDir)
      .filter((name) => /^(ckeditor5|pdf|pdf\.worker|jsqr)[.-]/i.test(name));
    expect(
      forbiddenServerChunks,
      "Browser-only libraries leaked into Worker bundle assets",
    ).toEqual([]);

    const jsFiles: string[] = [];
    const stack = [serverRoot];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) continue;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) {
          jsFiles.push(full);
        }
      }
    }

    let rawBytes = 0;
    let gzipBytes = 0;
    for (const file of jsFiles) {
      const buf = fs.readFileSync(file);
      rawBytes += buf.length;
      gzipBytes += zlib.gzipSync(buf).length;
    }
    const rawMb = rawBytes / (1024 * 1024);
    const gzipMb = gzipBytes / (1024 * 1024);
    expect(rawMb, `Server JS bundle raw size (${rawMb.toFixed(2)} MB) exceeded 12 MB`).toBeLessThan(
      12,
    );
    expect(
      gzipMb,
      `Server JS bundle gzipped size (${gzipMb.toFixed(2)} MB) exceeded 3.0 MB`,
    ).toBeLessThan(3.0);

    const clientAssetsDir = path.join(ROOT, ".cloudflare/output/v1/workers/default/assets/assets");
    if (fs.existsSync(clientAssetsDir)) {
      const clientEntry = fs
        .readdirSync(clientAssetsDir)
        .find((name) => /^index-[^.]+\.js$/.test(name));
      expect(clientEntry, "Built client entry chunk missing").toBeDefined();
      if (clientEntry) {
        const entryBuf = fs.readFileSync(path.join(clientAssetsDir, clientEntry));
        const entryGzipKb = zlib.gzipSync(entryBuf).length / 1024;
        expect(
          entryGzipKb,
          `Client entry chunk gzipped size (${entryGzipKb.toFixed(1)} KB) exceeded 200 KB`,
        ).toBeLessThan(200);
        expect(
          entryBuf.toString("utf8"),
          "Zod leaked back into the client entry chunk",
        ).not.toContain("$ZodObject");
      }
    }
  });
});
