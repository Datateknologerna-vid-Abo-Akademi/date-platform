import { and, asc, eq, isNotNull, isNull, lte, or } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  buildOutboxInsertStmt,
  dispatchOutboxEntriesFastPath,
  type PreparedOutboxEntry,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { enqueueJob } from "@/platform/jobs/producer";
import { sha256Hex } from "@/platform/security/encoding";
import { buildAlumniAdminNotification, buildAlumniWelcomeEmail } from "./emails";
import {
  buildAlumniCreateRow,
  buildAlumniUpdateCells,
  collectAlumniSheetReferences,
  computeNextAlumniMemberId,
  generateAlumniReferenceNumber,
  generateUnusedAlumniReference,
  MEMBER_COLUMNS,
  parseAlumniPayload,
} from "./mapping";
import { alumniEmailRecipients, alumniSubmissions, alumniSyncState } from "./schema";
import {
  AlumniSheetsClient,
  columnNumberToLetter,
  parseAlumniSheetsConfig,
  type SheetsFailureReason,
} from "./sheets";

export const ALUMNI_MEMBER_SHEET = "members";
export const ALUMNI_AUDIT_SHEET = "audit_log";

const ALUMNI_SYNC_LEASE_ID = "sheet";
const ALUMNI_SYNC_LEASE_TTL_MS = 2 * 60 * 1_000;
const ALUMNI_REFERENCE_CONFLICT_RETRIES = 5;

type Db = ReturnType<typeof createDb>;

export type AlumniSyncRetryReason =
  SheetsFailureReason | "sync_in_progress" | "reference_exhausted" | "notification_enqueue_failed";

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function findHeaderColumn(headers: string[], name: string): number | null {
  const target = name.trim().toLowerCase();
  for (let i = 0; i < headers.length; i++) {
    if ((headers[i] ?? "").trim().toLowerCase() === target) return i;
  }
  return null;
}

function findEmailRow(rows: string[][], emailColumn: number, email: string): number {
  const target = normalizeEmail(email);
  for (let i = 1; i < rows.length; i++) {
    if (normalizeEmail(rows[i]?.[emailColumn] ?? "") === target) return i;
  }
  return -1;
}

export type AlumniSyncStatus =
  | {
      status: "synced";
      operation: "CREATE" | "UPDATE";
      outcome: "created" | "updated" | "duplicate" | "not_found";
    }
  | { status: "missing_record" }
  | { status: "not_configured" }
  | { status: "invalid_config" }
  | { status: "retryable"; reason?: AlumniSyncRetryReason; httpStatus?: number }
  | { status: "permanent_error"; reason?: string; httpStatus?: number };

function failureToStatus(failure: {
  reason: SheetsFailureReason;
  status?: number;
}): AlumniSyncStatus {
  if (failure.reason === "retryable") {
    return { status: "retryable", reason: failure.reason, httpStatus: failure.status };
  }
  if (failure.reason === "not_configured") {
    return { status: "not_configured" };
  }
  return { status: "permanent_error", reason: "sheets_request_failed", httpStatus: failure.status };
}

async function markSubmissionSynced(env: PlatformEnv, id: string): Promise<void> {
  const db = createDb(env.DB);
  await db
    .update(alumniSubmissions)
    .set({ syncedAt: new Date() })
    .where(and(eq(alumniSubmissions.id, id), isNull(alumniSubmissions.syncedAt)));
}

async function ensureSheetReference(
  env: PlatformEnv,
  id: string,
  existing: string | null,
  sheetReferences: ReadonlySet<string>,
): Promise<{ ok: true; reference: string } | { ok: false }> {
  if (existing) return { ok: true, reference: existing };
  const db = createDb(env.DB);
  const pendingRows = await db
    .select({ sheetReference: alumniSubmissions.sheetReference })
    .from(alumniSubmissions)
    .where(and(isNotNull(alumniSubmissions.sheetReference), isNull(alumniSubmissions.syncedAt)));
  const used = new Set<string>(sheetReferences);
  for (const pendingRow of pendingRows) {
    const reference = pendingRow.sheetReference?.trim();
    if (reference) used.add(reference);
  }

  for (let attempt = 0; attempt < ALUMNI_REFERENCE_CONFLICT_RETRIES; attempt++) {
    const candidate = generateUnusedAlumniReference(used, generateAlumniReferenceNumber);
    if (!candidate) return { ok: false };
    try {
      const updated = await db
        .update(alumniSubmissions)
        .set({ sheetReference: candidate })
        .where(and(eq(alumniSubmissions.id, id), isNull(alumniSubmissions.sheetReference)))
        .returning({ sheetReference: alumniSubmissions.sheetReference });
      if (updated.length > 0) {
        return { ok: true, reference: updated[0]?.sheetReference ?? candidate };
      }
      const row = await db.query.alumniSubmissions.findFirst({
        where: eq(alumniSubmissions.id, id),
        columns: { sheetReference: true },
      });
      if (row?.sheetReference) return { ok: true, reference: row.sheetReference };
      return { ok: false };
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      used.add(candidate);
    }
  }
  return { ok: false };
}

type StageClaim =
  { status: "claimed"; claimedAt: Date } | { status: "already" } | { status: "unavailable" };

async function claimAuditStage(env: PlatformEnv, id: string): Promise<StageClaim> {
  const db = createDb(env.DB);
  const claimedAt = new Date();
  const updated = await db
    .update(alumniSubmissions)
    .set({ auditLoggedAt: claimedAt })
    .where(
      and(
        eq(alumniSubmissions.id, id),
        isNull(alumniSubmissions.auditLoggedAt),
        isNull(alumniSubmissions.syncedAt),
      ),
    )
    .returning({ id: alumniSubmissions.id });
  if (updated.length > 0) return { status: "claimed", claimedAt };
  const row = await db
    .select({ auditLoggedAt: alumniSubmissions.auditLoggedAt })
    .from(alumniSubmissions)
    .where(eq(alumniSubmissions.id, id))
    .limit(1);
  if (!row[0]) return { status: "unavailable" };
  return row[0].auditLoggedAt !== null ? { status: "already" } : { status: "unavailable" };
}

async function revertAuditStage(env: PlatformEnv, id: string, claimedAt: Date): Promise<void> {
  const db = createDb(env.DB);
  await db
    .update(alumniSubmissions)
    .set({ auditLoggedAt: null })
    .where(
      and(
        eq(alumniSubmissions.id, id),
        eq(alumniSubmissions.auditLoggedAt, claimedAt),
        isNull(alumniSubmissions.syncedAt),
      ),
    );
}

async function claimNotifiedStage(env: PlatformEnv, id: string): Promise<StageClaim> {
  const db = createDb(env.DB);
  const claimedAt = new Date();
  const updated = await db
    .update(alumniSubmissions)
    .set({ notifiedAt: claimedAt })
    .where(
      and(
        eq(alumniSubmissions.id, id),
        isNull(alumniSubmissions.notifiedAt),
        isNull(alumniSubmissions.syncedAt),
      ),
    )
    .returning({ id: alumniSubmissions.id });
  if (updated.length > 0) return { status: "claimed", claimedAt };
  const row = await db
    .select({ notifiedAt: alumniSubmissions.notifiedAt })
    .from(alumniSubmissions)
    .where(eq(alumniSubmissions.id, id))
    .limit(1);
  if (!row[0]) return { status: "unavailable" };
  return row[0].notifiedAt !== null ? { status: "already" } : { status: "unavailable" };
}

async function revertNotifiedStage(env: PlatformEnv, id: string, claimedAt: Date): Promise<void> {
  const db = createDb(env.DB);
  await db
    .update(alumniSubmissions)
    .set({ notifiedAt: null })
    .where(
      and(
        eq(alumniSubmissions.id, id),
        eq(alumniSubmissions.notifiedAt, claimedAt),
        isNull(alumniSubmissions.syncedAt),
      ),
    );
}

async function acquireAlumniSyncLease(
  db: Db,
): Promise<{ ok: true; owner: string } | { ok: false }> {
  const owner = crypto.randomUUID();
  const now = new Date();
  await db
    .insert(alumniSyncState)
    .values({
      id: ALUMNI_SYNC_LEASE_ID,
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: now,
    })
    .onConflictDoNothing();
  const claimed = await db
    .update(alumniSyncState)
    .set({
      leaseOwner: owner,
      leaseExpiresAt: new Date(now.getTime() + ALUMNI_SYNC_LEASE_TTL_MS),
      updatedAt: now,
    })
    .where(
      and(
        eq(alumniSyncState.id, ALUMNI_SYNC_LEASE_ID),
        or(
          isNull(alumniSyncState.leaseOwner),
          isNull(alumniSyncState.leaseExpiresAt),
          lte(alumniSyncState.leaseExpiresAt, now),
        ),
      ),
    )
    .returning({ id: alumniSyncState.id });
  return claimed.length > 0 ? { ok: true, owner } : { ok: false };
}

async function releaseAlumniSyncLease(env: PlatformEnv, db: Db, owner: string): Promise<void> {
  try {
    await db
      .update(alumniSyncState)
      .set({ leaseOwner: null, leaseExpiresAt: null, updatedAt: new Date() })
      .where(
        and(eq(alumniSyncState.id, ALUMNI_SYNC_LEASE_ID), eq(alumniSyncState.leaseOwner, owner)),
      );
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "alumni.sync_lease_release_failed",
        association: env.ASSOCIATION_ID,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

async function enqueueAlumniNotifications(
  env: PlatformEnv,
  params: {
    submissionId: string;
    operation: "CREATE" | "UPDATE";
    to: string;
    fullName: string;
    reference: string;
  },
): Promise<void> {
  const association = getAssociationConfig(env);
  const now = new Date();
  const entries: PreparedOutboxEntry[] = [];
  if (params.operation === "CREATE") {
    const parsedFee = env.ALUMNI_FEE_EUR ? Number.parseFloat(env.ALUMNI_FEE_EUR) : Number.NaN;
    const welcome = buildAlumniWelcomeEmail({
      association,
      to: params.to,
      fullName: params.fullName,
      reference: params.reference,
      paymentOverrides: {
        feeEur: Number.isFinite(parsedFee) ? parsedFee : undefined,
        paymentRecipient: env.ALUMNI_PAYMENT_RECIPIENT,
        iban: env.ALUMNI_IBAN,
        bic: env.ALUMNI_BIC,
      },
    });
    entries.push(
      prepareOutboxEntry(
        {
          type: "email.send",
          to: welcome.to,
          subject: welcome.subject,
          textBody: welcome.textBody,
          htmlBody: welcome.htmlBody,
          locale: welcome.locale,
        },
        {
          id: `alumni:welcome:${params.submissionId}`,
          now,
        },
      ),
    );
  }

  const db = createDb(env.DB);
  const recipients = await db
    .select({ email: alumniEmailRecipients.email })
    .from(alumniEmailRecipients);
  for (const recipient of recipients) {
    const notification = buildAlumniAdminNotification({
      association,
      to: recipient.email,
      fullName: params.fullName,
      email: params.to,
      operation: params.operation,
    });
    const recipientHash = (await sha256Hex(recipient.email.trim().toLowerCase())).slice(0, 16);
    entries.push(
      prepareOutboxEntry(
        {
          type: "email.send",
          to: notification.to,
          subject: notification.subject,
          textBody: notification.textBody,
          htmlBody: notification.htmlBody,
          locale: notification.locale,
        },
        {
          id: `alumni:admin_notify:${params.submissionId}:${recipientHash}`,
          now,
          subjectEmail: params.to,
        },
      ),
    );
  }

  for (let i = 0; i < entries.length; i += 40) {
    const chunk = entries.slice(i, i + 40);
    const stmts = chunk.map((entry) => buildOutboxInsertStmt(db, entry));
    if (stmts[0]) {
      await db.batch([stmts[0], ...stmts.slice(1)]);
    }
  }

  await dispatchOutboxEntriesFastPath(env, entries, { now });
}

/**
 * Delivers one queued alumni submission to the legacy Google Sheets layout:
 * append or update the member row, append an audit log entry, enqueue the
 * alumni/admin notification emails, then mark the D1 row synced.
 */
export async function syncAlumniSubmission(
  env: PlatformEnv,
  alumniRecordId: string,
): Promise<AlumniSyncStatus> {
  const db = createDb(env.DB);
  const submission = await db.query.alumniSubmissions.findFirst({
    where: eq(alumniSubmissions.id, alumniRecordId),
  });
  if (!submission) return { status: "missing_record" };
  const operation = submission.operation === "UPDATE" ? "UPDATE" : "CREATE";
  if (submission.syncedAt) {
    return { status: "synced", operation, outcome: operation === "UPDATE" ? "updated" : "created" };
  }

  const configResult = parseAlumniSheetsConfig(env);
  if (!configResult.ok) {
    return configResult.reason === "not_configured"
      ? { status: "not_configured" }
      : { status: "invalid_config" };
  }

  const lease = await acquireAlumniSyncLease(db);
  if (!lease.ok) {
    return { status: "retryable", reason: "sync_in_progress" };
  }
  try {
    const current = await db.query.alumniSubmissions.findFirst({
      where: eq(alumniSubmissions.id, alumniRecordId),
    });
    if (!current) return { status: "missing_record" };
    const currentOperation = current.operation === "UPDATE" ? "UPDATE" : "CREATE";
    if (current.syncedAt) {
      return {
        status: "synced",
        operation: currentOperation,
        outcome: currentOperation === "UPDATE" ? "updated" : "created",
      };
    }
    const client = new AlumniSheetsClient(configResult.config);
    return await deliverAlumniSubmission(env, current, currentOperation, client);
  } finally {
    await releaseAlumniSyncLease(env, db, lease.owner);
  }
}

async function deliverAlumniSubmission(
  env: PlatformEnv,
  submission: {
    id: string;
    email: string;
    fullName: string;
    graduationYear: number | null;
    payloadJson: string;
    sheetReference: string | null;
    createdAt: Date;
  },
  operation: "CREATE" | "UPDATE",
  client: AlumniSheetsClient,
): Promise<AlumniSyncStatus> {
  const rowsResult = await client.getSheetRows(ALUMNI_MEMBER_SHEET);
  if (!rowsResult.ok) return failureToStatus(rowsResult);
  const rows = rowsResult.data;
  const headers = rows[0] ?? [];
  const emailColumn = findHeaderColumn(headers, "email");
  if (emailColumn === null) {
    return { status: "permanent_error", reason: "missing_email_column" };
  }
  const payload = parseAlumniPayload(submission.payloadJson);
  const existingRowIndex = findEmailRow(rows, emailColumn, submission.email);
  const sheetReferences = collectAlumniSheetReferences(rows);

  if (operation === "CREATE") {
    let reference = submission.sheetReference;
    if (existingRowIndex >= 0) {
      const existingReference = (
        rows[existingRowIndex]?.[MEMBER_COLUMNS.reference - 1] ?? ""
      ).trim();
      if (reference && existingReference === reference) {
        // A prior attempt appended this exact row before failing. Skip the append
        // and finish the remaining side effects on the retry.
      } else {
        await markSubmissionSynced(env, submission.id);
        return { status: "synced", operation, outcome: "duplicate" };
      }
    } else {
      const ensured = await ensureSheetReference(env, submission.id, reference, sheetReferences);
      if (!ensured.ok) return { status: "retryable", reason: "reference_exhausted" };
      reference = ensured.reference;
      const memberId = computeNextAlumniMemberId(rows);
      const row = buildAlumniCreateRow({
        memberId,
        email: submission.email,
        fullName: submission.fullName,
        graduationYear: submission.graduationYear,
        payload,
        reference,
        createdAt: submission.createdAt,
      });
      const appendResult = await client.appendRow(ALUMNI_MEMBER_SHEET, row);
      if (!appendResult.ok) return failureToStatus(appendResult);
    }

    const auditClaim = await claimAuditStage(env, submission.id);
    if (auditClaim.status === "unavailable") {
      return { status: "retryable", reason: "sync_in_progress" };
    }
    if (auditClaim.status === "claimed") {
      const auditResult = await client.appendRow(ALUMNI_AUDIT_SHEET, [
        operation,
        JSON.stringify(payload),
      ]);
      if (!auditResult.ok) {
        await revertAuditStage(env, submission.id, auditClaim.claimedAt);
        return failureToStatus(auditResult);
      }
    }

    let finalReference = reference;
    if (!finalReference) {
      const ensuredReference = await ensureSheetReference(
        env,
        submission.id,
        null,
        sheetReferences,
      );
      if (!ensuredReference.ok) {
        return { status: "retryable", reason: "reference_exhausted" };
      }
      finalReference = ensuredReference.reference;
    }

    const notifyClaim = await claimNotifiedStage(env, submission.id);
    if (notifyClaim.status === "unavailable") {
      return { status: "retryable", reason: "sync_in_progress" };
    }
    if (notifyClaim.status === "claimed") {
      try {
        await enqueueAlumniNotifications(env, {
          submissionId: submission.id,
          operation,
          to: submission.email,
          fullName: submission.fullName,
          reference: finalReference,
        });
      } catch (error) {
        await revertNotifiedStage(env, submission.id, notifyClaim.claimedAt);
        console.error(
          JSON.stringify({
            level: "error",
            event: "alumni.notification_enqueue_failed",
            association: env.ASSOCIATION_ID,
            alumniRecordId: submission.id,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return { status: "retryable", reason: "notification_enqueue_failed" };
      }
    }
    await markSubmissionSynced(env, submission.id);
    return { status: "synced", operation, outcome: "created" };
  }

  if (existingRowIndex < 0) {
    await markSubmissionSynced(env, submission.id);
    return { status: "synced", operation, outcome: "not_found" };
  }

  const updates = buildAlumniUpdateCells({
    rowNumber: existingRowIndex + 1,
    graduationYear: submission.graduationYear,
    payload,
    createdAt: submission.createdAt,
  });
  const updateResult = await client.batchUpdateCells(ALUMNI_MEMBER_SHEET, updates);
  if (!updateResult.ok) return failureToStatus(updateResult);

  const auditClaim = await claimAuditStage(env, submission.id);
  if (auditClaim.status === "unavailable") {
    return { status: "retryable", reason: "sync_in_progress" };
  }
  if (auditClaim.status === "claimed") {
    const auditResult = await client.appendRow(ALUMNI_AUDIT_SHEET, [
      operation,
      JSON.stringify(payload),
    ]);
    if (!auditResult.ok) {
      await revertAuditStage(env, submission.id, auditClaim.claimedAt);
      return failureToStatus(auditResult);
    }
  }
  await markSubmissionSynced(env, submission.id);
  return { status: "synced", operation, outcome: "updated" };
}

export type AlumniDirectoryLookupResult =
  | { ok: true; found: boolean }
  | {
      ok: false;
      reason: "not_configured" | "invalid_config" | "retryable" | "permanent";
      status?: number;
    };

export async function lookupAlumniEmailInDirectory(
  env: PlatformEnv,
  email: string,
): Promise<AlumniDirectoryLookupResult> {
  const configResult = parseAlumniSheetsConfig(env);
  if (!configResult.ok) {
    return { ok: false, reason: configResult.reason };
  }
  const client = new AlumniSheetsClient(configResult.config);
  const emailColLetter = columnNumberToLetter(MEMBER_COLUMNS.email);
  let rowsResult = await client.getSheetRows(
    ALUMNI_MEMBER_SHEET,
    `${emailColLetter}:${emailColLetter}`,
  );
  if (!rowsResult.ok) {
    return { ok: false, reason: rowsResult.reason, status: rowsResult.status };
  }
  let rows = rowsResult.data;
  let emailColumn = findHeaderColumn(rows[0] ?? [], "email");
  if (emailColumn === null) {
    rowsResult = await client.getSheetRows(ALUMNI_MEMBER_SHEET);
    if (!rowsResult.ok) {
      return { ok: false, reason: rowsResult.reason, status: rowsResult.status };
    }
    rows = rowsResult.data;
    emailColumn = findHeaderColumn(rows[0] ?? [], "email");
  }
  if (emailColumn === null) {
    return { ok: false, reason: "permanent" };
  }
  const found = findEmailRow(rows, emailColumn, email) >= 0;
  return { ok: true, found };
}

export async function recoverPendingAlumniSubmissions(
  env: PlatformEnv,
  limit = 100,
): Promise<{ pending: number; enqueued: number }> {
  const db = createDb(env.DB);
  const pending = await db
    .select({ id: alumniSubmissions.id })
    .from(alumniSubmissions)
    .where(and(isNull(alumniSubmissions.syncedAt), isNull(alumniSubmissions.syncFailedAt)))
    .orderBy(asc(alumniSubmissions.createdAt))
    .limit(limit);
  if (pending.length === 0) {
    return { pending: 0, enqueued: 0 };
  }
  const pendingOutboxRows = await env.DB.prepare(
    `SELECT payload_json FROM job_outbox
     WHERE status = 'pending' AND job_type = 'alumni.sync_sheet'`,
  ).all<{ payload_json: string }>();
  const alreadyQueuedIds = new Set<string>();
  for (const row of pendingOutboxRows.results ?? []) {
    try {
      const parsed = JSON.parse(row.payload_json) as { alumniRecordId?: unknown };
      if (typeof parsed.alumniRecordId === "string") {
        alreadyQueuedIds.add(parsed.alumniRecordId);
      }
    } catch {
      // Ignore malformed rows; drainJobOutbox handles them.
    }
  }
  const toRecover = pending.filter((row) => !alreadyQueuedIds.has(row.id));
  if (toRecover.length === 0) {
    return { pending: pending.length, enqueued: 0 };
  }
  const results = await Promise.allSettled(
    toRecover.map((row) => enqueueJob(env, { type: "alumni.sync_sheet", alumniRecordId: row.id })),
  );
  let enqueued = 0;
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (result?.status === "fulfilled") {
      enqueued++;
    } else if (result?.status === "rejected") {
      console.error(
        JSON.stringify({
          level: "error",
          event: "alumni.recovery_enqueue_failed",
          association: env.ASSOCIATION_ID,
          alumniRecordId: toRecover[i]?.id,
          error: result.reason instanceof Error ? result.reason.message : String(result.reason),
        }),
      );
    }
  }
  return { pending: pending.length, enqueued };
}
