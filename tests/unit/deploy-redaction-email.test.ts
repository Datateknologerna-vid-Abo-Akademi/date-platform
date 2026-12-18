import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { sendEmail } from "@/platform/email";
import type { PlatformEnv } from "@/platform/env";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import { REDACTED, redactStructuredObject } from "@/platform/security/redaction";
import { stripHtmlToPlaintext } from "@/platform/seo/og-meta";

function runBuildDeployConfigObject(input: {
  base: Record<string, unknown>;
  fileConfig: Record<string, unknown>;
  env: Record<string, string>;
}): {
  merged: {
    triggers: Array<{ type: string; schedule?: string }>;
    env: Record<string, { type: string; value?: string }>;
  };
} {
  const scriptPath = path.resolve(import.meta.dirname, "../../scripts/build-deploy-config.mjs");
  const evalCode = `
    import { pathToFileURL } from "node:url";
    const mod = await import(pathToFileURL(process.argv[2]).href);
    const input = JSON.parse(process.argv[3]);
    process.stdout.write(JSON.stringify(mod.buildDeployConfigObject(input)));
  `;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", evalCode, "eval-runner", scriptPath, JSON.stringify(input)],
    { encoding: "utf8", timeout: 10_000 },
  );
  if (result.status !== 0) {
    throw new Error(`buildDeployConfigObject failed: ${result.stderr}`);
  }
  return JSON.parse(result.stdout) as {
    merged: {
      triggers: Array<{ type: string; schedule?: string }>;
      env: Record<string, { type: string; value?: string }>;
    };
  };
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("Deploy config, log redaction, OG entities, and email safety", () => {
  it("keeps deploy bundle scripts/lib in CI artifact paths", () => {
    const ciYaml = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../.github/workflows/ci.yml"),
      "utf8",
    );
    expect(ciYaml).toContain("scripts/build-deploy-config.mjs");
    expect(ciYaml).toContain("scripts/lib");
  });

  it("preserves cron triggers and defaults when GitHub Actions passes empty env strings", () => {
    const base = {
      env: {
        ASSOCIATION_ID: { type: "text", value: "date" },
        ENABLE_LANGUAGE_FEATURES: { type: "text", value: "false" },
        PUBLIC_SITE_URL: { type: "text", value: "https://datateknologerna.org" },
        B2_PUBLIC_CUSTOM_DOMAIN: { type: "text", value: "cdn.example.org" },
        B2_PRIVATE_CUSTOM_DOMAIN: { type: "text", value: "private.example.org" },
      },
      triggers: [{ type: "scheduled", schedule: "0 3 * * *" }],
      exports: {
        EventRegistrationRoom: { type: "durable-object", storage: "sqlite" },
      },
    };

    const { merged } = runBuildDeployConfigObject({
      base,
      fileConfig: {
        associationId: "date",
        d1DatabaseId: "11111111-1111-4111-8111-111111111111",
        kvNamespaceId: "22222222222222222222222222222222",
      },
      env: {
        CRON_TRIGGERS: "",
        ENABLE_LANGUAGE_FEATURES: "",
        B2_PUBLIC_CUSTOM_DOMAIN: "",
        B2_PRIVATE_CUSTOM_DOMAIN: "",
      },
    });

    expect(merged.triggers.filter((t) => t.type === "scheduled").map((t) => t.schedule)).toEqual([
      "0 3 * * *",
    ]);
    expect(merged.env.ENABLE_LANGUAGE_FEATURES?.value).toBe("false");
    expect(merged.env.B2_PUBLIC_CUSTOM_DOMAIN?.value).toBe("cdn.example.org");
    expect(merged.env.B2_PRIVATE_CUSTOM_DOMAIN?.value).toBe("private.example.org");

    const disabled = runBuildDeployConfigObject({
      base,
      fileConfig: {
        associationId: "date",
        d1DatabaseId: "11111111-1111-4111-8111-111111111111",
        kvNamespaceId: "22222222222222222222222222222222",
      },
      env: { CRON_TRIGGERS: "none" },
    });
    expect(disabled.merged.triggers.filter((t) => t.type === "scheduled")).toEqual([]);
  });

  it("redacts values beyond recursion depth limit instead of returning raw data", () => {
    let deep: Record<string, unknown> = { password: "top-secret-password", leaf: "raw-value" };
    for (let i = 0; i < 10; i++) {
      deep = { nested: deep };
    }
    const redacted = redactStructuredObject(deep);
    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain("top-secret-password");
    expect(serialized).not.toContain("raw-value");
    expect(serialized).toContain(REDACTED);
  });

  it("decodes common HTML entities in OG plaintext descriptions", () => {
    expect(
      stripHtmlToPlaintext(
        "<p>Kaffe &amp; bulle &nbsp; i &Aring;bo &quot;2026&quot; &#39;ok&#39; &lt;tag&gt;</p>",
        200,
      ),
    ).toBe("Kaffe & bulle i Åbo \"2026\" 'ok' <tag>");
  });

  it("returns empty string for invalid Helsinki local date-time strings", () => {
    expect(helsinkiLocalToIso("2026-07-01T12:00")).toBe("2026-07-01T09:00:00.000Z");
    expect(helsinkiLocalToIso("2026-07-01Txx:yy")).toBe("");
    expect(helsinkiLocalToIso("2026-07-01T25:00")).toBe("");
    expect(helsinkiLocalToIso("2026-07-01T12:99")).toBe("");
    expect(helsinkiLocalToIso("2026-02-31T12:00")).toBe("");
  });

  it("strips header newlines in sendEmail and maps Resend network errors to retryable", async () => {
    const send = vi.fn(async () => ({ messageId: "cf-1" }));
    const cfEnv = {
      ASSOCIATION_ID: "date",
      EMAIL_FROM: "DaTe <no-reply@example.org>\r\nBcc: evil@example.org",
      EMAIL: { send },
    } as unknown as PlatformEnv;

    const cfRes = await sendEmail(cfEnv, {
      to: "user@example.org\r\nCc: evil@example.org",
      subject: "Hello\r\nBcc: evil@example.org",
      textBody: "Body",
    });
    expect(cfRes).toEqual({ ok: true, providerMessageId: "cf-1", provider: "cloudflare" });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "user@example.orgCc: evil@example.org",
        subject: "Hello Bcc: evil@example.org",
      }),
    );

    globalThis.fetch = vi.fn(async () => {
      throw new Error("network timeout");
    }) as unknown as typeof fetch;

    const resendEnv = {
      ASSOCIATION_ID: "date",
      EMAIL_API_KEY: "re_test_key",
      EMAIL_FROM: "DaTe <no-reply@example.org>",
    } as unknown as PlatformEnv;
    const resendRes = await sendEmail(resendEnv, {
      to: "user@example.org",
      subject: "Hello",
      textBody: "Body",
    });
    expect(resendRes).toEqual({ ok: false, reason: "retryable", provider: "resend" });
  });
});
