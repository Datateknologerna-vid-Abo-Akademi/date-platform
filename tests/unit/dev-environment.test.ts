import { EventEmitter } from "node:events";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import {
  DEV_ASSOC_COOKIE_NAME,
  loadExternalDevAssociations,
  parseDevVarsContent,
  readLocalDevEnv,
  resolveDevBrandingAssetFile,
} from "@associations/dev-loader";
import {
  defaultAssociationConfig,
  getPrimaryBundledAssociation,
  isRegisteredAssociationId,
  registerBundledAssociations,
  resolveAssociationConfig,
} from "@associations/index";
import { describe, expect, it } from "vitest";
import { formatDevEmailPreview } from "@/platform/email/dev-preview";
import { buildLocalDevMediaPath, resolveLocalDevMediaOrigin } from "@/platform/storage/dev-local";
import { resetLocalDevState } from "../../scripts/dev-reset.mjs";
import { buildDevSeedStatements } from "../../scripts/dev-seed";
import {
  bootstrapLocalDev,
  computeMigrationsSignature,
  ensureDevVars,
  ensureLocalD1Migrations,
} from "../../scripts/dev-setup.mjs";
import { handleDevMediaRequest, resolveDevMediaPaths } from "../../scripts/lib/dev-media-store.mjs";

function writeSampleAssociation(dir: string, id: string, name: string): void {
  const assetsDir = path.join(dir, "assets");
  fs.mkdirSync(path.join(assetsDir, "sponsors"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({
      ...defaultAssociationConfig,
      id,
      name,
      shortName: id.toUpperCase(),
      branding: {
        ...defaultAssociationConfig.branding,
        headerLogoUrl: "/branding/logo.svg",
      },
      hero: {
        ...defaultAssociationConfig.hero,
        title: name,
        svgFile: "hero.svg",
      },
    }),
    "utf8",
  );
  fs.writeFileSync(
    path.join(assetsDir, "logo.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg"><text>${id}-logo</text></svg>`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(assetsDir, "hero.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg"><text>${id}-hero</text></svg>`,
    "utf8",
  );
  fs.writeFileSync(path.join(assetsDir, "sponsors", "partner.png"), "fake-png-bytes", "utf8");
}

describe("Local dev association loader and branding resolution", () => {
  it("parses .dev.vars syntax and lets shell env override file values", () => {
    const parsed = parseDevVarsContent(
      [
        "# comment",
        'ASSOCIATION_CONFIG_PATH="../infra/date/config.json"',
        "export ASSOCIATION_ID='date'",
        "PLAIN_KEY=hello # trailing comment",
        "EMPTY_KEY=",
        "",
      ].join("\n"),
    );

    expect(parsed).toEqual({
      ASSOCIATION_CONFIG_PATH: "../infra/date/config.json",
      ASSOCIATION_ID: "date",
      PLAIN_KEY: "hello",
      EMPTY_KEY: "",
    });

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-env-"));
    try {
      fs.writeFileSync(
        path.join(tmp, ".dev.vars"),
        'ASSOCIATION_ID="from-dev-vars"\nONLY_DEV_VARS="yes"\n',
        "utf8",
      );
      fs.writeFileSync(path.join(tmp, ".env.local"), 'ASSOCIATION_ID="from-env-local"\n', "utf8");

      expect(readLocalDevEnv(tmp, {}).ASSOCIATION_ID).toBe("from-env-local");
      expect(readLocalDevEnv(tmp, { ASSOCIATION_ID: "from-shell" })).toMatchObject({
        ASSOCIATION_ID: "from-shell",
        ONLY_DEV_VARS: "yes",
      });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("works cleanly with zero external associations configured", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-empty-"));
    try {
      const loaded = loadExternalDevAssociations({ rootDir: tmp, env: {} });
      expect(loaded.primary).toBeNull();
      expect(loaded.primaryId).toBeNull();
      expect(loaded.extra).toEqual({});
      expect(loaded.assetsDirs).toEqual({});
      expect(loaded.errors).toEqual([]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("reads ASSOCIATION_CONFIG_PATH and ASSOCIATIONS_DIR + ASSOCIATION_ID from .dev.vars", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-vars-assoc-"));
    try {
      const externalDir = path.join(tmp, "external");
      writeSampleAssociation(path.join(externalDir, "alpha"), "alpha", "Alpha Guild");
      writeSampleAssociation(path.join(externalDir, "beta"), "beta", "Beta Guild");

      // Single config via .dev.vars
      fs.writeFileSync(
        path.join(tmp, ".dev.vars"),
        'ASSOCIATION_CONFIG_PATH="./external/alpha/config.json"\n',
        "utf8",
      );
      const single = loadExternalDevAssociations({ rootDir: tmp, env: {} });
      expect(single.errors).toEqual([]);
      expect(single.primaryId).toBe("alpha");
      expect(single.primary?.name).toBe("Alpha Guild");
      expect(single.primary?.hero?.svgMarkup).toContain("alpha-hero");

      // Multi-association dir + ASSOCIATION_ID via .dev.vars
      fs.writeFileSync(
        path.join(tmp, ".dev.vars"),
        'ASSOCIATIONS_DIR="./external"\nASSOCIATION_ID="beta"\n',
        "utf8",
      );
      const multi = loadExternalDevAssociations({ rootDir: tmp, env: {} });
      expect(multi.errors).toEqual([]);
      expect(multi.primaryId).toBe("beta");
      expect(Object.keys(multi.extra).sort()).toEqual(["alpha", "beta"]);
      expect(multi.primaryAssetsDir).toBe(path.join(externalDir, "beta", "assets"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("auto-discovers .local/association and .local/associations drop-in folders including symlinks", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-dropin-"));
    try {
      const externalAssoc = path.join(tmp, "real-gamma");
      writeSampleAssociation(externalAssoc, "gamma", "Gamma Guild");

      // Symlinked or drag-and-dropped single folder into .local/associations/ auto-activates
      const multiDir = path.join(tmp, ".local", "associations");
      fs.mkdirSync(multiDir, { recursive: true });
      fs.symlinkSync(externalAssoc, path.join(multiDir, "gamma"));

      const fromSingleInMulti = loadExternalDevAssociations({ rootDir: tmp, env: {} });
      expect(fromSingleInMulti.errors).toEqual([]);
      expect(Object.keys(fromSingleInMulti.extra)).toEqual(["gamma"]);
      expect(fromSingleInMulti.primaryId).toBe("gamma");

      // Explicit ASSOCIATION_ID="default" keeps default active even when one folder is present
      const forcedDefault = loadExternalDevAssociations({
        rootDir: tmp,
        env: { ASSOCIATION_ID: "default" },
      });
      expect(forcedDefault.primaryId).toBeNull();

      // Adding a second association in .local/associations/ defaults to "default" until selected
      writeSampleAssociation(path.join(multiDir, "omega"), "omega", "Omega Guild");
      const fromTwoInMulti = loadExternalDevAssociations({ rootDir: tmp, env: {} });
      expect(Object.keys(fromTwoInMulti.extra).sort()).toEqual(["gamma", "omega"]);
      expect(fromTwoInMulti.primaryId).toBeNull();

      // Single-association drop-in (.local/association/) takes primary role automatically
      const singleDir = path.join(tmp, ".local", "association");
      writeSampleAssociation(singleDir, "delta", "Delta Guild");
      const fromSingle = loadExternalDevAssociations({ rootDir: tmp, env: {} });
      expect(fromSingle.errors).toEqual([]);
      expect(fromSingle.primaryId).toBe("delta");
      expect(Object.keys(fromSingle.extra).sort()).toEqual(["delta", "gamma", "omega"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("resolves nested /branding/* files safely, honors cookie/referer, and blocks traversal", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-branding-"));
    try {
      const externalDir = path.join(tmp, "external");
      writeSampleAssociation(path.join(externalDir, "alpha"), "alpha", "Alpha Guild");
      writeSampleAssociation(path.join(externalDir, "beta"), "beta", "Beta Guild");
      fs.writeFileSync(path.join(externalDir, "secret.txt"), "top-secret", "utf8");

      const devData = loadExternalDevAssociations({
        rootDir: tmp,
        env: { ASSOCIATIONS_DIR: externalDir, ASSOCIATION_ID: "alpha" },
      });

      // Default active primary (alpha) serves root and nested paths
      expect(resolveDevBrandingAssetFile({ relPath: "logo.svg", devData })).toBe(
        path.join(externalDir, "alpha", "assets", "logo.svg"),
      );
      expect(resolveDevBrandingAssetFile({ relPath: "sponsors/partner.png", devData })).toBe(
        path.join(externalDir, "alpha", "assets", "sponsors", "partner.png"),
      );

      // Sticky dev cookie switches assets to beta
      expect(
        resolveDevBrandingAssetFile({
          relPath: "logo.svg",
          devData,
          cookieHeader: `${DEV_ASSOC_COOKIE_NAME}=beta`,
        }),
      ).toBe(path.join(externalDir, "beta", "assets", "logo.svg"));

      // Referer ?assoc=alpha takes precedence over stale cookie on first load
      expect(
        resolveDevBrandingAssetFile({
          relPath: "logo.svg",
          devData,
          refererHeader: "http://localhost:5173/?assoc=alpha",
          cookieHeader: `${DEV_ASSOC_COOKIE_NAME}=beta`,
        }),
      ).toBe(path.join(externalDir, "alpha", "assets", "logo.svg"));

      // Explicit default preview does not leak alpha's assets
      expect(
        resolveDevBrandingAssetFile({
          relPath: "logo.svg",
          devData,
          cookieHeader: `${DEV_ASSOC_COOKIE_NAME}=default`,
        }),
      ).toBeNull();

      // Traversal & malformed paths are rejected
      expect(resolveDevBrandingAssetFile({ relPath: "../secret.txt", devData })).toBeNull();
      expect(resolveDevBrandingAssetFile({ relPath: "%2e%2e/secret.txt", devData })).toBeNull();
      expect(resolveDevBrandingAssetFile({ relPath: "sponsors\\partner.png", devData })).toBeNull();
      expect(resolveDevBrandingAssetFile({ relPath: "%E0%A4%A", devData })).toBeNull();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("reports invalid external config files as non-fatal errors so Vite stays running", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-bad-cfg-"));
    try {
      const broken = path.join(tmp, "broken.json");
      fs.writeFileSync(broken, "{not valid json", "utf8");

      const loaded = loadExternalDevAssociations({
        rootDir: tmp,
        env: { ASSOCIATION_CONFIG_PATH: broken },
      });
      expect(loaded.primary).toBeNull();
      expect(loaded.errors.length).toBe(1);
      expect(loaded.errors[0]).toContain("broken.json");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("replaces bundled associations cleanly on HMR reload without dropping default", () => {
    const first = { ...defaultAssociationConfig, id: "hmr-one", name: "HMR One" };
    const second = { ...defaultAssociationConfig, id: "hmr-two", name: "HMR Two" };
    try {
      registerBundledAssociations(first, { "hmr-one": first });
      expect(getPrimaryBundledAssociation()?.id).toBe("hmr-one");
      expect(resolveAssociationConfig("hmr-one").name).toBe("HMR One");

      registerBundledAssociations(second, { "hmr-two": second });
      expect(getPrimaryBundledAssociation()?.id).toBe("hmr-two");
      expect(isRegisteredAssociationId("hmr-one")).toBe(false);
      expect(isRegisteredAssociationId("hmr-two")).toBe(true);
      expect(isRegisteredAssociationId("default")).toBe(true);
    } finally {
      registerBundledAssociations(null, {});
      expect(getPrimaryBundledAssociation()).toBeNull();
      expect(isRegisteredAssociationId("hmr-two")).toBe(false);
      expect(isRegisteredAssociationId("default")).toBe(true);
    }
  });
});

describe("Local dev bootstrap and demo seed helpers", () => {
  it("creates .dev.vars with random secrets when absent and preserves existing files", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-setup-"));
    try {
      fs.writeFileSync(
        path.join(tmp, ".dev.vars.example"),
        'BETTER_AUTH_SECRET="dev-only-replace"\nSIGNING_SECRET="dev-only-replace"\n',
        "utf8",
      );

      const first = ensureDevVars(tmp);
      expect(first.created).toBe(true);
      const generated = fs.readFileSync(first.path, "utf8");
      expect(generated).not.toContain("dev-only-replace");
      expect(generated).toMatch(/^BETTER_AUTH_SECRET="[0-9a-f]{64}"$/m);
      expect(generated).toMatch(/^SIGNING_SECRET="[0-9a-f]{64}"$/m);

      // Second call leaves existing file untouched
      fs.writeFileSync(first.path, 'BETTER_AUTH_SECRET="custom-user-value"\n', "utf8");
      const second = ensureDevVars(tmp);
      expect(second.created).toBe(false);
      expect(fs.readFileSync(first.path, "utf8")).toBe('BETTER_AUTH_SECRET="custom-user-value"\n');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("skips local D1 migration when stamp matches and re-applies when migrations change", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-mig-"));
    try {
      fs.mkdirSync(path.join(tmp, "migrations"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "migrations", "0000_init.sql"),
        "CREATE TABLE t (id INT);",
        "utf8",
      );
      fs.writeFileSync(path.join(tmp, ".dev.vars"), 'BETTER_AUTH_SECRET="ok"\n', "utf8");
      fs.mkdirSync(path.join(tmp, ".cloudflare", "types"), { recursive: true });
      fs.writeFileSync(path.join(tmp, ".cloudflare", "types", "index.d.ts"), "// types", "utf8");

      const calls: string[][] = [];
      const execStep = (_bin: string, args: string[]) => {
        calls.push(args);
        // Simulate `cf d1 migrations apply --local` creating state/v3/d1
        const persistIdx = args.indexOf("--persist-to");
        const stateDir =
          persistIdx !== -1
            ? (args[persistIdx + 1] as string)
            : path.join(tmp, ".cloudflare", "state");
        fs.mkdirSync(path.join(stateDir, "v3", "d1"), { recursive: true });
      };

      const run1 = bootstrapLocalDev({ rootDir: tmp, includeI18n: false, quiet: true, execStep });
      expect(run1.migrations.applied).toBe(true);
      expect(calls).toHaveLength(1);

      // Second run with unchanged migrations skips D1 apply
      const run2 = ensureLocalD1Migrations({ rootDir: tmp, execStep });
      expect(run2.applied).toBe(false);
      expect(calls).toHaveLength(1);

      // Adding a new migration file invalidates the stamp and triggers apply
      fs.writeFileSync(
        path.join(tmp, "migrations", "0001_next.sql"),
        "ALTER TABLE t ADD x INT;",
        "utf8",
      );
      expect(computeMigrationsSignature(tmp)).toContain("0001_next.sql");
      const run3 = ensureLocalD1Migrations({ rootDir: tmp, execStep });
      expect(run3.applied).toBe(true);
      expect(calls).toHaveLength(2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("builds idempotent local demo seed SQL statements", () => {
    const statements = buildDevSeedStatements({
      adminPasswordHash: "hash-admin",
      memberPasswordHash: "hash-member",
      nowMs: 1_760_000_000_000,
    });
    expect(statements.length).toBeGreaterThanOrEqual(15);
    for (const stmt of statements) {
      expect(stmt).toMatch(/^INSERT OR IGNORE INTO /);
    }
    const joined = statements.join("\n");
    expect(joined).toContain("'dev_admin'");
    expect(joined).toContain("'dev_member'");
    expect(joined).toContain("navigation_items");
    expect(joined).toContain("news_posts");
    expect(joined).toContain("events");
    expect(joined).toContain("poll_questions");
    expect(joined).toContain("bookable_rooms");
  });

  it("resets local D1 state and optional .local/media cleanly via dev:reset", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-reset-"));
    try {
      fs.mkdirSync(path.join(tmp, "migrations"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "migrations", "0000_init.sql"), "SELECT 1;", "utf8");
      fs.writeFileSync(path.join(tmp, ".dev.vars"), 'BETTER_AUTH_SECRET="keep-me"\n', "utf8");
      fs.mkdirSync(path.join(tmp, ".cloudflare", "types"), { recursive: true });
      fs.writeFileSync(path.join(tmp, ".cloudflare", "types", "index.d.ts"), "// ok", "utf8");
      fs.mkdirSync(path.join(tmp, "src", "paraglide"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "src", "paraglide", "messages.js"), "// ok", "utf8");
      fs.mkdirSync(path.join(tmp, ".cloudflare", "state", "v3", "d1"), { recursive: true });
      fs.writeFileSync(path.join(tmp, ".cloudflare", "state", "stale.txt"), "old", "utf8");
      fs.mkdirSync(path.join(tmp, ".local", "media", "public"), { recursive: true });
      fs.writeFileSync(path.join(tmp, ".local", "media", "public", "a.png"), "img", "utf8");

      const calls: string[][] = [];
      const execStep = (_bin: string, args: string[]) => {
        calls.push(args);
        if (args.includes("migrations")) {
          fs.mkdirSync(path.join(tmp, ".cloudflare", "state", "v3", "d1"), { recursive: true });
        }
      };

      const keepMediaResult = resetLocalDevState({
        rootDir: tmp,
        keepMedia: true,
        quiet: true,
        execStep,
      });
      expect(keepMediaResult.removedMedia).toBe(false);
      expect(fs.existsSync(path.join(tmp, ".cloudflare", "state", "stale.txt"))).toBe(false);
      expect(fs.existsSync(path.join(tmp, ".local", "media", "public", "a.png"))).toBe(true);
      expect(fs.readFileSync(path.join(tmp, ".dev.vars"), "utf8")).toContain("keep-me");

      const fullResult = resetLocalDevState({
        rootDir: tmp,
        seed: true,
        quiet: true,
        execStep,
      });
      expect(fullResult.removedMedia).toBe(true);
      expect(fs.existsSync(path.join(tmp, ".local", "media"))).toBe(false);
      expect(calls.some((args) => args.includes("scripts/dev-seed.ts"))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Local dev email preview and media store", () => {
  it("formats clickable links, attachments, and truncated body in dev email previews", () => {
    const preview = formatDevEmailPreview({
      to: "dev@example.org",
      from: "Example <board@example.org>",
      subject: "[Example] Reset password",
      textBody:
        "Click https://localhost:5173/reset?token=abc. Or http://localhost:5173/events/demo!",
      attachmentNames: ["booking-1.ics"],
    });
    expect(preview).toContain("[dev:email]");
    expect(preview).toContain("dev@example.org");
    expect(preview).toContain("booking-1.ics");
    expect(preview).toContain("https://localhost:5173/reset?token=abc");
    expect(preview).toContain("http://localhost:5173/events/demo");
  });

  it("handles PUT, HEAD, GET (including Range), DELETE, and rejects traversal in dev media store", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-dev-media-"));
    try {
      expect(resolveDevMediaPaths(tmp, "/__dev/media/public/editor/hello.png")).not.toBeNull();
      expect(resolveDevMediaPaths(tmp, "/__dev/media/public/../secret.txt")).toBeNull();
      expect(resolveDevMediaPaths(tmp, "/__dev/media/public/editor/a.png.meta.json")).toBeNull();
      expect(resolveDevMediaPaths(tmp, "/__dev/media/other/file.png")).toBeNull();

      expect(buildLocalDevMediaPath("public", "public/editor/a b.png")).toBe(
        "/__dev/media/public/public/editor/a%20b.png",
      );
      expect(
        resolveLocalDevMediaOrigin({
          B2_ENDPOINT_URL: "",
          B2_REGION: "",
          B2_PUBLIC_BUCKET: "",
          B2_PRIVATE_BUCKET: "",
          B2_PUBLIC_PREFIX: "",
          B2_PRIVATE_PREFIX: "",
          BETTER_AUTH_URL: "http://localhost:5199",
        }),
      ).toBe("http://localhost:5199");

      const runReq = (
        method: string,
        url: string,
        opts: { headers?: Record<string, string>; body?: Buffer } = {},
      ) =>
        new Promise<{ status: number; headers: Record<string, string>; body: Buffer }>(
          (resolve) => {
            const req = new EventEmitter() as IncomingMessage & EventEmitter;
            req.method = method;
            req.url = url;
            req.headers = opts.headers ?? {};

            const headers: Record<string, string> = {};
            const chunks: Buffer[] = [];
            const res = new EventEmitter() as unknown as ServerResponse & {
              writableEnded: boolean;
              write: (chunk: Buffer | string) => boolean;
            };
            res.statusCode = 200;
            res.writableEnded = false;
            res.setHeader = (k: string, v: string | number | readonly string[]) => {
              headers[k.toLowerCase()] = String(v);
              return res;
            };
            res.write = (chunk: Buffer | string) => {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              return true;
            };
            res.end = ((chunk?: Buffer | string) => {
              if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              res.writableEnded = true;
              resolve({ status: res.statusCode, headers, body: Buffer.concat(chunks) });
              return res;
            }) as ServerResponse["end"];

            const handled = handleDevMediaRequest({ req, res, mediaRoot: tmp });
            expect(handled).toBe(true);
            if (method === "PUT") {
              if (opts.body) req.emit("data", opts.body);
              req.emit("end");
            }
          },
        );

      const payload = Buffer.from("0123456789abcdef");
      const putRes = await runReq("PUT", "/__dev/media/public/editor/sample.bin", {
        headers: { "content-type": "application/octet-stream" },
        body: payload,
      });
      expect(putRes.status).toBe(200);
      expect(putRes.headers.etag).toBeTruthy();

      const headRes = await runReq("HEAD", "/__dev/media/public/editor/sample.bin");
      expect(headRes.status).toBe(200);
      expect(headRes.headers["content-length"]).toBe("16");
      expect(headRes.headers["content-type"]).toBe("application/octet-stream");

      const rangeRes = await runReq("GET", "/__dev/media/public/editor/sample.bin", {
        headers: { range: "bytes=0-3" },
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.body.toString("utf8")).toBe("0123");

      const delRes = await runReq("DELETE", "/__dev/media/public/editor/sample.bin");
      expect(delRes.status).toBe(204);

      const missingRes = await runReq("HEAD", "/__dev/media/public/editor/sample.bin");
      expect(missingRes.status).toBe(404);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("ships a valid, executable setup-dev.sh script with clean help and option validation", async () => {
    const { spawnSync } = await import("node:child_process");
    const scriptPath = path.resolve(import.meta.dirname, "../../scripts/setup-dev.sh");
    expect(fs.existsSync(scriptPath)).toBe(true);

    const syntax = spawnSync("bash", ["-n", scriptPath], { encoding: "utf8" });
    expect(syntax.status, syntax.stderr).toBe(0);

    const help = spawnSync("bash", [scriptPath, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--associations-repo");
    expect(help.stdout).toContain("--associations-dir");
    expect(help.stdout).toContain("--assoc");
    expect(help.stdout).toContain("default: current directory");
    expect(help.stdout).not.toContain("infra");
    expect(help.stdout).not.toContain("~/code");

    const invalidAssoc = spawnSync("bash", [scriptPath, "--assoc", "INVALID_UPPER"], {
      encoding: "utf8",
    });
    expect(invalidAssoc.status).toBe(1);
    expect(invalidAssoc.stderr).toContain("Invalid --assoc value");

    const assocWithoutSource = spawnSync("bash", [scriptPath, "--assoc", "acme"], {
      encoding: "utf8",
    });
    expect(assocWithoutSource.status).toBe(1);
    expect(assocWithoutSource.stderr).toContain("requires either --associations-repo");
  });
});
