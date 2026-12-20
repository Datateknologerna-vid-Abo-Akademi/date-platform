import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { PlatformEnv } from "@/platform/env";
import {
  derivedOutboxId,
  type QueueJobContext,
  runIdempotentQueueJob,
} from "@/platform/jobs/handler-utils";
import { QUEUE_JOB_RETRY_DELAY_SECONDS } from "@/platform/jobs/idempotency";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONSUMER_PATH = path.join(ROOT, "src/platform/jobs/consumer.ts");

function extractImportSpecifiers(source: string): string[] {
  const matches = source.matchAll(/from\s+["']([^"']+)["']/g);
  return Array.from(matches, (match) => match[1] ?? "");
}

function createFakeIdempotencyDb(initialStatus?: "completed" | "processing") {
  const rows = new Map<string, { status: string; updatedAt: number }>();
  if (initialStatus) {
    rows.set("test.job:msg-1", { status: initialStatus, updatedAt: Date.now() });
  }
  const deletedKeys: string[] = [];
  const completedKeys: string[] = [];

  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>() {
              if (
                sql.includes("INSERT INTO job_idempotency") &&
                sql.includes("ON CONFLICT(key) DO NOTHING")
              ) {
                const key = String(params[0]);
                if (rows.has(key)) return null;
                rows.set(key, { status: "processing", updatedAt: Number(params[3]) });
                return { key } as T;
              }
              if (sql.includes("SELECT status, updated_at FROM job_idempotency")) {
                const key = String(params[0]);
                const row = rows.get(key);
                if (!row) return null;
                return { status: row.status, updated_at: row.updatedAt } as T;
              }
              return null;
            },
            async run() {
              if (sql.includes("status = 'completed'")) {
                const key = String(params[0]);
                rows.set(key, { status: "completed", updatedAt: Number(params[3]) });
                completedKeys.push(key);
              } else if (sql.includes("DELETE FROM job_idempotency")) {
                const key = String(params[0]);
                rows.delete(key);
                deletedKeys.push(key);
              }
              return { success: true };
            },
          };
        },
      };
    },
  };

  return { db, rows, deletedKeys, completedKeys };
}

describe("Queue handler delegation architecture", () => {
  const consumerSource = fs.readFileSync(CONSUMER_PATH, "utf8");
  const imports = extractImportSpecifiers(consumerSource);

  it("keeps src/platform/jobs/consumer.ts free of feature schemas and direct DB table imports", () => {
    const schemaImports = imports.filter(
      (specifier) =>
        /^@\/features\/[^/]+\/schema(?:\.ts)?$/.test(specifier) ||
        specifier.endsWith("/schema") ||
        specifier === "drizzle-orm" ||
        specifier === "@/platform/database",
    );
    expect(schemaImports).toEqual([]);
  });

  it("only imports feature queue handlers from feature jobs entrypoints", () => {
    const featureImports = imports.filter((specifier) => specifier.startsWith("@/features/"));
    expect(featureImports.length).toBeGreaterThanOrEqual(5);
    const nonJobFeatureImports = featureImports.filter(
      (specifier) => !/^@\/features\/[^/]+\/jobs$/.test(specifier),
    );
    expect(nonJobFeatureImports).toEqual([]);
  });

  it("keeps src/platform/jobs/consumer.ts a thin dispatcher", () => {
    const lineCount = consumerSource.trimEnd().split("\n").length;
    expect(lineCount).toBeLessThanOrEqual(150);
  });
});

describe("Queue job handler utilities", () => {
  it("formats derived outbox IDs deterministically", () => {
    expect(derivedOutboxId("booking.confirmation", "outbox:abc")).toBe(
      "derived:booking.confirmation:outbox:abc",
    );
  });

  it("claims, completes, skips duplicates, and releases claims on retry or error", async () => {
    const fresh = createFakeIdempotencyDb();
    const freshContext: QueueJobContext = {
      env: { DB: fresh.db, ASSOCIATION_ID: "date" } as unknown as PlatformEnv,
      messageId: "msg-1",
      messageKey: "msg-1",
    };
    const onCompleted = vi.fn();
    const okOutcome = await runIdempotentQueueJob(freshContext, "test.job", async () => ({
      action: "complete",
      onCompleted,
    }));
    expect(okOutcome).toBe("ack");
    expect(fresh.completedKeys).toEqual(["test.job:msg-1"]);
    expect(onCompleted).toHaveBeenCalledTimes(1);

    const onDuplicate = vi.fn();
    const dupOutcome = await runIdempotentQueueJob(
      freshContext,
      "test.job",
      async () => {
        throw new Error("should not execute");
      },
      { onDuplicate },
    );
    expect(dupOutcome).toBe("ack");
    expect(onDuplicate).toHaveBeenCalledTimes(1);

    const inFlight = createFakeIdempotencyDb("processing");
    const inFlightContext: QueueJobContext = {
      env: { DB: inFlight.db, ASSOCIATION_ID: "date" } as unknown as PlatformEnv,
      messageId: "msg-1",
      messageKey: "msg-1",
    };
    const inFlightOutcome = await runIdempotentQueueJob(inFlightContext, "test.job", async () => {
      throw new Error("should not execute");
    });
    expect(inFlightOutcome).toEqual({
      action: "retry",
      delaySeconds: QUEUE_JOB_RETRY_DELAY_SECONDS,
    });

    const retryable = createFakeIdempotencyDb();
    const retryableContext: QueueJobContext = {
      env: { DB: retryable.db, ASSOCIATION_ID: "date" } as unknown as PlatformEnv,
      messageId: "msg-1",
      messageKey: "msg-1",
    };
    const retryOutcome = await runIdempotentQueueJob(
      retryableContext,
      "test.job",
      async () => "retry",
    );
    expect(retryOutcome).toBe("retry");
    expect(retryable.deletedKeys).toEqual(["test.job:msg-1"]);

    const failing = createFakeIdempotencyDb();
    const failingContext: QueueJobContext = {
      env: { DB: failing.db, ASSOCIATION_ID: "date" } as unknown as PlatformEnv,
      messageId: "msg-1",
      messageKey: "msg-1",
    };
    await expect(
      runIdempotentQueueJob(failingContext, "test.job", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(failing.deletedKeys).toEqual(["test.job:msg-1"]);
  });
});
