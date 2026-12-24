/**
 * Cloudflare REST API helpers for D1 database export (polling) and auth/account
 * resolution. Never logs tokens, headers, or signed download URLs.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID_RE = /^[0-9a-f]{32}$/i;

function resolveCfConfigPath({ homeDir = os.homedir(), xdgConfigHome, profile = "default" } = {}) {
  const baseDir = xdgConfigHome?.trim() ? xdgConfigHome.trim() : path.join(homeDir, ".config");
  return path.join(baseDir, "cloudflare", "config", `${profile}.json`);
}

/**
 * Resolves a Cloudflare Bearer token from `CLOUDFLARE_API_TOKEN` first, falling
 * back to the local `cf` CLI OAuth config (`oauth_token` / `access_token`).
 */
export function resolveCloudflareToken({
  env = process.env,
  homeDir = os.homedir(),
  xdgConfigHome = env?.XDG_CONFIG_HOME,
  profile = "default",
} = {}) {
  const envToken =
    typeof env?.CLOUDFLARE_API_TOKEN === "string" ? env.CLOUDFLARE_API_TOKEN.trim() : "";
  if (envToken) {
    return { token: envToken, source: "env" };
  }

  const configPath = resolveCfConfigPath({ homeDir, xdgConfigHome, profile });
  if (fs.existsSync(configPath)) {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const oauthToken =
      typeof parsed?.oauth_token === "string" && parsed.oauth_token.trim()
        ? parsed.oauth_token.trim()
        : typeof parsed?.access_token === "string" && parsed.access_token.trim()
          ? parsed.access_token.trim()
          : "";
    if (oauthToken) {
      return { token: oauthToken, source: "cf-config" };
    }
  }

  throw new Error(
    "Missing Cloudflare credentials. Set CLOUDFLARE_API_TOKEN or sign in with `cf auth login`.",
  );
}

/**
 * Resolves a Cloudflare account ID from explicit `--account-id`, `CLOUDFLARE_ACCOUNT_ID`,
 * or by querying `/client/v4/accounts` when the token has access to a single account.
 */
export async function resolveCloudflareAccountId({
  accountId,
  token,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const candidate =
    (typeof accountId === "string" ? accountId.trim() : "") ||
    (typeof env?.CLOUDFLARE_ACCOUNT_ID === "string" ? env.CLOUDFLARE_ACCOUNT_ID.trim() : "");
  if (candidate) {
    if (!ACCOUNT_ID_RE.test(candidate)) {
      throw new Error("Invalid Cloudflare account ID format (expected 32-char hex).");
    }
    return candidate;
  }

  if (!token) {
    throw new Error("Cannot resolve Cloudflare account ID without a token.");
  }

  const response = await fetchImpl(`${CLOUDFLARE_API_BASE}/accounts?per_page=50`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`Cloudflare /accounts lookup failed (HTTP ${response.status}).`);
  }

  const body = await response.json();
  const accounts = Array.isArray(body?.result) ? body.result : [];
  if (accounts.length === 1 && typeof accounts[0]?.id === "string") {
    return accounts[0].id;
  }
  if (accounts.length === 0) {
    throw new Error(
      "No Cloudflare accounts returned for credentials. Pass --account-id or set CLOUDFLARE_ACCOUNT_ID.",
    );
  }
  throw new Error(
    `Multiple Cloudflare accounts (${accounts.length}) found. Specify --account-id or set CLOUDFLARE_ACCOUNT_ID.`,
  );
}

function formatCloudflareApiErrors(body) {
  if (!body || typeof body !== "object") return "Unknown Cloudflare API error";
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    return body.errors
      .map((err) => `${err?.code ?? "err"}: ${String(err?.message ?? "unknown")}`)
      .join("; ");
  }
  if (typeof body?.result?.error === "string" && body.result.error) {
    return body.result.error;
  }
  return "Unknown Cloudflare API error";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Exports a remote Cloudflare D1 database via the official `/d1/database/{id}/export`
 * polling REST API and downloads the resulting SQL dump without ever logging
 * tokens or signed R2 URLs.
 */
export async function exportRemoteD1Sql({
  accountId,
  databaseId,
  token,
  pollIntervalMs = 2000,
  timeoutMs = 10 * 60 * 1000,
  fetchImpl = globalThis.fetch,
}) {
  if (!accountId || !databaseId || !token) {
    throw new Error("exportRemoteD1Sql requires accountId, databaseId, and token.");
  }

  const exportUrl = `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/export`;
  const deadline = Date.now() + timeoutMs;
  let currentBookmark = null;
  let attempts = 0;

  while (true) {
    attempts++;
    const payload = currentBookmark
      ? { output_format: "polling", current_bookmark: currentBookmark }
      : { output_format: "polling" };

    const response = await fetchImpl(exportUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });

    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok || body?.success === false) {
      throw new Error(
        `Cloudflare D1 export failed (HTTP ${response.status}): ${formatCloudflareApiErrors(body)}`,
      );
    }

    const result = body?.result ?? {};
    if (typeof result.at_bookmark === "string" && result.at_bookmark) {
      currentBookmark = result.at_bookmark;
    }

    if (result.status === "complete") {
      const signedUrl = result?.result?.signed_url;
      if (typeof signedUrl !== "string" || !signedUrl.startsWith("https://")) {
        throw new Error(
          "Cloudflare D1 export completed without a valid HTTPS signed download URL.",
        );
      }

      const downloadRes = await fetchImpl(signedUrl, { method: "GET" });
      if (!downloadRes.ok) {
        throw new Error(`Failed to download D1 export artifact (HTTP ${downloadRes.status}).`);
      }
      const sql = await downloadRes.text();
      return {
        sql,
        bookmark: currentBookmark,
        filename: typeof result?.result?.filename === "string" ? result.result.filename : null,
        pollAttempts: attempts,
      };
    }

    if (result.status === "error") {
      throw new Error(
        `Cloudflare D1 export reported error: ${String(result.error ?? "unknown error")}`,
      );
    }

    if (Date.now() >= deadline) {
      throw new Error(`Cloudflare D1 export timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }

    await sleep(pollIntervalMs);
  }
}
