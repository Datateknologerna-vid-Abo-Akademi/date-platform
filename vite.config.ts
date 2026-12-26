import fs from "node:fs";
import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import {
  BRANDING_MIME_TYPES,
  type ExternalDevAssociations,
  loadExternalDevAssociations,
  resolveDevBrandingAssetFile,
} from "./associations/dev-loader.ts";
import { handleDevMediaRequest } from "./scripts/lib/dev-media-store.mjs";

const VIRTUAL_BUNDLE_ID = "virtual:association-bundle";
const RESOLVED_VIRTUAL_BUNDLE_ID = "\0virtual:association-bundle";

function logDevAssociationSummary(data: ExternalDevAssociations, server?: ViteDevServer): void {
  const logger = server?.config.logger;
  const info = (msg: string) => (logger ? logger.info(msg) : console.info(msg));
  const warn = (msg: string) => (logger ? logger.warn(msg) : console.warn(msg));

  for (const err of data.errors) {
    warn(`[association] ${err}`);
  }

  const loadedIds = Object.keys(data.extra).sort();
  if (loadedIds.length === 0) {
    info("[association] Using built-in default demo config (no external config loaded).");
    return;
  }

  const activeId = data.primaryId ?? "default";
  const previewHints = loadedIds.map((id) => `/?assoc=${id}`).join(", ");
  info(
    `[association] Active: "${activeId}" | Loaded external: ${loadedIds.join(", ")} (switch via ${previewHints}, reset via /?assoc=default)`,
  );
}

function associationBundlePlugin(command: "build" | "serve"): Plugin {
  const rootDir = import.meta.dirname;
  let devData: ExternalDevAssociations | null =
    command === "serve" ? loadExternalDevAssociations({ rootDir }) : null;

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
      const data = devData ?? loadExternalDevAssociations({ rootDir });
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

      const watchedPaths = new Set<string>();
      const syncWatches = (data: ExternalDevAssociations) => {
        const candidates = [
          ...data.watchPaths,
          path.join(rootDir, ".local", "association"),
          path.join(rootDir, ".local", "associations"),
        ];
        for (const watchPath of candidates) {
          if (watchedPaths.has(watchPath)) continue;
          if (!fs.existsSync(watchPath)) continue;
          server.watcher.add(watchPath);
          watchedPaths.add(watchPath);
        }
      };

      syncWatches(devData);
      logDevAssociationSummary(devData, server);

      let reloadTimer: ReturnType<typeof setTimeout> | null = null;
      const isAssociationWatchPath = (changedFile: string): boolean => {
        const resolved = path.resolve(changedFile);
        for (const watchPath of watchedPaths) {
          const base = path.resolve(watchPath);
          if (resolved === base || resolved.startsWith(`${base}${path.sep}`)) {
            return true;
          }
        }
        return false;
      };

      const scheduleAssociationReload = (changedFile: string) => {
        if (!isAssociationWatchPath(changedFile)) return;
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          devData = loadExternalDevAssociations({ rootDir });
          syncWatches(devData);
          logDevAssociationSummary(devData, server);

          // Invalidate virtual:association-bundle across every Vite environment (SSR worker + client).
          for (const env of Object.values(server.environments)) {
            const mod = env.moduleGraph.getModuleById(RESOLVED_VIRTUAL_BUNDLE_ID);
            if (mod) {
              env.moduleGraph.invalidateModule(mod);
            }
          }
          server.ws.send({ type: "full-reload" });
        }, 80);
      };

      server.watcher.on("change", scheduleAssociationReload);
      server.watcher.on("add", scheduleAssociationReload);
      server.watcher.on("unlink", scheduleAssociationReload);

      server.middlewares.use((req, res, next) => {
        if (
          handleDevMediaRequest({
            req,
            res,
            mediaRoot: path.join(rootDir, ".local", "media"),
          })
        ) {
          return;
        }
        const reqUrl = req.url ?? "";
        if (reqUrl === "/__dev/associations" || reqUrl.startsWith("/__dev/associations?")) {
          const loaded = devData ? Object.values(devData.extra) : [];
          const associations =
            loaded.length > 0
              ? [
                  { id: "default", name: "Default Demo" },
                  ...loaded
                    .filter((cfg) => cfg.id !== "default")
                    .map((cfg) => ({ id: cfg.id, name: cfg.shortName || cfg.name }))
                    .sort((a, b) => a.id.localeCompare(b.id)),
                ]
              : [];
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(
            JSON.stringify({
              primaryId: devData?.primaryId ?? null,
              associations,
            }),
          );
          return;
        }
        if (!reqUrl.startsWith("/branding/") || !devData) {
          next();
          return;
        }
        const parsed = new URL(reqUrl, "http://localhost");
        const relPath = parsed.pathname.slice("/branding/".length);
        const filePath = resolveDevBrandingAssetFile({
          relPath,
          devData,
          refererHeader: req.headers.referer,
          cookieHeader: req.headers.cookie,
        });
        if (!filePath) {
          next();
          return;
        }

        const ext = path.extname(filePath).toLowerCase();
        res.setHeader("Content-Type", BRANDING_MIME_TYPES[ext] ?? "application/octet-stream");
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
