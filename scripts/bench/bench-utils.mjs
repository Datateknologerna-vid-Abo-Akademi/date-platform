/**
 * Shared latency statistics, HTTP request, and CLI list parsing helpers
 * for the permanent remote EU Cloudflare benchmark runners.
 */

export const DEFAULT_HTTP_TIMEOUT_MS = 30_000;

export function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return Number(sortedValues[idx].toFixed(2));
}

export function summarizeLatency(values) {
  if (values.length === 0) {
    return { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: Number(sorted[0].toFixed(2)),
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    mean: Number((sum / sorted.length).toFixed(2)),
  };
}

export function parseIntList(raw, fallback, { allowZero = false } = {}) {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = raw
    .split(",")
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n) && (allowZero ? n >= 0 : n > 0));
  return parsed.length > 0 ? parsed : fallback;
}

export async function benchRequest(
  baseUrl,
  token,
  method,
  routePath,
  body,
  { extraHeaders = null, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();
  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(extraHeaders ?? {}),
    };
    const response = await fetch(`${baseUrl}${routePath}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const clientMs = Number((performance.now() - startedAt).toFixed(2));
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { rawText: text.slice(0, 300) };
    }
    return {
      status: response.status,
      ok: response.ok,
      clientMs,
      serverMs: typeof data?.serverMs === "number" ? data.serverMs : null,
      data,
      transportError: null,
    };
  } catch (error) {
    return {
      status: 0,
      ok: false,
      clientMs: Number((performance.now() - startedAt).toFixed(2)),
      serverMs: null,
      data: null,
      transportError: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}
