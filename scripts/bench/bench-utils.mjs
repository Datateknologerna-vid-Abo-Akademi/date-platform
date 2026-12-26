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

export async function retryTransient(fn, label, maxAttempts = 5) {
  let lastRes = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fn();
    if (res.ok && res.data && (res.data.ok !== undefined || res.data.invariants)) {
      if (res.data.ok !== false || label === "Verify") return res.data;
    }
    lastRes = res;
    if (res.status === 404 || res.status === 500 || res.status === 502 || res.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    break;
  }
  throw new Error(`${label} failed (HTTP ${lastRes?.status}): ${JSON.stringify(lastRes?.data)}`);
}

export function isStressCell(cell) {
  return cell.isStress === true || (typeof cell.concurrency === "number" && cell.concurrency > 100);
}

export function hasValidLatencySample(summary) {
  return (
    summary !== null &&
    typeof summary === "object" &&
    typeof summary.count === "number" &&
    Number.isFinite(summary.count) &&
    summary.count > 0 &&
    typeof summary.p95 === "number" &&
    Number.isFinite(summary.p95) &&
    summary.p95 > 0
  );
}

export async function runCellWithRetry(name, runner, { retryDelayMs = 2000 } = {}) {
  let retried = false;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const cell = await runner();
      return { name, ...cell, retried, stopReason: "completed" };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      retried = attempt === 0;
      if (attempt === 0) {
        console.warn(`  [retry] ${name} threw transient error (${lastError}); retrying once...`);
        if (retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
      }
    }
  }
  return { name, retried, stopReason: "errored", error: lastError ?? "unknown error" };
}
