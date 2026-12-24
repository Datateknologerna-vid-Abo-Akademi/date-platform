import { hashPassword } from "better-auth/crypto";
import { and, asc, count, desc, eq, gt, lte, sql } from "drizzle-orm";
import { clearD1RateLimit, consumeD1RateLimit, readD1RateLimit } from "@/platform/auth/rate-limit";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { verifyAccessGrantToken } from "@/platform/security/grants";
import {
  createPresignedDownloadUrl,
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
  isSafeStorageKey,
} from "@/platform/storage";
import { examArchives, examBankSettings, examFiles } from "./schema";
import {
  canActorAccessGulisHiddenExamArchive,
  EXAM_BANK_GRANT_RESOURCE,
  EXAM_BANK_PASSWORD_ATTEMPT_LIMIT,
  EXAM_BANK_PASSWORD_LOCKOUT_SECONDS,
  type ExamBankPolicy,
  evaluateExamBankAccess,
  slugifyExamArchiveTitle,
} from "./validation";

export { canActorAccessGulisHiddenExamArchive };

function examBankPasswordAttemptKey(clientKey: string): string {
  return `exambank:pwd-attempts:${clientKey}`;
}

async function deleteExamObjectsBestEffort(env: PlatformEnv, storageKeys: string[]): Promise<void> {
  await deleteMediaObjectsBestEffort(
    env,
    storageKeys.map((key) => ({ visibility: "private" as const, key })),
    { requiredPrefix: "exambank/" },
  );
}

export async function resolveExamBankRequestAccess(
  env: PlatformEnv,
  actor: AuthActor | null,
  grantToken: string | null,
) {
  const association = getAssociationConfig(env);
  const policy = await getExamBankPolicy(env);
  const sessionPasswordHash = await verifyAccessGrantToken(env, grantToken, {
    scope: "exambank",
    resource: EXAM_BANK_GRANT_RESOURCE,
  });
  const access = evaluateExamBankAccess({
    actor,
    association,
    policy,
    sessionPasswordHash,
  });
  return { access, policy };
}

export async function getExamBankPolicy(env: PlatformEnv): Promise<ExamBankPolicy> {
  const db = createDb(env.DB);
  const rows = await db.select().from(examBankSettings).limit(1);
  if (!rows[0]) {
    return { requireSignIn: true, passwordHash: null };
  }
  return {
    requireSignIn: rows[0].requireSignIn,
    passwordHash: rows[0].passwordHash,
  };
}

/**
 * Checks whether a client key is currently locked out from exam bank password attempts.
 */
export async function isExamBankPasswordLocked(
  env: Pick<PlatformEnv, "DB">,
  clientKey: string,
  now = Date.now(),
): Promise<boolean> {
  const state = await readD1RateLimit(env, examBankPasswordAttemptKey(clientKey));
  if (!state) return false;
  if (state.resetAtMs <= now) return false;
  return state.count >= EXAM_BANK_PASSWORD_ATTEMPT_LIMIT;
}

/**
 * Atomically consumes a shared exam bank password attempt BEFORE password
 * verification so concurrent brute-force requests cannot race past the limit.
 */
export async function consumeExamBankPasswordAttempt(
  env: Pick<PlatformEnv, "DB">,
  clientKey: string,
) {
  return consumeD1RateLimit(env, {
    key: examBankPasswordAttemptKey(clientKey),
    limit: EXAM_BANK_PASSWORD_ATTEMPT_LIMIT,
    windowSeconds: EXAM_BANK_PASSWORD_LOCKOUT_SECONDS,
  });
}

export async function clearExamBankPasswordAttempts(
  env: Pick<PlatformEnv, "DB">,
  clientKey: string,
): Promise<void> {
  await clearD1RateLimit(env, examBankPasswordAttemptKey(clientKey));
}

/**
 * D1-backed atomic rate limiter for shared exam bank password attempts
 * (parity: 5 failures -> lockout for 15 minutes).
 */
export async function checkAndRecordExamBankPasswordAttempt(
  env: Pick<PlatformEnv, "DB">,
  clientKey: string,
  succeeded: boolean,
): Promise<{ locked: boolean; attempts: number }> {
  const key = examBankPasswordAttemptKey(clientKey);
  if (succeeded) {
    await clearD1RateLimit(env, key);
    return { locked: false, attempts: 0 };
  }

  const result = await consumeD1RateLimit(env, {
    key,
    limit: EXAM_BANK_PASSWORD_ATTEMPT_LIMIT,
    windowSeconds: EXAM_BANK_PASSWORD_LOCKOUT_SECONDS,
  });
  return {
    locked: result.count >= EXAM_BANK_PASSWORD_ATTEMPT_LIMIT,
    attempts: result.count,
  };
}

export async function listExamArchivesWithPolicy(
  env: PlatformEnv,
  actor: AuthActor | null,
  policy: ExamBankPolicy,
  sessionPasswordHash?: string | null,
) {
  const association = getAssociationConfig(env);
  const access = evaluateExamBankAccess({
    actor,
    association,
    policy,
    sessionPasswordHash,
  });

  if (!access.allowed) {
    return { access, archives: [] as Array<typeof examArchives.$inferSelect> };
  }

  const db = createDb(env.DB);
  const now = new Date();
  const hideGulisArchives = !canActorAccessGulisHiddenExamArchive(actor, association);
  const rows = await db
    .select()
    .from(examArchives)
    .where(
      and(
        gt(examArchives.publishedAt, new Date(0)),
        lte(examArchives.publishedAt, now),
        hideGulisArchives ? eq(examArchives.hideForGulis, false) : undefined,
      ),
    )
    .orderBy(asc(examArchives.title), desc(examArchives.publishedAt))
    .limit(500);

  return { access, archives: rows };
}

export async function listExamArchives(
  env: PlatformEnv,
  actor: AuthActor | null,
  sessionPasswordHash?: string | null,
) {
  const policy = await getExamBankPolicy(env);
  return listExamArchivesWithPolicy(env, actor, policy, sessionPasswordHash);
}

export async function getExamArchiveUploadContext(
  env: PlatformEnv,
  slug: string,
  actor: AuthActor | null,
  sessionPasswordHash?: string | null,
) {
  const association = getAssociationConfig(env);
  const policy = await getExamBankPolicy(env);
  const access = evaluateExamBankAccess({
    actor,
    association,
    policy,
    sessionPasswordHash,
  });

  if (!access.allowed) {
    return { access, archive: null as { id: string; slug: string; title: string } | null };
  }

  const db = createDb(env.DB);
  const archive = await db.query.examArchives.findFirst({
    where: and(
      eq(examArchives.slug, slug),
      gt(examArchives.publishedAt, new Date(0)),
      lte(examArchives.publishedAt, new Date()),
    ),
    columns: { id: true, slug: true, title: true, hideForGulis: true },
  });
  if (
    !archive ||
    (archive.hideForGulis && !canActorAccessGulisHiddenExamArchive(actor, association))
  ) {
    return { access, archive: null };
  }

  return {
    access,
    archive: { id: archive.id, slug: archive.slug, title: archive.title },
  };
}

export async function getExamArchiveBySlug(
  env: PlatformEnv,
  slug: string,
  actor: AuthActor | null,
  sessionPasswordHash?: string | null,
) {
  const association = getAssociationConfig(env);
  const policy = await getExamBankPolicy(env);
  const access = evaluateExamBankAccess({
    actor,
    association,
    policy,
    sessionPasswordHash,
  });

  if (!access.allowed) {
    return { access, archive: null, files: [] };
  }

  const db = createDb(env.DB);
  const archive = await db.query.examArchives.findFirst({
    where: and(
      eq(examArchives.slug, slug),
      gt(examArchives.publishedAt, new Date(0)),
      lte(examArchives.publishedAt, new Date()),
    ),
  });
  if (
    !archive ||
    (archive.hideForGulis && !canActorAccessGulisHiddenExamArchive(actor, association))
  ) {
    return { access, archive: null, files: [] };
  }

  const files = await db
    .select()
    .from(examFiles)
    .where(eq(examFiles.archiveId, archive.id))
    .orderBy(desc(examFiles.createdAt))
    .limit(500);

  const hasB2Creds = hasB2Credentials(env);
  const resolved = await Promise.all(
    files.map(async (file) => ({
      ...file,
      downloadUrl: hasB2Creds ? await createPresignedDownloadUrl(env, file.storageKey, 300) : null,
    })),
  );

  return { access, archive, files: resolved };
}

export async function listExamArchivesAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [archives, counts] = await Promise.all([
    db.select().from(examArchives).orderBy(asc(examArchives.title)),
    db
      .select({ archiveId: examFiles.archiveId, files: count() })
      .from(examFiles)
      .groupBy(examFiles.archiveId),
  ]);
  const countMap = new Map(counts.map((row) => [row.archiveId, Number(row.files)]));
  return archives.map((archive) => ({ ...archive, fileCount: countMap.get(archive.id) ?? 0 }));
}

export type ExamArchiveAdminListParams = {
  query?: string;
  freshmen?: "all" | "hidden" | "visible";
  page?: number;
  pageSize?: number;
};

export async function listExamArchivesAdminPage(
  env: PlatformEnv,
  params: ExamArchiveAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${examArchives.title}) LIKE ${pattern} OR LOWER(${examArchives.slug}) LIKE ${pattern} OR LOWER(COALESCE(${examArchives.courseCode}, '')) LIKE ${pattern})`,
    );
  }
  if (params.freshmen === "hidden") {
    conditions.push(eq(examArchives.hideForGulis, true));
  } else if (params.freshmen === "visible") {
    conditions.push(eq(examArchives.hideForGulis, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db.select({ total: count() }).from(examArchives).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: examArchives.id,
      slug: examArchives.slug,
      title: examArchives.title,
      courseCode: examArchives.courseCode,
      hideForGulis: examArchives.hideForGulis,
      publishedAt: examArchives.publishedAt,
      createdAt: examArchives.createdAt,
      fileCount: count(examFiles.id),
    })
    .from(examArchives)
    .leftJoin(examFiles, eq(examFiles.archiveId, examArchives.id))
    .where(whereClause)
    .groupBy(examArchives.id)
    .orderBy(desc(examArchives.publishedAt), asc(examArchives.slug))
    .limit(pageSize)
    .offset(offset);

  return {
    items: rows.map((row) => ({ ...row, fileCount: Number(row.fileCount) })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getExamArchiveAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const archive = await db.query.examArchives.findFirst({
    where: eq(examArchives.id, id),
  });
  if (!archive) return null;
  const [countRow] = await db
    .select({ total: count() })
    .from(examFiles)
    .where(eq(examFiles.archiveId, id));
  return { ...archive, fileCount: Number(countRow?.total ?? 0) };
}

export type ExamFileAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listExamFilesAdminPage(
  env: PlatformEnv,
  archiveId: string,
  params: ExamFileAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [eq(examFiles.archiveId, archiveId)];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${examFiles.title}) LIKE ${pattern} OR LOWER(${examFiles.storageKey}) LIKE ${pattern})`,
    );
  }
  const whereClause = and(...conditions);
  const [countRow] = await db.select({ total: count() }).from(examFiles).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const rows = await db
    .select()
    .from(examFiles)
    .where(whereClause)
    .orderBy(desc(examFiles.createdAt), asc(examFiles.id))
    .limit(pageSize)
    .offset(offset);
  const hasB2Creds = hasB2Credentials(env);
  const items = await Promise.all(
    rows.map(async (file) => ({
      ...file,
      downloadUrl:
        hasB2Creds && isSafeStorageKey(file.storageKey, "exambank/")
          ? await createPresignedDownloadUrl(env, file.storageKey, 300)
          : null,
    })),
  );
  return { items, totalCount, page, pageSize, totalPages };
}

export async function createExamArchive(
  env: PlatformEnv,
  input: {
    slug: string;
    title: string;
    courseCode?: string;
    hideForGulis: boolean;
    publishImmediately: boolean;
  },
) {
  const db = createDb(env.DB);
  const now = new Date();
  const id = crypto.randomUUID();
  try {
    await db.insert(examArchives).values({
      id,
      slug: input.slug,
      title: input.title,
      courseCode: input.courseCode || null,
      hideForGulis: input.hideForGulis,
      publishedAt: input.publishImmediately ? now : new Date(0),
      createdAt: now,
    });
    return { ok: true as const, id, slug: input.slug };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false as const, code: "slug_conflict" as const };
    }
    throw error;
  }
}

export async function createExamArchiveFromTitle(
  env: PlatformEnv,
  title: string,
): Promise<{ ok: true; id: string; slug: string } | { ok: false; code: "slug_conflict" }> {
  const db = createDb(env.DB);
  const baseSlug = slugifyExamArchiveTitle(title);
  for (let attempt = 0; attempt < 20; attempt++) {
    const slug = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`;
    const id = crypto.randomUUID();
    const now = new Date();
    const inserted = await db
      .insert(examArchives)
      .values({
        id,
        slug,
        title,
        courseCode: null,
        hideForGulis: false,
        publishedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: examArchives.id });
    if (inserted[0]) {
      return { ok: true, id: inserted[0].id, slug };
    }
  }
  return { ok: false, code: "slug_conflict" };
}

export async function updateExamArchive(
  env: PlatformEnv,
  id: string,
  patch: {
    slug?: string;
    title?: string;
    courseCode?: string | null;
    hideForGulis?: boolean;
  },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "slug_conflict" }> {
  const db = createDb(env.DB);
  const set = {
    ...(patch.slug !== undefined ? { slug: patch.slug } : {}),
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.courseCode !== undefined ? { courseCode: patch.courseCode || null } : {}),
    ...(patch.hideForGulis !== undefined ? { hideForGulis: patch.hideForGulis } : {}),
  };
  if (Object.keys(set).length === 0) {
    const existing = await db
      .select({ id: examArchives.id })
      .from(examArchives)
      .where(eq(examArchives.id, id))
      .limit(1);
    return existing.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  }
  try {
    const updated = await db
      .update(examArchives)
      .set(set)
      .where(eq(examArchives.id, id))
      .returning({ id: examArchives.id });
    return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "slug_conflict" };
    }
    throw error;
  }
}

export async function deleteExamArchive(env: PlatformEnv, id: string): Promise<boolean> {
  const db = createDb(env.DB);
  const [deletedFiles, deletedArchives] = await db.batch([
    db
      .delete(examFiles)
      .where(eq(examFiles.archiveId, id))
      .returning({ storageKey: examFiles.storageKey }),
    db.delete(examArchives).where(eq(examArchives.id, id)).returning({ id: examArchives.id }),
  ]);
  if (deletedArchives.length === 0) return false;
  await deleteExamObjectsBestEffort(
    env,
    deletedFiles.map((file) => file.storageKey),
  );
  return true;
}

export async function addExamFile(
  env: PlatformEnv,
  input: { archiveId: string; title: string; storageKey: string },
): Promise<{ ok: true } | { ok: false; code: "key_conflict" | "not_found" }> {
  const db = createDb(env.DB);
  const [existingArchive, existingKey] = await Promise.all([
    db
      .select({ id: examArchives.id })
      .from(examArchives)
      .where(eq(examArchives.id, input.archiveId))
      .limit(1),
    db
      .select({ id: examFiles.id })
      .from(examFiles)
      .where(eq(examFiles.storageKey, input.storageKey))
      .limit(1),
  ]);
  if (existingArchive.length === 0) {
    return { ok: false, code: "not_found" };
  }
  if (existingKey.length > 0) {
    return { ok: false, code: "key_conflict" };
  }
  try {
    await db.insert(examFiles).values({
      id: crypto.randomUUID(),
      archiveId: input.archiveId,
      title: input.title,
      storageKey: input.storageKey,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "key_conflict" };
    }
    throw error;
  }
  return { ok: true as const };
}

export async function listExamFilesAdmin(env: PlatformEnv, archiveId: string) {
  const db = createDb(env.DB);
  return db
    .select()
    .from(examFiles)
    .where(eq(examFiles.archiveId, archiveId))
    .orderBy(asc(examFiles.createdAt));
}

export async function updateExamFileAdmin(
  env: PlatformEnv,
  fileId: string,
  input: { title: string },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "title_required" }> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    return { ok: false, code: "title_required" };
  }
  const db = createDb(env.DB);
  const updated = await db
    .update(examFiles)
    .set({ title: cleanTitle })
    .where(eq(examFiles.id, fileId))
    .returning({ id: examFiles.id });
  return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
}

export async function deleteExamFile(env: PlatformEnv, fileId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(examFiles)
    .where(eq(examFiles.id, fileId))
    .returning({ id: examFiles.id, storageKey: examFiles.storageKey });
  if (deleted.length === 0) return false;
  await deleteExamObjectsBestEffort(
    env,
    deleted.map((file) => file.storageKey),
  );
  return true;
}

export async function updateExamBankPolicy(
  env: PlatformEnv,
  input: { requireSignIn: boolean; password?: string | null },
) {
  const db = createDb(env.DB);
  const existing = await db.select().from(examBankSettings).limit(1);
  const passwordHash =
    input.password === undefined
      ? (existing[0]?.passwordHash ?? null)
      : input.password === null || input.password.trim() === ""
        ? null
        : await hashPassword(input.password);

  const updatedAt = new Date();
  await db
    .insert(examBankSettings)
    .values({
      id: existing[0]?.id ?? "legacy-settings",
      requireSignIn: input.requireSignIn,
      passwordHash,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: examBankSettings.id,
      set: { requireSignIn: input.requireSignIn, passwordHash, updatedAt },
    });
  return { ok: true as const };
}
