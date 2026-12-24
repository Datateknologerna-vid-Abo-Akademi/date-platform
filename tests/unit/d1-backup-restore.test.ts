import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { PlatformJobSchema } from "@/platform/jobs/types";
import { executeD1Sql } from "../../scripts/d1-exec.mjs";
import { parseS3ListObjectsXml } from "../../scripts/lib/b2-s3.mjs";
import { exportRemoteD1Sql, resolveCloudflareToken } from "../../scripts/lib/cf-d1-api.mjs";
import {
  buildBackupObjectKeys,
  buildEventRoomReconcileOutboxSql,
  buildOutboxNeutralizationSql,
  CORE_RESTORE_TABLES,
  parseBackupTimestampFromKey,
  sanitizeD1ExportSql,
  sanitizeD1ExportSqlWithStats,
  scrubAlertText,
  selectExpiredBackupKeys,
  selectLatestBackupKey,
} from "../../scripts/lib/d1-backup.mjs";
import { splitSqlStatements } from "../../scripts/lib/sql-shards.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function loadSchemaMigrationStatements(): string {
  const migrationsDir = path.join(ROOT, "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  return files
    .map((file) =>
      fs
        .readFileSync(path.join(migrationsDir, file), "utf8")
        .replace(/-->\s*statement-breakpoint\s*/g, "\n"),
    )
    .join("\n");
}

describe("D1 backup and restore helpers", () => {
  describe("sanitizeD1ExportSql", () => {
    it("strips transaction wrappers, pragmas, and internal system tables while preserving d1_migrations and multi-line strings", () => {
      const rawDump = [
        "PRAGMA defer_foreign_keys=TRUE;",
        "PRAGMA foreign_keys=OFF;",
        "BEGIN TRANSACTION;",
        "CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID;",
        `INSERT INTO "_cf_KV" VALUES('internal', X'0102');`,
        "CREATE TABLE _cf_METADATA (id INTEGER PRIMARY KEY, val TEXT);",
        `INSERT INTO "_cf_METADATA" VALUES(1, 'meta');`,
        "CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);",
        `INSERT INTO "d1_migrations" VALUES(1,'0000_init.sql','2026-12-01 00:00:00');`,
        `CREATE TABLE "child_items" (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES "parent_items"(id));`,
        `INSERT INTO "child_items" VALUES('c1', 'p1');`,
        `CREATE TABLE "parent_items" (id TEXT PRIMARY KEY, body TEXT NOT NULL);`,
        `INSERT INTO "parent_items" VALUES('p1', 'Line 1; still string\n-- not a comment\nIt''s /* preserved */;');`,
        "CREATE TABLE sqlite_sequence(name,seq);",
        "DELETE FROM sqlite_sequence;",
        `INSERT INTO sqlite_sequence VALUES('d1_migrations',1);`,
        "CREATE TABLE sqlite_stat1(tbl,idx,stat);",
        `INSERT INTO sqlite_stat1 VALUES('parent_items',NULL,'1');`,
        `CREATE INDEX idx_child_parent ON "child_items"(parent_id);`,
        "COMMIT;",
      ].join("\n");

      const result = sanitizeD1ExportSqlWithStats(rawDump);
      const stmts = splitSqlStatements(result.sql);

      expect(result.strippedStatements).toBe(13);
      expect(result.tableCount).toBe(3);
      expect(result.insertCount).toBe(3);
      expect(result.indexCount).toBe(1);

      expect(result.sql).not.toMatch(/\bBEGIN\s+TRANSACTION\b/i);
      expect(result.sql).not.toMatch(/\bCOMMIT\b/i);
      expect(result.sql).not.toMatch(/PRAGMA\s+defer_foreign_keys/i);
      expect(result.sql).not.toContain("_cf_KV");
      expect(result.sql).not.toContain("_cf_METADATA");
      expect(result.sql).not.toContain("sqlite_sequence");
      expect(result.sql).not.toContain("sqlite_stat1");

      // Preserves d1_migrations and multi-line string literal intact
      expect(result.sql).toContain("CREATE TABLE d1_migrations");
      expect(result.sql).toContain(`INSERT INTO "d1_migrations" VALUES(1,'0000_init.sql'`);
      expect(result.sql).toContain(
        "'Line 1; still string\n-- not a comment\nIt''s /* preserved */;'",
      );

      // Orders CREATE TABLE first, then parent_items INSERT before child_items INSERT, then CREATE INDEX
      const createParentIdx = stmts.findIndex((s) => s.includes('CREATE TABLE "parent_items"'));
      const insertParentIdx = stmts.findIndex((s) => s.includes('INSERT INTO "parent_items"'));
      const insertChildIdx = stmts.findIndex((s) => s.includes('INSERT INTO "child_items"'));
      const createIndexIdx = stmts.findIndex((s) => s.includes("CREATE INDEX idx_child_parent"));

      expect(createParentIdx).toBeGreaterThanOrEqual(0);
      expect(insertParentIdx).toBeGreaterThan(createParentIdx);
      expect(insertChildIdx).toBeGreaterThan(insertParentIdx);
      expect(createIndexIdx).toBeGreaterThan(insertChildIdx);
    });

    it("orders self-referencing rows so parent rows precede child rows", () => {
      const dump = [
        `CREATE TABLE "events" ("id" text PRIMARY KEY NOT NULL, "title" text NOT NULL, "parent_event_id" text, FOREIGN KEY ("parent_event_id") REFERENCES "events"("id") ON DELETE set null);`,
        `INSERT INTO "events" VALUES('evt-child', 'Child Event', 'evt-parent');`,
        `INSERT INTO "events" VALUES('evt-parent', 'Parent Event', NULL);`,
      ].join("\n");

      const sanitized = sanitizeD1ExportSql(dump);
      expect(sanitized.indexOf("'evt-parent'")).toBeLessThan(sanitized.indexOf("'evt-child'"));
    });
  });

  describe("buildOutboxNeutralizationSql", () => {
    it("neutralizes all non-terminal outbox rows, scrubs PII payloads, and returns before/after counts", () => {
      const nowMs = 1766545200000;
      const sql = buildOutboxNeutralizationSql(nowMs);
      const stmts = splitSqlStatements(sql);

      expect(stmts).toHaveLength(3);
      expect(stmts[0]).toContain("AS pending_before");
      expect(stmts[0]).toContain("status NOT IN ('dispatched', 'failed')");
      expect(stmts[1]).toContain("SET status = 'failed'");
      expect(stmts[1]).toContain("payload_json = '{}'");
      expect(stmts[1]).toContain("recipient_email = NULL");
      expect(stmts[1]).toContain("subject_email = NULL");
      expect(stmts[1]).toContain("last_error = 'neutralized_after_restore'");
      expect(stmts[1]).toContain(`updated_at = ${nowMs}`);
      expect(stmts[2]).toContain("AS pending_after");
      expect(stmts[2]).toContain("AS neutralized_count");

      expect(() => buildOutboxNeutralizationSql(-1)).toThrow(/Invalid nowMs/);
    });
  });

  describe("object keys and retention selection", () => {
    it("builds deterministic .sql.gz and .meta.json keys and parses timestamps back", () => {
      const ts = new Date("2026-12-24T03:00:00.000Z");
      const keys = buildBackupObjectKeys({
        prefix: "/d1-backups/",
        association: "date",
        timestamp: ts,
      });

      expect(keys).toEqual({
        timestampSlug: "2026-12-24T03-00-00Z",
        basePrefix: "d1-backups/date/",
        sqlGzKey: "d1-backups/date/2026-12-24T03-00-00Z.sql.gz",
        metaKey: "d1-backups/date/2026-12-24T03-00-00Z.meta.json",
      });
      expect(parseBackupTimestampFromKey(keys.sqlGzKey)).toBe(ts.getTime());
      expect(parseBackupTimestampFromKey(keys.metaKey)).toBe(ts.getTime());

      expect(() =>
        buildBackupObjectKeys({ prefix: "../escape", association: "date", timestamp: ts }),
      ).toThrow(/Invalid backup key prefix/);
      expect(() =>
        buildBackupObjectKeys({ prefix: "d1-backups", association: "Bad_Slug", timestamp: ts }),
      ).toThrow(/Invalid association slug/);
    });

    it("prunes backups older than retentionDays while always preserving keepMinCount newest backups", () => {
      const nowMs = Date.parse("2026-12-24T03:00:00Z");
      const objects = [
        // 5 backups, all older than 30 days except the newest 1
        {
          key: "d1-backups/date/2026-12-23T03-00-00Z.sql.gz",
          lastModified: "2026-12-23T03:00:00Z",
        },
        {
          key: "d1-backups/date/2026-12-23T03-00-00Z.meta.json",
          lastModified: "2026-12-23T03:00:00Z",
        },
        {
          key: "d1-backups/date/2026-11-10T03-00-00Z.sql.gz",
          lastModified: "2026-11-10T03:00:00Z",
        },
        {
          key: "d1-backups/date/2026-11-10T03-00-00Z.meta.json",
          lastModified: "2026-11-10T03:00:00Z",
        },
        {
          key: "d1-backups/date/2026-11-05T03-00-00Z.sql.gz",
          lastModified: "2026-11-05T03:00:00Z",
        },
        {
          key: "d1-backups/date/2026-11-05T03-00-00Z.meta.json",
          lastModified: "2026-11-05T03:00:00Z",
        },
        {
          key: "d1-backups/date/2026-10-20T03-00-00Z.sql.gz",
          lastModified: "2026-10-20T03:00:00Z",
        },
        {
          key: "d1-backups/date/2026-10-20T03-00-00Z.meta.json",
          lastModified: "2026-10-20T03:00:00Z",
        },
        { key: "d1-backups/date/2026-10-01T03-00-00Z.sql.gz" }, // filename-only timestamp
        { key: "d1-backups/date/notes.txt", lastModified: "2020-01-01T00:00:00Z" },
      ];

      // keepMinCount = 3 protects Dec 23, Nov 10, and Nov 5 even though Nov 10 & Nov 5 are >30d old
      const expired = selectExpiredBackupKeys(objects, {
        retentionDays: 30,
        nowMs,
        keepMinCount: 3,
      });

      expect(expired).toEqual([
        "d1-backups/date/2026-10-01T03-00-00Z.sql.gz",
        "d1-backups/date/2026-10-20T03-00-00Z.meta.json",
        "d1-backups/date/2026-10-20T03-00-00Z.sql.gz",
      ]);
      expect(selectLatestBackupKey(objects)).toBe("d1-backups/date/2026-12-23T03-00-00Z.sql.gz");
      expect(selectLatestBackupKey([{ key: "d1-backups/date/notes.txt" }])).toBeNull();
    });
  });

  describe("event room reconcile outbox SQL", () => {
    it("produces valid event.reconcile_room payloads accepted by PlatformJobSchema", () => {
      const sql = buildEventRoomReconcileOutboxSql(["evt-1", "evt-2", "evt-1"], {
        nowMs: 1766545200000,
      });
      const stmts = splitSqlStatements(sql);
      expect(stmts).toHaveLength(2);

      for (const stmt of stmts) {
        const payloadMatch = /'event\.reconcile_room',\s*'(\{[^']+\})'/.exec(stmt);
        expect(payloadMatch?.[1]).toBeTruthy();
        const parsed = PlatformJobSchema.parse(JSON.parse(payloadMatch?.[1] ?? "{}"));
        expect(parsed.type).toBe("event.reconcile_room");
        if (parsed.type === "event.reconcile_room") {
          expect(["evt-1", "evt-2"]).toContain(parsed.storageEventId);
          expect(parsed.outboxId).toMatch(/^restore-reconcile:1766545200000:evt-[12]$/);
        }
      }
    });
  });

  describe("S3 XML parsing and Cloudflare D1 export API client", () => {
    it("parses paginated S3 ListObjectsV2 XML and decodes entities", () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult>
          <IsTruncated>true</IsTruncated>
          <NextContinuationToken>tok&amp;123</NextContinuationToken>
          <Contents>
            <Key>d1-backups/date/2026-12-24T03-00-00Z.sql.gz</Key>
            <LastModified>2026-12-24T03:00:00.000Z</LastModified>
            <Size>4096</Size>
          </Contents>
        </ListBucketResult>`;
      const parsed = parseS3ListObjectsXml(xml);
      expect(parsed.isTruncated).toBe(true);
      expect(parsed.nextContinuationToken).toBe("tok&123");
      expect(parsed.objects).toEqual([
        {
          key: "d1-backups/date/2026-12-24T03-00-00Z.sql.gz",
          lastModified: "2026-12-24T03:00:00.000Z",
          size: 4096,
        },
      ]);
    });

    it("resolves Cloudflare token from env first, then local cf CLI config oauth_token", () => {
      const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "cf-auth-test-"));
      try {
        const cfgDir = path.join(tmpHome, ".config", "cloudflare", "config");
        fs.mkdirSync(cfgDir, { recursive: true });
        fs.writeFileSync(
          path.join(cfgDir, "default.json"),
          JSON.stringify({ oauth_token: "local-oauth-token" }),
          "utf8",
        );

        expect(
          resolveCloudflareToken({
            env: { CLOUDFLARE_API_TOKEN: "ci-api-token" },
            homeDir: tmpHome,
          }),
        ).toEqual({ token: "ci-api-token", source: "env" });

        expect(resolveCloudflareToken({ env: {}, homeDir: tmpHome })).toEqual({
          token: "local-oauth-token",
          source: "cf-config",
        });
      } finally {
        fs.rmSync(tmpHome, { recursive: true, force: true });
      }
    });

    it("polls Cloudflare D1 export API until complete and downloads signed_url without sending CF auth header", async () => {
      const calls: Array<{ url: string; auth: string | null; body: string | null }> = [];
      let pollCount = 0;
      const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({
          url,
          auth: headers.get("authorization"),
          body: typeof init?.body === "string" ? init.body : null,
        });

        if (url.endsWith("/export")) {
          pollCount++;
          if (pollCount === 1) {
            return new Response(
              JSON.stringify({
                success: true,
                result: { status: "active", at_bookmark: "bm-1" },
              }),
              { status: 202, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                status: "complete",
                at_bookmark: "bm-2",
                result: {
                  filename: "export.sql",
                  signed_url: "https://r2.example.invalid/export.sql?X-Amz-Signature=secret123",
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response("SELECT 1;\n", { status: 200 });
      }) as typeof fetch;

      const exported = await exportRemoteD1Sql({
        accountId: "0123456789abcdef0123456789abcdef",
        databaseId: "11111111-1111-4111-8111-111111111111",
        token: "test-token",
        pollIntervalMs: 1,
        fetchImpl: mockFetch,
      });

      expect(exported.sql).toBe("SELECT 1;\n");
      expect(exported.bookmark).toBe("bm-2");
      expect(exported.pollAttempts).toBe(2);
      expect(calls).toHaveLength(3);
      expect(calls[0]?.body).toBe(JSON.stringify({ output_format: "polling" }));
      expect(calls[1]?.body).toBe(
        JSON.stringify({ output_format: "polling", current_bookmark: "bm-1" }),
      );
      // Download request to R2 signed URL must NOT include Cloudflare Authorization header
      expect(calls[2]?.auth).toBeNull();

      // Alert scrubber redacts signed URLs and emails
      expect(
        scrubAlertText("Failed https://r2.example/file?X-Amz-Signature=abc for user@example.org"),
      ).toBe("Failed [redacted-signed-url] for [redacted-email]");
    });
  });
});

describe("Local D1 restore drill end-to-end", () => {
  it("restores a gzipped D1 export with real schema, verifies FK & core tables, neutralizes outbox, and supports room reconciliation", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-restore-test-"));
    const persistDir = path.join(tmpDir, "local-d1");
    try {
      const now = 1766545200000;
      const schemaSql = loadSchemaMigrationStatements();
      const simulatedDump = [
        "PRAGMA defer_foreign_keys=TRUE;",
        "BEGIN TRANSACTION;",
        "CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID;",
        `INSERT INTO "_cf_KV" VALUES('cf-meta', X'DEADBEEF');`,
        "CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);",
        `INSERT INTO "d1_migrations" VALUES(1,'0000_init.sql','2026-12-01 00:00:00');`,
        `INSERT INTO "d1_migrations" VALUES(2,'0001_transactional_job_outbox.sql','2026-12-01 00:00:01');`,
        `INSERT INTO "d1_migrations" VALUES(3,'0002_outbox_gdpr_email_identifiers.sql','2026-12-01 00:00:02');`,
        `INSERT INTO "d1_migrations" VALUES(4,'0003_event_attendees_idempotency_key.sql','2026-12-01 00:00:03');`,
        schemaSql,
        // Intentionally put child tables and self-referencing child rows BEFORE parents to prove FK ordering works
        `INSERT INTO "event_attendees" (id, event_id, original_event_id, user_id, email, first_name, last_name, anonymous, attendee_nr, avec_for_id, preferences_json, created_at, updated_at) VALUES('att-avec', 'evt-parent', 'evt-child', NULL, 'avec@example.org', 'Avec', 'Guest', 0, 20, 'att-main', '{}', ${now}, ${now});`,
        `INSERT INTO "event_attendees" (id, event_id, original_event_id, user_id, email, first_name, last_name, anonymous, attendee_nr, avec_for_id, preferences_json, created_at, updated_at) VALUES('att-main', 'evt-parent', 'evt-parent', 'usr-1', 'member@example.org', 'Ada', 'Lovelace', 0, 10, NULL, '{}', ${now}, ${now});`,
        `INSERT INTO "events" (id, slug, title_sv, content_sv, event_date_start, event_date_end, parent_event_id, author_id, published_at, created_at, updated_at) VALUES('evt-child', 'gala-child', 'Child Gala', '<p>Line 1; still text\nLine 2</p>', ${now + 3600000}, ${now + 7200000}, 'evt-parent', 'usr-1', ${now}, ${now}, ${now});`,
        `INSERT INTO "events" (id, slug, title_sv, content_sv, event_date_start, event_date_end, parent_event_id, author_id, published_at, created_at, updated_at) VALUES('evt-parent', 'gala-parent', 'Annual Gala', '<p>Main; ''quoted''</p>', ${now + 3600000}, ${now + 86400000}, NULL, 'usr-1', ${now}, ${now}, ${now});`,
        `INSERT INTO "news_posts" (id, slug, title_sv, body_sv, author_id, published_at, created_at, updated_at) VALUES('news-1', 'hello-world', 'Hello', '<p>Paragraph 1; -- keep\nParagraph 2</p>', 'usr-1', ${now}, ${now}, ${now});`,
        `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at, username) VALUES('usr-1', 'Ada Lovelace', 'member@example.org', 1, ${now}, ${now}, 'ada');`,
        `INSERT INTO "job_outbox" (id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, created_at, updated_at) VALUES('ob-pending', 'email.send', '{"type":"email.send","to":"member@example.org"}', 'member@example.org', NULL, 'pending', 0, ${now}, ${now}, ${now});`,
        `INSERT INTO "job_outbox" (id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, created_at, updated_at) VALUES('ob-processing', 'email.send', '{"type":"email.send","to":"other@example.org"}', 'other@example.org', NULL, 'processing', 1, ${now}, ${now}, ${now});`,
        `INSERT INTO "job_outbox" (id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, created_at, updated_at, dispatched_at) VALUES('ob-done', 'email.send', '{}', NULL, NULL, 'dispatched', 1, ${now}, ${now}, ${now}, ${now});`,
        `INSERT INTO "job_outbox" (id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, last_error, created_at, updated_at) VALUES('ob-failed', 'email.send', '{}', NULL, NULL, 'failed', 10, ${now}, 'prev', ${now}, ${now});`,
        "CREATE TABLE sqlite_sequence(name,seq);",
        "DELETE FROM sqlite_sequence;",
        `INSERT INTO sqlite_sequence VALUES('d1_migrations',4);`,
        "COMMIT;",
      ].join("\n");

      const rawBuffer = Buffer.from(simulatedDump, "utf8");
      const gzBuffer = gzipSync(rawBuffer);
      const backupFile = path.join(tmpDir, "2026-12-24T03-00-00Z.sql.gz");
      const metaFile = path.join(tmpDir, "2026-12-24T03-00-00Z.meta.json");
      fs.writeFileSync(backupFile, gzBuffer);
      fs.writeFileSync(
        metaFile,
        JSON.stringify({
          version: 1,
          association: "default",
          sha256: sha256Hex(gzBuffer),
          uncompressedSha256: sha256Hex(rawBuffer),
        }),
        "utf8",
      );

      const stdout = execFileSync(
        process.execPath,
        [
          path.join(ROOT, "scripts/restore-d1-drill.mjs"),
          "--input",
          backupFile,
          "--local",
          "--persist-to",
          persistDir,
          "--json",
        ],
        { cwd: ROOT, encoding: "utf8" },
      );

      const summary = JSON.parse(stdout);
      expect(summary.ok).toBe(true);
      expect(summary.mode).toBe("local");
      expect(summary.checksumVerified).toBe(true);
      expect(summary.checks.foreignKeyViolations).toBe(0);
      expect(summary.checks.coreTablesVerified).toEqual([...CORE_RESTORE_TABLES]);
      expect(summary.checks.remainingPendingOutbox).toBe(0);
      expect(summary.checks.outboxNeutralization.pendingBefore).toBe(2);
      expect(summary.checks.outboxNeutralization.pendingAfter).toBe(0);
      expect(summary.checks.outboxNeutralization.neutralizedCount).toBe(2);
      expect(summary.rowCounts.user).toBe(1);
      expect(summary.rowCounts.events).toBe(2);
      expect(summary.rowCounts.event_attendees).toBe(2);
      expect(summary.rowCounts.news_posts).toBe(1);
      expect(summary.rowCounts.job_outbox).toBe(4);
      expect(summary.rowCounts.d1_migrations).toBe(4);

      // Verify neutralized rows had PII scrubbed and payload_json emptied
      const outboxRows = executeD1Sql<{
        id: string;
        status: string;
        payload_json: string;
        recipient_email: string | null;
        last_error: string | null;
      }>({
        sql: "SELECT id, status, payload_json, recipient_email, last_error FROM job_outbox ORDER BY id ASC;",
        remote: false,
        persistTo: persistDir,
      })[0]?.results;
      expect(outboxRows?.find((r) => r.id === "ob-pending")).toMatchObject({
        status: "failed",
        payload_json: "{}",
        recipient_email: null,
        last_error: "neutralized_after_restore",
      });
      expect(outboxRows?.find((r) => r.id === "ob-processing")).toMatchObject({
        status: "failed",
        payload_json: "{}",
        recipient_email: null,
        last_error: "neutralized_after_restore",
      });
      expect(outboxRows?.find((r) => r.id === "ob-done")?.status).toBe("dispatched");

      // Run reconcile-event-rooms.mjs against the restored local D1
      const reconcileOut = execFileSync(
        process.execPath,
        [
          path.join(ROOT, "scripts/reconcile-event-rooms.mjs"),
          "--local",
          "--persist-to",
          persistDir,
          "--all",
          "--json",
        ],
        { cwd: ROOT, encoding: "utf8" },
      );
      const reconcileSummary = JSON.parse(reconcileOut);
      expect(reconcileSummary.ok).toBe(true);
      expect(reconcileSummary.queuedCount).toBe(1);
      expect(reconcileSummary.storageEventIds).toEqual(["evt-parent"]);

      const queuedJobs = executeD1Sql<{ job_type: string; payload_json: string; status: string }>({
        sql: "SELECT job_type, payload_json, status FROM job_outbox WHERE status = 'pending';",
        remote: false,
        persistTo: persistDir,
      })[0]?.results;
      expect(queuedJobs).toHaveLength(1);
      expect(queuedJobs?.[0]?.job_type).toBe("event.reconcile_room");
      expect(
        PlatformJobSchema.parse(JSON.parse(queuedJobs?.[0]?.payload_json ?? "{}")),
      ).toMatchObject({
        type: "event.reconcile_room",
        storageEventId: "evt-parent",
      });

      // Tampered checksum must fail with non-zero exit code
      fs.writeFileSync(metaFile, JSON.stringify({ version: 1, sha256: "0".repeat(64) }), "utf8");
      const failed = spawnSync(
        process.execPath,
        [
          path.join(ROOT, "scripts/restore-d1-drill.mjs"),
          "--input",
          backupFile,
          "--local",
          "--json",
        ],
        { cwd: ROOT, encoding: "utf8" },
      );
      expect(failed.status).not.toBe(0);
      expect(failed.stderr).toContain("SHA-256 checksum mismatch");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("supports --dry-run on backup-d1-to-b2.mjs and restore-d1-drill.mjs", () => {
    const backupPlan = JSON.parse(
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, "scripts/backup-d1-to-b2.mjs"),
          "--database-id",
          "11111111-1111-4111-8111-111111111111",
          "--association",
          "date",
          "--bucket",
          "date-backups",
          "--dry-run",
        ],
        { cwd: ROOT, encoding: "utf8" },
      ),
    );
    expect(backupPlan.dryRun).toBe(true);
    expect(backupPlan.association).toBe("date");
    expect(backupPlan.b2.sqlGzKey).toMatch(
      /^d1-backups\/date\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.sql\.gz$/,
    );

    const drillPlan = JSON.parse(
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, "scripts/restore-d1-drill.mjs"),
          "--from-b2",
          "--bucket",
          "date-backups",
          "--association",
          "date",
          "--ephemeral",
          "--dry-run",
        ],
        { cwd: ROOT, encoding: "utf8" },
      ),
    );
    expect(drillPlan.dryRun).toBe(true);
    expect(drillPlan.target.mode).toBe("ephemeral");
    expect(drillPlan.target.jurisdiction).toBe("eu");
    expect(drillPlan.neutralizeOutbox).toBe(true);
  });
});

describe("D1 backup workflow and runbook invariants", () => {
  it("pins all GitHub Actions in d1-backup-drill.yml to 40-char SHAs and guards scheduled runs", () => {
    const workflow = fs.readFileSync(
      path.join(ROOT, ".github/workflows/d1-backup-drill.yml"),
      "utf8",
    );
    const runbook = fs.readFileSync(path.join(ROOT, "docs/cutover-runbook.md"), "utf8");

    expect(workflow).toContain("D1_BACKUP_ENABLED == 'true'");
    expect(workflow).toContain("concurrency:");
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).not.toContain("\u2014");
    expect(workflow).not.toContain("\u2013");

    const usesMatches = [...workflow.matchAll(/uses:\s*([^\s#]+)/g)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    );
    expect(usesMatches.length).toBeGreaterThanOrEqual(3);
    for (const ref of usesMatches) {
      expect(ref, `Action must be pinned to a 40-char SHA: ${ref}`).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }

    expect(runbook).toContain("Automated D1 Backups to Backblaze B2");
    expect(runbook).toContain("Isolated Restore Drills");
    expect(runbook).toContain("Outbox Neutralization");
    expect(runbook).toContain("Post-Restore Durable Object Reconciliation");
    expect(runbook).not.toContain("\u2014");
    expect(runbook).not.toContain("\u2013");
  });
});
