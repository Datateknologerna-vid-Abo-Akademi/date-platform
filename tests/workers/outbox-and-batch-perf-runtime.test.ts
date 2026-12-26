import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  getAdminMemberAccessSummaries,
  searchAdminMembers,
} from "@/features/members/services/queries";
import { newsCategories, newsPosts } from "@/features/pages/schema";
import {
  listPublishedNewsByAuthor,
  listPublishedNewsDirectory,
} from "@/features/pages/services/news";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { drainJobOutbox, prepareOutboxEntry } from "@/platform/jobs/outbox";
import { jobOutbox } from "@/platform/jobs/schema";
import type { PlatformJob } from "@/platform/jobs/types";
import { testEnv } from "./setup";

function wrapCountingDb(db: D1Database): {
  db: D1Database;
  getCalls: () => number;
  reset: () => void;
} {
  let calls = 0;
  const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...args: unknown[]) => wrapStmt(target.bind(...args));
        }
        if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            calls++;
            return (target[prop] as (...a: unknown[]) => unknown)(...args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

  const wrapped = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (query: string) => wrapStmt(target.prepare(query));
      }
      if (prop === "batch") {
        return (stmts: D1PreparedStatement[]) => {
          calls++;
          return target.batch(stmts);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    db: wrapped,
    getCalls: () => calls,
    reset: () => {
      calls = 0;
    },
  };
}

describe("Batched outbox drainer, pagination, and composite indexes", () => {
  it("drains >100 outbox rows via JOBS.sendBatch in O(1) D1 round trips while isolating invalid payloads", async () => {
    await testEnv.DB.prepare("DELETE FROM job_outbox").run();
    const now = new Date();
    const dueAt = new Date(now.getTime() - 10_000);
    const db = createDb(testEnv.DB);

    const entries = Array.from({ length: 112 }, (_, index) =>
      prepareOutboxEntry(
        {
          type: "email.send",
          to: `batch-outbox-${index}@example.org`,
          subject: `Batch #${index}`,
          textBody: "Batched drain test",
          locale: "sv",
        },
        { id: `batch_outbox_${index}`, now: dueAt, initialDelayMs: 0 },
      ),
    );

    for (let i = 0; i < entries.length; i += 8) {
      const chunk = entries.slice(i, i + 8);
      await db.insert(jobOutbox).values(
        chunk.map((entry) => ({
          id: entry.id,
          jobType: entry.jobType,
          payloadJson: entry.payloadJson,
          recipientEmail: entry.recipientEmail,
          subjectEmail: entry.subjectEmail,
          status: "pending" as const,
          attempts: 0,
          nextAttemptAt: dueAt,
          createdAt: dueAt,
          updatedAt: dueAt,
        })),
      );
    }

    // Insert 1 corrupted payload row to confirm invalid entries fail cleanly alongside sendBatch.
    await db.insert(jobOutbox).values({
      id: "batch_outbox_corrupt",
      jobType: "email.send",
      payloadJson: "{invalid-json",
      recipientEmail: "corrupt@example.org",
      subjectEmail: null,
      status: "pending",
      attempts: 0,
      nextAttemptAt: dueAt,
      createdAt: dueAt,
      updatedAt: dueAt,
    });

    const sendBatchSizes: number[] = [];
    const sentBodies: PlatformJob[] = [];
    const sendSingleCalls: PlatformJob[] = [];
    const counter = wrapCountingDb(testEnv.DB);

    const env = {
      ...testEnv,
      DB: counter.db,
      JOBS: {
        send: async (job: PlatformJob) => {
          sendSingleCalls.push(job);
        },
        sendBatch: async (batch: Iterable<{ body: PlatformJob }>) => {
          const arr = Array.from(batch);
          sendBatchSizes.push(arr.length);
          for (const item of arr) sentBodies.push(item.body);
        },
      },
    } as unknown as PlatformEnv;

    const summary = await drainJobOutbox(env, undefined, { limit: 150, now });

    expect(summary).toEqual({
      scanned: 113,
      claimed: 113,
      dispatched: 112,
      retried: 0,
      failed: 1,
    });
    expect(sendSingleCalls).toHaveLength(0);
    expect(sendBatchSizes).toEqual([100, 12]);
    expect(sentBodies).toHaveLength(112);
    // 1 SELECT + 1 DB.batch(claims) + 1 invalid failure update + 1 DB.batch(dispatched) = 4 D1 round trips.
    expect(counter.getCalls()).toBeLessThanOrEqual(5);

    const corruptRows = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.id, "batch_outbox_corrupt"));
    expect(corruptRows[0]?.status).toBe("failed");
    expect(corruptRows[0]?.payloadJson).toBe("{}");
    expect(corruptRows[0]?.recipientEmail).toBeNull();

    const sampleDispatched = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.id, "batch_outbox_111"));
    expect(sampleDispatched[0]?.status).toBe("dispatched");
    expect(sampleDispatched[0]?.payloadJson).toBe("{}");
    expect(sampleDispatched[0]?.recipientEmail).toBeNull();
  });

  it("splits sendBatch by 256 KB wire byte budget and isolates individually oversized messages", async () => {
    await testEnv.DB.prepare("DELETE FROM job_outbox").run();
    const now = new Date();
    const dueAt = new Date(now.getTime() - 10_000);
    const db = createDb(testEnv.DB);
    const encoder = new TextEncoder();

    // 1. Reproduce 100 synthetic emails with 3 KB body each (~320 KB total > 256 KB limit).
    const body3Kb = "x".repeat(3072);
    const entries = Array.from({ length: 100 }, (_, index) =>
      prepareOutboxEntry(
        {
          type: "email.send",
          to: `sized-outbox-${index}@example.org`,
          subject: `Sized #${index}`,
          textBody: body3Kb,
          locale: "sv",
        },
        { id: `sized_outbox_${index}`, now: dueAt, initialDelayMs: 0 },
      ),
    );
    for (let i = 0; i < entries.length; i += 8) {
      await db.insert(jobOutbox).values(
        entries.slice(i, i + 8).map((entry) => ({
          id: entry.id,
          jobType: entry.jobType,
          payloadJson: entry.payloadJson,
          recipientEmail: entry.recipientEmail,
          subjectEmail: entry.subjectEmail,
          status: "pending" as const,
          attempts: 0,
          nextAttemptAt: dueAt,
          createdAt: dueAt,
          updatedAt: dueAt,
        })),
      );
    }

    const batchByteSizes: number[] = [];
    const batchCounts: number[] = [];
    const dispatchedPayloads: PlatformJob[] = [];
    const strictQueueEnv = {
      ...testEnv,
      JOBS: {
        send: async (job: PlatformJob) => {
          const bytes = encoder.encode(JSON.stringify(job)).byteLength;
          if (bytes > 128 * 1024) {
            throw new Error("Queue message exceeds 128 KB limit");
          }
          dispatchedPayloads.push(job);
        },
        sendBatch: async (batch: Iterable<{ body: PlatformJob }>) => {
          const arr = Array.from(batch);
          if (arr.length > 100) {
            throw new Error("Queue sendBatch exceeds 100 message limit");
          }
          const totalBytes = arr.reduce(
            (sum, item) => sum + encoder.encode(JSON.stringify(item.body)).byteLength,
            0,
          );
          if (totalBytes > 256 * 1024) {
            throw new Error(`Queue sendBatch payload size ${totalBytes} exceeds 256 KB limit`);
          }
          batchCounts.push(arr.length);
          batchByteSizes.push(totalBytes);
          for (const item of arr) dispatchedPayloads.push(item.body);
        },
      },
    } as unknown as PlatformEnv;

    const sizedSummary = await drainJobOutbox(strictQueueEnv, undefined, { limit: 100, now });
    expect(sizedSummary).toEqual({
      scanned: 100,
      claimed: 100,
      dispatched: 100,
      retried: 0,
      failed: 0,
    });
    expect(dispatchedPayloads).toHaveLength(100);
    expect(batchCounts.length).toBeGreaterThanOrEqual(2);
    expect(batchByteSizes.every((bytes) => bytes <= 256 * 1024)).toBe(true);

    // 2. Mix 5 healthy messages with 1 individually oversized (>128 KB) message:
    //    the 5 healthy messages must dispatch while only the oversized message retries.
    await testEnv.DB.prepare("DELETE FROM job_outbox").run();
    const healthyEntries = Array.from({ length: 5 }, (_, index) =>
      prepareOutboxEntry(
        {
          type: "email.send",
          to: `healthy-${index}@example.org`,
          subject: `Healthy #${index}`,
          textBody: "Normal body",
          locale: "sv",
        },
        { id: `healthy_outbox_${index}`, now: dueAt, initialDelayMs: 0 },
      ),
    );
    const oversizedJob: PlatformJob = {
      type: "email.send",
      to: "oversized@example.org",
      subject: "Huge attachment",
      textBody: "a".repeat(128_500),
      locale: "sv",
      outboxId: "oversized_outbox_1",
    };
    await db.insert(jobOutbox).values([
      ...healthyEntries.map((entry) => ({
        id: entry.id,
        jobType: entry.jobType,
        payloadJson: entry.payloadJson,
        recipientEmail: entry.recipientEmail,
        subjectEmail: entry.subjectEmail,
        status: "pending" as const,
        attempts: 0,
        nextAttemptAt: dueAt,
        createdAt: dueAt,
        updatedAt: dueAt,
      })),
      {
        id: "oversized_outbox_1",
        jobType: "email.send",
        payloadJson: JSON.stringify(oversizedJob),
        recipientEmail: "oversized@example.org",
        subjectEmail: null,
        status: "pending" as const,
        attempts: 0,
        nextAttemptAt: dueAt,
        createdAt: dueAt,
        updatedAt: dueAt,
      },
    ]);

    const strictDecimalQueueEnv = {
      ...testEnv,
      JOBS: {
        send: async (job: PlatformJob) => {
          const bytes = encoder.encode(JSON.stringify(job)).byteLength;
          if (bytes > 128_000) {
            throw new Error("Queue message exceeds 128 KB limit");
          }
          dispatchedPayloads.push(job);
        },
        sendBatch: async (batch: Iterable<{ body: PlatformJob }>) => {
          const arr = Array.from(batch);
          const totalBytes = arr.reduce(
            (sum, item) => sum + encoder.encode(JSON.stringify(item.body)).byteLength,
            0,
          );
          if (arr.length > 100 || totalBytes > 256_000) {
            throw new Error("Queue sendBatch payload size exceeds 256 KB limit");
          }
          for (const item of arr) dispatchedPayloads.push(item.body);
        },
      },
    } as unknown as PlatformEnv;

    const mixedSummary = await drainJobOutbox(strictDecimalQueueEnv, undefined, { limit: 20, now });
    expect(mixedSummary).toEqual({
      scanned: 6,
      claimed: 6,
      dispatched: 5,
      retried: 1,
      failed: 0,
    });
    const oversizedRow = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.id, "oversized_outbox_1"));
    expect(oversizedRow[0]?.status).toBe("pending");
    expect(oversizedRow[0]?.attempts).toBe(1);

    // 3. Rate-limit errors on sendBatch must NOT trigger per-message send fallback amplification.
    await testEnv.DB.prepare("DELETE FROM job_outbox").run();
    const rateLimitedEntries = Array.from({ length: 50 }, (_, index) =>
      prepareOutboxEntry(
        {
          type: "email.send",
          to: `rl-${index}@example.org`,
          subject: `RL #${index}`,
          textBody: "Rate limit amplification check",
          locale: "sv",
        },
        { id: `rl_outbox_${index}`, now: dueAt, initialDelayMs: 0 },
      ),
    );
    for (let i = 0; i < rateLimitedEntries.length; i += 8) {
      await db.insert(jobOutbox).values(
        rateLimitedEntries.slice(i, i + 8).map((entry) => ({
          id: entry.id,
          jobType: entry.jobType,
          payloadJson: entry.payloadJson,
          recipientEmail: entry.recipientEmail,
          subjectEmail: entry.subjectEmail,
          status: "pending" as const,
          attempts: 0,
          nextAttemptAt: dueAt,
          createdAt: dueAt,
          updatedAt: dueAt,
        })),
      );
    }

    let rlSendBatchCalls = 0;
    let rlSingleSendCalls = 0;
    const rateLimitQueueEnv = {
      ...testEnv,
      JOBS: {
        send: async () => {
          rlSingleSendCalls++;
          throw new Error("Rate limit exceeded");
        },
        sendBatch: async () => {
          rlSendBatchCalls++;
          throw new Error("Rate limit exceeded");
        },
      },
    } as unknown as PlatformEnv;

    const rlSummary = await drainJobOutbox(rateLimitQueueEnv, undefined, { limit: 50, now });
    expect(rlSummary).toEqual({
      scanned: 50,
      claimed: 50,
      dispatched: 0,
      retried: 50,
      failed: 0,
    });
    expect(rlSendBatchCalls).toBe(1);
    expect(rlSingleSendCalls).toBe(0);
  });

  it("creates the five composite performance indexes in D1", async () => {
    const result = await testEnv.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (
        'idx_subscription_payments_user_expires',
        'idx_attendance_changes_event_user_time',
        'idx_events_published_end',
        'idx_news_posts_category_published',
        'idx_news_categories_name_sv'
      )`,
    ).all<{ name: string }>();
    const names = (result.results ?? []).map((row) => row.name).sort();
    expect(names).toEqual([
      "idx_attendance_changes_event_user_time",
      "idx_events_published_end",
      "idx_news_categories_name_sv",
      "idx_news_posts_category_published",
      "idx_subscription_payments_user_expires",
    ]);
  });

  it("serves public news directory/author pages and >50-member access lookups in single D1 batches", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const authorId = "perf_news_author_1";

    await db
      .insert(user)
      .values({
        id: authorId,
        name: "Perf News Author",
        email: "perf-news-author@example.org",
        username: "perf_news_author",
        emailVerified: true,
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(newsCategories)
      .values({
        id: "perf_news_cat_1",
        slug: "perf-cat",
        nameSv: "Perf Kategori",
      })
      .onConflictDoNothing();

    await db
      .insert(newsPosts)
      .values([
        {
          id: "perf_news_post_uncat",
          slug: "perf-news-uncat",
          categoryId: null,
          titleSv: "Uncat Post",
          bodySv: "Body",
          authorId,
          publishedAt: new Date(now.getTime() - 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "perf_news_post_cat",
          slug: "perf-news-cat",
          categoryId: "perf_news_cat_1",
          titleSv: "Cat Post",
          bodySv: "Body",
          authorId,
          publishedAt: new Date(now.getTime() - 30_000),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    // Seed 60 users for >50 chunked access summary lookup.
    const bulkUsers = Array.from({ length: 60 }, (_, idx) => ({
      id: `perf_bulk_member_${idx}`,
      name: `Bulk Member ${idx}`,
      email: `perf-bulk-member-${idx}@example.org`,
      username: `perf_bulk_member_${idx}`,
      emailVerified: true,
      isActive: true,
      isSuperuser: false,
      createdAt: now,
      updatedAt: now,
    }));
    for (let i = 0; i < bulkUsers.length; i += 5) {
      await db
        .insert(user)
        .values(bulkUsers.slice(i, i + 5))
        .onConflictDoNothing();
    }

    const counter = wrapCountingDb(testEnv.DB);
    const countingEnv = { ...testEnv, DB: counter.db } as unknown as PlatformEnv;

    counter.reset();
    const uncat = await listPublishedNewsDirectory(countingEnv, { page: 1, pageSize: 10 });
    expect(counter.getCalls()).toBe(1);
    expect(uncat.posts.some((p) => p.slug === "perf-news-uncat")).toBe(true);
    expect(uncat.posts.every((p) => p.createdAt instanceof Date)).toBe(true);

    counter.reset();
    const cat = await listPublishedNewsDirectory(countingEnv, {
      categorySlug: "perf-cat",
      page: 1,
      pageSize: 10,
    });
    expect(counter.getCalls()).toBe(1);
    expect(cat.activeCategory?.slug).toBe("perf-cat");
    expect(cat.posts.map((p) => p.slug)).toContain("perf-news-cat");

    counter.reset();
    const byAuthor = await listPublishedNewsByAuthor(countingEnv, "perf_news_author", {
      page: 1,
      pageSize: 10,
    });
    expect(counter.getCalls()).toBe(1);
    expect(byAuthor.totalCount).toBeGreaterThanOrEqual(2);
    expect(byAuthor.author.username).toBe("perf_news_author");

    counter.reset();
    const summaries = await getAdminMemberAccessSummaries(
      countingEnv,
      bulkUsers.map((u) => u.id),
    );
    expect(counter.getCalls()).toBe(1);
    expect(summaries).toHaveLength(60);

    counter.reset();
    const memberSearch = await searchAdminMembers(countingEnv, { page: 1, pageSize: 60 });
    expect(counter.getCalls()).toBe(2);
    expect(memberSearch.items.length).toBeGreaterThanOrEqual(60);
  });
});
