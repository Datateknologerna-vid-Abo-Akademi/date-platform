import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildAlertWebhookPayload,
  notifyOperationalAlert,
  scrubPiiFromAlertText,
} from "@/platform/observability/alerts";
import { buildRobotsTxt, renderSitemapXml } from "@/platform/seo/crawl";
import { buildDeployConfigObject } from "../../scripts/build-deploy-config.mjs";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Operational error alerting (PII scrubbing & deduplication)", () => {
  it("scrubs emails, IBANs, Bearer/JWT tokens, hex secrets, and query strings", () => {
    const raw =
      "Failed for alice@abo.fi IBAN FI2112345600000785 Bearer secretToken12345 " +
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.sig1234567890 " +
      "deadbeef0123456789abcdef01234567 /verify?token=topsecret";
    const scrubbed = scrubPiiFromAlertText(raw);
    expect(scrubbed).not.toContain("alice@abo.fi");
    expect(scrubbed).not.toContain("FI2112345600000785");
    expect(scrubbed).not.toContain("secretToken12345");
    expect(scrubbed).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(scrubbed).not.toContain("deadbeef0123456789abcdef01234567");
    expect(scrubbed).not.toContain("topsecret");
    expect(scrubbed).toContain("[redacted-email]");
    expect(scrubbed).toContain("[redacted-iban]");
    expect(scrubbed).toContain("Bearer [redacted-token]");
    expect(scrubbed).toContain("[redacted-jwt]");
    expect(scrubbed).toContain("[redacted-hex]");
    expect(scrubbed).toContain("?[redacted-query]");
  });

  it("formats Discord/Slack-compatible scrubbed alert payloads", () => {
    const payload = buildAlertWebhookPayload("date", {
      event: "api.unhandled_error",
      summary: "DB failed for bob@abo.fi",
      route: "/api/v1/events?secret=1",
      details: { attempts: 3 },
    });
    expect(payload.association).toBe("date");
    expect(payload.content).toBe(payload.text);
    expect(payload.content).toContain("[date-platform:date] ERROR api.unhandled_error");
    expect(payload.content).toContain("[redacted-email]");
    expect(payload.content).not.toContain("bob@abo.fi");
    expect(payload.content).not.toContain("secret=1");
  });

  it("skips delivery when ALERT_WEBHOOK_URL is missing or non-HTTPS and deduplicates via D1", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        pending.push(promise);
      },
    };

    notifyOperationalAlert(
      { ASSOCIATION_ID: "date", ALERT_WEBHOOK_URL: undefined },
      { event: "test", summary: "skip" },
      ctx,
    );
    notifyOperationalAlert(
      { ASSOCIATION_ID: "date", ALERT_WEBHOOK_URL: "http://insecure.example/hook" },
      { event: "test", summary: "skip" },
      ctx,
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Missing DB binding skips dedup gracefully without suppressing alerts.
    notifyOperationalAlert(
      { ASSOCIATION_ID: "date", ALERT_WEBHOOK_URL: "https://hooks.example.org/alerts" },
      { event: "worker.error", summary: "no-db", fingerprint: "fp-no-db" },
      ctx,
    );
    await Promise.all(pending.splice(0));
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const claims = new Map<string, number>();
    const db = {
      prepare() {
        return {
          bind(...params: unknown[]) {
            return {
              async first<T>() {
                const [id, _identifier, expiresAt, _createdAt, _updatedAt, nowMs] = params as [
                  string,
                  string,
                  number,
                  number,
                  number,
                  number,
                ];
                const existingExpiry = claims.get(id);
                if (existingExpiry !== undefined && existingExpiry > nowMs) {
                  return null;
                }
                claims.set(id, expiresAt);
                return { id } as T;
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const env = {
      ASSOCIATION_ID: "date" as const,
      ALERT_WEBHOOK_URL: "https://hooks.example.org/alerts",
      DB: db,
    };

    notifyOperationalAlert(
      env,
      { event: "worker.error", summary: "boom", fingerprint: "fp1" },
      ctx,
    );
    await Promise.all(pending.splice(0));
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Second alert with same fingerprint within TTL is deduplicated
    notifyOperationalAlert(
      env,
      { event: "worker.error", summary: "boom", fingerprint: "fp1" },
      ctx,
    );
    await Promise.all(pending.splice(0));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("Crawl metadata (robots.txt & sitemap.xml) and Queue DLQ config", () => {
  it("generates robots.txt disallowing private/admin routes and linking sitemap.xml", () => {
    const txt = buildRobotsTxt("https://kemistklubben.org/");
    expect(txt).toContain("User-agent: *");
    expect(txt).toContain("Disallow: /admin/");
    expect(txt).toContain("Disallow: /api/");
    expect(txt).toContain("Disallow: /_serverFn/");
    expect(txt).toContain("Disallow: /members/profile");
    expect(txt).toContain("Sitemap: https://kemistklubben.org/sitemap.xml");
  });

  it("renders valid deduplicated XML sitemap with XML escaping", () => {
    const xml = renderSitemapXml("https://datateknologerna.org/", [
      { path: "/" },
      { path: "/" },
      { path: "/events/foo&bar", lastmod: "2026-12-18" },
    ]);
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml.match(/<url>/g)).toHaveLength(2);
    expect(xml).toContain("<loc>https://datateknologerna.org/events/foo&amp;bar</loc>");
    expect(xml).toContain("<lastmod>2026-12-18</lastmod>");
  });

  it("wires deadLetterQueue into deploy config only when configured", () => {
    const base = {
      name: "date-platform",
      exports: {
        EventRegistrationRoom: { type: "durable-object", storage: "sqlite" },
      },
      env: {
        ASSOCIATION_ID: { type: "text", value: "date" },
      },
    };
    const commonEnv = {
      ASSOCIATION_ID: "date",
      D1_DATABASE_ID: "11111111-1111-4111-8111-111111111111",
      QUEUE_NAME: "date-platform-date-jobs",
    };

    const withoutDlq = buildDeployConfigObject({
      base,
      env: commonEnv,
    });
    expect(withoutDlq.merged.env).not.toHaveProperty("CACHE");
    const withoutQueueTrigger = withoutDlq.merged.triggers.find((t) => t.type === "queue");
    expect(withoutQueueTrigger).not.toHaveProperty("deadLetterQueue");

    const withDlq = buildDeployConfigObject({
      base,
      env: { ...commonEnv, DEAD_LETTER_QUEUE_NAME: "date-platform-date-dlq" },
    });
    const withQueueTrigger = withDlq.merged.triggers.find((t) => t.type === "queue");
    expect(withQueueTrigger).toMatchObject({
      type: "queue",
      name: "date-platform-date-jobs",
      maxRetries: 3,
      deadLetterQueue: "date-platform-date-dlq",
    });
  });
});
