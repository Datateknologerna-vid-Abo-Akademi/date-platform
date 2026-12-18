import type { PlatformEnv } from "@/platform/env";

export type AlertSeverity = "error" | "warn";

export interface OperationalAlertInput {
  event: string;
  severity?: AlertSeverity;
  summary: string;
  route?: string;
  fingerprint?: string;
  details?: Record<string, string | number | boolean | null | undefined>;
}

const ALERT_DEDUP_TTL_SECONDS = 300;
const ALERT_TIMEOUT_MS = 3000;

/**
 * Strips dynamic capability-token path segments (such as event management links
 * and alumni update links) before recording routes in logs, alerts, or dedup keys.
 */
export function normalizeRouteForTelemetry(pathname: string): string {
  return pathname
    .replace(/^(\/events\/[^/]+\/change\/)[^/]+/i, "$1[redacted]")
    .replace(/^(\/alumni\/update\/)[^/]+/i, "$1[redacted]")
    .replace(/^(\/api\/v1\/oauth\/register\/)[^/]+/i, "$1[redacted]");
}

/**
 * Strips common PII and secrets (emails, IBANs, bearer/JWT/HMAC tokens, platform
 * prefixed secrets, UUID tokens, long hex secrets, query strings) from operational
 * alert payloads before sending them to an external webhook.
 */
export function scrubPiiFromAlertText(input: string): string {
  return input
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
    .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g, "[redacted-iban]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, "Bearer [redacted-token]")
    .replace(/\b(?:dtp|dtr|dtcs|rat)_[A-Za-z0-9_-]{16,}\b/gi, "[redacted-token]")
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{8,})?\b/g,
      "[redacted-jwt]",
    )
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "[redacted-uuid]",
    )
    .replace(/\b[0-9a-f]{32,}\b/gi, "[redacted-hex]")
    .replace(/\?[^\s"']+/g, "?[redacted-query]")
    .slice(0, 600);
}

function isDisallowedWebhookHost(hostname: string): boolean {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    return true;
  }
  if (
    host === "::1" ||
    host === "::" ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80:")
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

export function isAllowedAlertWebhookUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (isDisallowedWebhookHost(parsed.hostname)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function buildAlertWebhookPayload(
  associationId: string,
  input: OperationalAlertInput,
): { content: string; text: string; event: string; association: string; severity: AlertSeverity } {
  const severity: AlertSeverity = input.severity ?? "error";
  const safeRoute = input.route
    ? scrubPiiFromAlertText(normalizeRouteForTelemetry(input.route))
    : "";
  const safeSummary = scrubPiiFromAlertText(input.summary);
  const detailParts: string[] = [];
  if (input.details) {
    for (const [key, val] of Object.entries(input.details)) {
      if (val === undefined || val === null) continue;
      detailParts.push(`${key}=${scrubPiiFromAlertText(String(val))}`);
    }
  }
  const routeSuffix = safeRoute ? ` (${safeRoute})` : "";
  const detailsSuffix = detailParts.length > 0 ? ` | ${detailParts.join(" ")}` : "";
  const message = `[date-platform:${associationId}] ${severity.toUpperCase()} ${input.event}${routeSuffix}: ${safeSummary}${detailsSuffix}`;
  return {
    content: message,
    text: message,
    event: input.event,
    association: associationId,
    severity,
  };
}

export interface AlertCacheLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

async function deliverOperationalAlert(
  env: Pick<PlatformEnv, "ASSOCIATION_ID" | "ALERT_WEBHOOK_URL"> & {
    CACHE?: AlertCacheLike;
  },
  input: OperationalAlertInput,
): Promise<boolean> {
  const webhookUrl = isAllowedAlertWebhookUrl(env.ALERT_WEBHOOK_URL);
  if (!webhookUrl) return false;

  const rawFingerprint =
    input.fingerprint ??
    `${input.event}:${input.route ? normalizeRouteForTelemetry(input.route) : ""}`;
  const fingerprint = scrubPiiFromAlertText(normalizeRouteForTelemetry(rawFingerprint)).slice(
    0,
    120,
  );
  const dedupKey = `alert:dedup:${env.ASSOCIATION_ID}:${fingerprint}`;
  if (env.CACHE) {
    try {
      const existing = await env.CACHE.get(dedupKey);
      if (existing) return false;
      await env.CACHE.put(dedupKey, "1", { expirationTtl: ALERT_DEDUP_TTL_SECONDS });
    } catch {
      // Never suppress alerts because KV is temporarily unavailable.
    }
  }

  const payload = buildAlertWebhookPayload(env.ASSOCIATION_ID, input);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ALERT_TIMEOUT_MS);
  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Dispatches a non-blocking, PII-scrubbed operational alert when
 * `ALERT_WEBHOOK_URL` is configured. Safe to call in request, queue, and cron
 * error paths without ever throwing.
 */
export function notifyOperationalAlert(
  env: Pick<PlatformEnv, "ASSOCIATION_ID" | "ALERT_WEBHOOK_URL"> & {
    CACHE?: AlertCacheLike;
  },
  input: OperationalAlertInput,
  ctx?: Pick<ExecutionContext, "waitUntil">,
): void {
  if (!isAllowedAlertWebhookUrl(env.ALERT_WEBHOOK_URL)) return;
  const promise = deliverOperationalAlert(env, input).catch(() => false);
  if (ctx) {
    ctx.waitUntil(promise);
  } else {
    void promise;
  }
}
