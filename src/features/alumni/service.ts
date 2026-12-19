import { and, asc, count, desc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  buildOutboxInsertStmt,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { sha256Hex } from "@/platform/security/encoding";
import { alumniEmailRecipients, alumniSubmissions, alumniUpdateTokens } from "./schema";
import { lookupAlumniEmailInDirectory } from "./sync";

const ALUMNI_TOKEN_TTL_MS = 24 * 60 * 60 * 1_000;

export async function submitAlumniForm(
  env: PlatformEnv,
  input: {
    email: string;
    fullName: string;
    graduationYear?: number;
    operation: "CREATE" | "UPDATE";
    payload?: Record<string, unknown>;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.alumni) {
    return { ok: false as const, code: "alumni_disabled" as const };
  }

  const db = createDb(env.DB);
  const normalizedEmail = input.email.trim().toLowerCase();

  if (input.operation === "CREATE") {
    const existing = await db
      .select({ id: alumniSubmissions.id })
      .from(alumniSubmissions)
      .where(
        and(
          sql`LOWER(${alumniSubmissions.email}) = ${normalizedEmail}`,
          eq(alumniSubmissions.operation, "CREATE"),
        ),
      )
      .limit(1);
    if (existing.length > 0) {
      return { ok: false as const, code: "already_registered" as const };
    }
    if (env.ALUMNI_SETTINGS?.trim()) {
      try {
        const directoryCheck = await lookupAlumniEmailInDirectory(env, normalizedEmail);
        if (directoryCheck.ok && directoryCheck.found) {
          return { ok: false as const, code: "already_registered" as const };
        }
      } catch (error) {
        console.error(
          JSON.stringify({
            level: "warn",
            event: "alumni.directory_lookup_failed",
            association: env.ASSOCIATION_ID,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
  }

  const id = crypto.randomUUID();
  const now = new Date();
  const syncEntry = prepareOutboxEntry(
    {
      type: "alumni.sync_sheet",
      alumniRecordId: id,
    },
    { now, subjectEmail: normalizedEmail },
  );

  await db.batch([
    db.insert(alumniSubmissions).values({
      id,
      email: normalizedEmail,
      fullName: input.fullName.trim(),
      graduationYear: input.graduationYear ?? null,
      operation: input.operation,
      payloadJson: JSON.stringify(input.payload ?? {}),
      createdAt: now,
    }),
    buildOutboxInsertStmt(db, syncEntry),
  ]);

  await dispatchOutboxEntriesFastPath(env, [syncEntry], { now });

  return { ok: true as const, id };
}

export async function createAlumniUpdateToken(env: PlatformEnv, email: string) {
  const association = getAssociationConfig(env);
  if (!association.features.alumni) {
    return null;
  }

  const db = createDb(env.DB);
  const now = new Date();
  const token = crypto.randomUUID();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(now.getTime() + ALUMNI_TOKEN_TTL_MS);

  await db.insert(alumniUpdateTokens).values({
    id: crypto.randomUUID(),
    token: tokenHash,
    email: email.trim().toLowerCase(),
    expiresAt,
    createdAt: now,
  });

  return { token, expiresAt };
}

/**
 * Atomically persists an alumni update token and its outbox dispatch entry so
 * transient Queue failures do not silently drop the update-link email.
 */
export async function createAndDispatchAlumniUpdateToken(
  env: PlatformEnv,
  email: string,
  locale?: "sv" | "en" | "fi",
) {
  const association = getAssociationConfig(env);
  if (!association.features.alumni) {
    return null;
  }

  const db = createDb(env.DB);
  const now = new Date();
  const normalizedEmail = email.trim().toLowerCase();
  const token = crypto.randomUUID();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(now.getTime() + ALUMNI_TOKEN_TTL_MS);
  const tokenEntry = prepareOutboxEntry(
    {
      type: "alumni.send_update_token",
      token,
      email: normalizedEmail,
      locale: locale ?? association.defaultLocale,
    },
    { now },
  );

  await db.batch([
    db.insert(alumniUpdateTokens).values({
      id: crypto.randomUUID(),
      token: tokenHash,
      email: normalizedEmail,
      expiresAt,
      createdAt: now,
    }),
    buildOutboxInsertStmt(db, tokenEntry),
  ]);

  await dispatchOutboxEntriesFastPath(env, [tokenEntry], { now });
  return { token, expiresAt };
}

export async function verifyAlumniUpdateToken(env: PlatformEnv, token: string, now = new Date()) {
  if (!getAssociationConfig(env).features.alumni) return null;
  const db = createDb(env.DB);
  const tokenHash = await sha256Hex(token);
  const row = await db.query.alumniUpdateTokens.findFirst({
    where: and(
      eq(alumniUpdateTokens.token, tokenHash),
      isNull(alumniUpdateTokens.usedAt),
      gt(alumniUpdateTokens.expiresAt, now),
    ),
  });
  return row ?? null;
}

export async function submitAlumniUpdate(
  env: PlatformEnv,
  token: string,
  input: {
    fullName: string;
    graduationYear?: number;
    payload?: Record<string, unknown>;
  },
  now = new Date(),
) {
  const association = getAssociationConfig(env);
  if (!association.features.alumni) {
    return { ok: false as const, code: "alumni_disabled" as const };
  }
  const id = crypto.randomUUID();
  const tokenHash = await sha256Hex(token);
  const syncEntry = prepareOutboxEntry(
    {
      type: "alumni.sync_sheet",
      alumniRecordId: id,
    },
    { now },
  );
  // D1 serializes batches. Only an unused token can supply the insert's email.
  const [inserted] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO alumni_submissions
      (id,email,full_name,graduation_year,operation,payload_json,created_at)
      SELECT ?,email,?,?,'UPDATE',?,? FROM alumni_update_tokens
      WHERE token=? AND used_at IS NULL AND expires_at>?`).bind(
      id,
      input.fullName.trim(),
      input.graduationYear ?? null,
      JSON.stringify(input.payload ?? {}),
      now.getTime(),
      tokenHash,
      now.getTime(),
    ),
    env.DB.prepare(`UPDATE alumni_update_tokens SET used_at=?
      WHERE token=? AND used_at IS NULL AND expires_at>?`).bind(
      now.getTime(),
      tokenHash,
      now.getTime(),
    ),
    env.DB.prepare(
      `INSERT OR IGNORE INTO job_outbox (
         id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, created_at, updated_at
       )
       SELECT ?, ?, ?, NULL, LOWER(TRIM(email)), 'pending', 0, ?, ?, ?
       FROM alumni_submissions
       WHERE id = ?`,
    ).bind(
      syncEntry.id,
      syncEntry.jobType,
      syncEntry.payloadJson,
      syncEntry.nextAttemptAt.getTime(),
      syncEntry.createdAt.getTime(),
      syncEntry.createdAt.getTime(),
      id,
    ),
  ]);
  if (!inserted?.meta.changes) return { ok: false as const, code: "invalid_token" as const };
  await dispatchOutboxEntriesFastPath(env, [syncEntry], { now });
  return { ok: true as const, id };
}

export async function listAlumniRecipientsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  return db.select().from(alumniEmailRecipients).orderBy(alumniEmailRecipients.email);
}

export type AlumniRecipientAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listAlumniRecipientsAdminPage(
  env: PlatformEnv,
  params: AlumniRecipientAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const needle = params.query?.trim().toLowerCase();
  const whereClause = needle
    ? sql`LOWER(${alumniEmailRecipients.email}) LIKE ${`%${needle}%`}`
    : undefined;
  const buildItemsQuery = (offset: number) =>
    db
      .select()
      .from(alumniEmailRecipients)
      .where(whereClause)
      .orderBy(asc(alumniEmailRecipients.email))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialItems] = await db.batch([
    db.select({ total: count() }).from(alumniEmailRecipients).where(whereClause),
    buildItemsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items =
    page === requestedPage || totalCount === 0
      ? initialItems
      : await buildItemsQuery((page - 1) * pageSize);
  return { items, totalCount, page, pageSize, totalPages };
}

export type AlumniSubmissionAdminListParams = {
  query?: string;
  sync?: "all" | "pending" | "synced";
  page?: number;
  pageSize?: number;
};

export async function listAlumniSubmissionsAdminPage(
  env: PlatformEnv,
  params: AlumniSubmissionAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${alumniSubmissions.fullName}) LIKE ${pattern} OR LOWER(${alumniSubmissions.email}) LIKE ${pattern} OR LOWER(${alumniSubmissions.operation}) LIKE ${pattern} OR LOWER(${alumniSubmissions.payloadJson}) LIKE ${pattern})`,
    );
  }
  if (params.sync === "pending") {
    conditions.push(isNull(alumniSubmissions.syncedAt));
  } else if (params.sync === "synced") {
    conditions.push(isNotNull(alumniSubmissions.syncedAt));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildItemsQuery = (offset: number) =>
    db
      .select({
        id: alumniSubmissions.id,
        email: alumniSubmissions.email,
        fullName: alumniSubmissions.fullName,
        graduationYear: alumniSubmissions.graduationYear,
        operation: alumniSubmissions.operation,
        sheetReference: alumniSubmissions.sheetReference,
        auditLoggedAt: alumniSubmissions.auditLoggedAt,
        notifiedAt: alumniSubmissions.notifiedAt,
        syncedAt: alumniSubmissions.syncedAt,
        createdAt: alumniSubmissions.createdAt,
      })
      .from(alumniSubmissions)
      .where(whereClause)
      .orderBy(desc(alumniSubmissions.createdAt), asc(alumniSubmissions.id))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialItems] = await db.batch([
    db.select({ total: count() }).from(alumniSubmissions).where(whereClause),
    buildItemsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items =
    page === requestedPage || totalCount === 0
      ? initialItems
      : await buildItemsQuery((page - 1) * pageSize);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function getAlumniSubmissionAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(alumniSubmissions)
    .where(eq(alumniSubmissions.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function addAlumniRecipient(env: PlatformEnv, email: string) {
  const db = createDb(env.DB);
  const normalized = email.trim().toLowerCase();
  await db
    .insert(alumniEmailRecipients)
    .values({ id: crypto.randomUUID(), email: normalized })
    .onConflictDoNothing();
  return { ok: true as const };
}

export async function deleteAlumniRecipient(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(alumniEmailRecipients)
    .where(eq(alumniEmailRecipients.id, id))
    .returning({ id: alumniEmailRecipients.id });
  return deleted.length > 0;
}

export async function listAlumniSubmissionsAdmin(env: PlatformEnv, limit = 200) {
  const db = createDb(env.DB);
  return db
    .select()
    .from(alumniSubmissions)
    .orderBy(desc(alumniSubmissions.createdAt))
    .limit(limit);
}

export async function markAlumniSubmissionSynced(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const updated = await db
    .update(alumniSubmissions)
    .set({ syncedAt: new Date() })
    .where(eq(alumniSubmissions.id, id))
    .returning({ id: alumniSubmissions.id });
  return updated.length > 0;
}

export async function retryAlumniSubmissionSyncAdmin(
  env: PlatformEnv,
  id: string,
): Promise<{ ok: true } | { ok: false; code: "not_found" | "already_synced" | "enqueue_failed" }> {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: alumniSubmissions.id,
      email: alumniSubmissions.email,
      syncedAt: alumniSubmissions.syncedAt,
    })
    .from(alumniSubmissions)
    .where(eq(alumniSubmissions.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return { ok: false, code: "not_found" };
  }
  if (row.syncedAt) {
    return { ok: false, code: "already_synced" };
  }
  const now = new Date();
  const syncEntry = prepareOutboxEntry(
    {
      type: "alumni.sync_sheet",
      alumniRecordId: row.id,
    },
    { now, subjectEmail: row.email },
  );
  await db.batch([
    db
      .update(alumniSubmissions)
      .set({ syncFailedAt: null })
      .where(and(eq(alumniSubmissions.id, row.id), isNull(alumniSubmissions.syncedAt))),
    buildOutboxInsertStmt(db, syncEntry),
  ]);
  const dispatch = await dispatchOutboxEntriesFastPath(env, [syncEntry], { now });
  if (dispatch.failed > 0) {
    return { ok: false, code: "enqueue_failed" };
  }
  return { ok: true };
}
