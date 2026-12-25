import fs from "node:fs";
import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { loadAssociationConfigFile, loadAssociationsDirectory } from "./associations/loader.ts";

const VIRTUAL_BUNDLE_ID = "virtual:association-bundle";
const RESOLVED_VIRTUAL_BUNDLE_ID = "\0virtual:association-bundle";

const STATIC_MIME_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".gif": "image/gif",
};

function loadExternalDevAssociations(): {
  primary: Record<string, unknown> | null;
  extra: Record<string, Record<string, unknown>>;
  assetsDirs: Record<string, string>;
  primaryAssetsDir: string | null;
} {
  let primary: Record<string, unknown> | null = null;
  let primaryAssetsDir: string | null = null;
  const extra: Record<string, Record<string, unknown>> = {};
  const assetsDirs: Record<string, string> = {};

  const dirEnv = process.env.ASSOCIATIONS_DIR?.trim();
  if (dirEnv) {
    const loaded = loadAssociationsDirectory(dirEnv);
    for (const [id, cfg] of Object.entries(loaded.configs)) {
      extra[id] = cfg as unknown as Record<string, unknown>;
    }
    Object.assign(assetsDirs, loaded.assetsDirs);
  }

  const singleEnv = process.env.ASSOCIATION_CONFIG_PATH?.trim();
  if (singleEnv) {
    const assetsOverride = process.env.ASSOCIATION_ASSETS_DIR?.trim() || undefined;
    const { config, assetsDir } = loadAssociationConfigFile(singleEnv, assetsOverride);
    primary = config as unknown as Record<string, unknown>;
    extra[config.id] = primary;
    if (assetsDir) {
      assetsDirs[config.id] = assetsDir;
      primaryAssetsDir = assetsDir;
    }
  } else if (process.env.ASSOCIATION_ID && extra[process.env.ASSOCIATION_ID]) {
    primary = extra[process.env.ASSOCIATION_ID] ?? null;
    primaryAssetsDir = assetsDirs[process.env.ASSOCIATION_ID] ?? null;
  }

  return { primary, extra, assetsDirs, primaryAssetsDir };
}

function associationBundlePlugin(command: "build" | "serve"): Plugin {
  const devData = command === "serve" ? loadExternalDevAssociations() : null;

  return {
    name: "date-platform-association-bundle",
    resolveId(id) {
      if (id !== VIRTUAL_BUNDLE_ID) return null;
      if (command === "build") {
        // Externalize to a sibling ES module inside the Worker bundle directory so
        // scripts/build-deploy-config.mjs can inject the target association's
        // config, inline hero SVG, and PDF mark without rebuilding the app.
        return { id: "./association-bundle.mjs", external: true };
      }
      return RESOLVED_VIRTUAL_BUNDLE_ID;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_BUNDLE_ID) return null;
      const data = devData ?? loadExternalDevAssociations();
      return [
        `export const bundledAssociationConfig = ${JSON.stringify(data.primary)};`,
        `export const bundledAssociations = ${JSON.stringify(data.extra)};`,
        "",
      ].join("\n");
    },
    writeBundle(options) {
      if (command !== "build" || this.environment?.name !== "ssr") return;
      const outDir = options.dir;
      if (!outDir) return;
      const bundlePath = path.join(outDir, "association-bundle.mjs");
      fs.writeFileSync(
        bundlePath,
        [
          "// Populated at deploy time by scripts/build-deploy-config.mjs.",
          "export const bundledAssociationConfig = null;",
          "export const bundledAssociations = {};",
          "",
        ].join("\n"),
        "utf8",
      );
    },
    configureServer(server) {
      if (!devData) return;
      server.middlewares.use((req, res, next) => {
        const reqUrl = req.url ?? "";
        if (!reqUrl.startsWith("/branding/")) {
          next();
          return;
        }
        const parsed = new URL(reqUrl, "http://localhost");
        const rel = parsed.pathname.slice("/branding/".length);
        if (!rel || rel.includes("..") || rel.includes("/") || rel.includes("\\")) {
          next();
          return;
        }

        // Determine active association assets dir (honoring ?assoc=<id> on referer).
        let assocId = process.env.ASSOCIATION_ID?.trim();
        const referer = req.headers.referer;
        if (referer) {
          try {
            const refAssoc = new URL(referer).searchParams.get("assoc");
            if (refAssoc && devData.assetsDirs[refAssoc]) {
              assocId = refAssoc;
            }
          } catch {
            // Ignore malformed referer
          }
        }

        const assetsDir =
          (assocId ? devData.assetsDirs[assocId] : undefined) ?? devData.primaryAssetsDir;
        if (!assetsDir) {
          next();
          return;
        }

        const filePath = path.resolve(assetsDir, rel);
        if (!filePath.startsWith(`${path.resolve(assetsDir)}${path.sep}`)) {
          next();
          return;
        }
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          next();
          return;
        }

        const ext = path.extname(filePath).toLowerCase();
        res.setHeader("Content-Type", STATIC_MIME_TYPES[ext] ?? "application/octet-stream");
        res.setHeader("Cache-Control", "no-cache");
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "@associations": path.resolve(import.meta.dirname, "./associations"),
    },
  },
  environments: {
    ssr: {
      optimizeDeps: {
        include: [
          "react",
          "react-dom",
          "react-dom/server",
          "react/jsx-runtime",
          "react/jsx-dev-runtime",
        ],
      },
    },
  },
  plugins: [
    associationBundlePlugin(command),
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/paraglide",
      // Vitest reads the generated files after build without the Paraglide Vite plugin.
      outputStructure: command === "build" ? "message-modules" : "locale-modules",
      emitTsDeclarations: true,
      // Language is a visitor preference, not part of a public URL.
      strategy: ["cookie", "baseLocale"],
      cookieSameSite: "lax",
      cookieSecure: "auto",
    }),
    cloudflare({
      viteEnvironment: { name: "ssr" },
      ...(process.env.CLOUDFLARE_PERSIST_STATE?.trim()
        ? { persistState: { path: process.env.CLOUDFLARE_PERSIST_STATE.trim() } }
        : {}),
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
}));
