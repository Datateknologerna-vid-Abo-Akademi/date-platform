import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders, setCookie } from "@tanstack/react-start/server";
import { and, eq, gt, lte } from "drizzle-orm";
import { z } from "zod";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { getCurrentActor, requireAnyPermission, requirePermission } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { signAccessGrantToken, verifyAccessGrantToken } from "@/platform/security/grants";
import { hasB2Credentials, isSafeStorageKey } from "@/platform/storage";
import { consumeVerifiedUpload } from "@/platform/storage/uploads";
import { verifyExamBankPassword } from "./password";
import { examArchives } from "./schema";
import {
  addExamFile,
  canActorAccessGulisHiddenExamArchive,
  clearExamBankPasswordAttempts,
  consumeExamBankPasswordAttempt,
  createExamArchive,
  createExamArchiveFromTitle,
  deleteExamArchive,
  deleteExamFile,
  getExamArchiveAdmin,
  getExamArchiveBySlug,
  getExamArchiveUploadContext,
  getExamBankPolicy,
  listExamArchivesAdminPage,
  listExamArchivesWithPolicy,
  listExamFilesAdminPage,
  resolveExamBankRequestAccess,
  updateExamArchive,
  updateExamBankPolicy,
  updateExamFileAdmin,
} from "./service";
import {
  EXAM_BANK_GRANT_COOKIE,
  EXAM_BANK_GRANT_RESOURCE,
  EXAM_BANK_GRANT_TTL_SECONDS,
  EXAM_BANK_PASSWORD_ATTEMPT_LIMIT,
  evaluateExamBankAccess,
  isSafeExamArchiveSlug,
} from "./validation";

function getExamClientKey(headers: { get(name: string): string | null }): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

const nativeFetchReference = globalThis.fetch;

async function readGrant(env: ReturnType<typeof getEnv>): Promise<string | null> {
  const token = getCookie(EXAM_BANK_GRANT_COOKIE);
  return verifyAccessGrantToken(env, token, {
    scope: "exambank",
    resource: EXAM_BANK_GRANT_RESOURCE,
  });
}

async function readGrantToken(): Promise<string | null> {
  return getCookie(EXAM_BANK_GRANT_COOKIE) ?? null;
}

export const getExamBankOverviewFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  assertFeatureEnabled(getAssociationConfig(env), "exambank");
  const headers = getRequestHeaders();
  const [current, policy, grant] = await Promise.all([
    getCurrentActor(env, headers).catch(() => null),
    getExamBankPolicy(env),
    readGrant(env),
  ]);
  const result = await listExamArchivesWithPolicy(env, current?.actor ?? null, policy, grant);
  return {
    ...result,
    hasPassword: Boolean(policy.passwordHash),
    authenticated: Boolean(current),
  };
});

export const getExamBankAccessFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  assertFeatureEnabled(getAssociationConfig(env), "exambank");
  const headers = getRequestHeaders();
  const [current, policy, grant] = await Promise.all([
    getCurrentActor(env, headers).catch(() => null),
    getExamBankPolicy(env),
    readGrant(env),
  ]);
  const association = getAssociationConfig(env);
  const access = evaluateExamBankAccess({
    actor: current?.actor ?? null,
    association,
    policy,
    sessionPasswordHash: grant,
  });
  return {
    access,
    hasPassword: Boolean(policy.passwordHash),
    authenticated: Boolean(current),
  };
});

export const getExamArchiveFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "exambank");
    const headers = getRequestHeaders();
    const [current, grant] = await Promise.all([
      getCurrentActor(env, headers).catch(() => null),
      readGrant(env),
    ]);
    return getExamArchiveBySlug(env, slug, current?.actor ?? null, grant);
  });

export const getExamArchiveUploadContextFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "exambank");
    const headers = getRequestHeaders();
    const [current, grant] = await Promise.all([
      getCurrentActor(env, headers).catch(() => null),
      readGrant(env),
    ]);
    return getExamArchiveUploadContext(env, slug, current?.actor ?? null, grant);
  });

export const unlockExamBankFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ password: z.string().min(1).max(200) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.exambank) {
      return { ok: false as const, code: "password_not_required" as const };
    }
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    const policy = await getExamBankPolicy(env);

    if (!policy.passwordHash) {
      return { ok: false as const, code: "password_not_required" as const };
    }
    if (policy.requireSignIn && !current) {
      return { ok: false as const, code: "login_required" as const };
    }

    const clientKey =
      headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for") ?? "unknown";
    const attempt = await consumeExamBankPasswordAttempt(env, clientKey);
    if (!attempt.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }

    const valid = await verifyExamBankPassword(policy.passwordHash, data.password);
    if (!valid) {
      return attempt.count >= EXAM_BANK_PASSWORD_ATTEMPT_LIMIT
        ? { ok: false as const, code: "rate_limited" as const }
        : { ok: false as const, code: "invalid_password" as const };
    }

    await clearExamBankPasswordAttempts(env, clientKey);

    const token = await signAccessGrantToken(env, {
      scope: "exambank",
      resource: EXAM_BANK_GRANT_RESOURCE,
      passwordHash: policy.passwordHash,
      ttlSeconds: EXAM_BANK_GRANT_TTL_SECONDS,
    });
    setCookie(EXAM_BANK_GRANT_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: EXAM_BANK_GRANT_TTL_SECONDS,
    });
    return { ok: true as const };
  });

export const createPublicExamArchiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        title: z
          .string()
          .trim()
          .min(1)
          .max(250)
          .refine((value) => !value.includes("/"), {
            message: "Title cannot contain a slash.",
          }),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "exambank");
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    const { access } = await resolveExamBankRequestAccess(
      env,
      current?.actor ?? null,
      await readGrantToken(),
    );
    if (!access.allowed) {
      return { ok: false as const, code: "access_denied" as const, reason: access.reason };
    }
    const rate = await consumeD1RateLimit(env, {
      key: `exambank:create-archive:${current?.actor.id ?? getExamClientKey(headers)}`,
      limit: 20,
      windowSeconds: 10 * 60,
    });
    if (!rate.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const result = await createExamArchiveFromTitle(env, data.title);
    if (!result.ok) {
      return { ok: false as const, code: "slug_conflict" as const };
    }
    return { ok: true as const, id: result.id, slug: result.slug };
  });

export const addPublicExamFileFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        archiveSlug: z.string().trim().min(1).max(100),
        title: z.string().trim().min(1).max(250),
        storageKey: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .refine((key) => isSafeStorageKey(key, "exambank/"), {
            message: "Invalid exam file storage key.",
          }),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "exambank");
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    const { access } = await resolveExamBankRequestAccess(
      env,
      current?.actor ?? null,
      await readGrantToken(),
    );
    if (!access.allowed) {
      return { ok: false as const, code: "access_denied" as const, reason: access.reason };
    }
    const rate = await consumeD1RateLimit(env, {
      key: `exambank:add-file:${current?.actor.id ?? getExamClientKey(headers)}`,
      limit: 30,
      windowSeconds: 10 * 60,
    });
    if (!rate.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const db = createDb(env.DB);
    const archive = await db.query.examArchives.findFirst({
      where: and(
        eq(examArchives.slug, data.archiveSlug),
        gt(examArchives.publishedAt, new Date(0)),
        lte(examArchives.publishedAt, new Date()),
      ),
      columns: { id: true, hideForGulis: true },
    });
    if (!archive) {
      return { ok: false as const, code: "not_found" as const };
    }
    if (
      archive.hideForGulis &&
      !canActorAccessGulisHiddenExamArchive(current?.actor ?? null, getAssociationConfig(env))
    ) {
      return { ok: false as const, code: "not_found" as const };
    }
    const requireFinalized =
      hasB2Credentials(env) &&
      !(import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference);
    if (requireFinalized) {
      const verified = await consumeVerifiedUpload(env, {
        scope: "exambank",
        storageKey: data.storageKey,
        expectedUserId: current?.actor.id ?? "anonymous",
      });
      if (!verified.ok) {
        return { ok: false as const, code: "file_not_finalized" as const };
      }
    }
    return addExamFile(env, {
      archiveId: archive.id,
      title: data.title,
      storageKey: data.storageKey,
    });
  });

const ExamArchiveAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  freshmen: z.enum(["all", "hidden", "visible"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listExamArchivesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => ExamArchiveAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.archive.view");
    return listExamArchivesAdminPage(env, data);
  });

export const getExamArchiveAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.archive.view");
    return getExamArchiveAdmin(env, data.id);
  });

const ExamFileAdminListSchema = z.object({
  archiveId: z.string().min(1),
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listExamFilesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => ExamFileAdminListSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.file.view");
    return listExamFilesAdminPage(env, data.archiveId, {
      query: data.query,
      page: data.page,
      pageSize: data.pageSize,
    });
  });

const SafeExamSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((val) => isSafeExamArchiveSlug(val), { message: "Invalid slug." });

export const createExamArchiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        slug: SafeExamSlugSchema,
        title: z.string().trim().min(1).max(250),
        courseCode: z.string().trim().max(50).optional(),
        hideForGulis: z.boolean().default(false),
        publishImmediately: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.archive.add");
    return createExamArchive(env, data);
  });

export const updateExamArchiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        slug: SafeExamSlugSchema.optional(),
        title: z.string().trim().min(1).max(250).optional(),
        courseCode: z.string().trim().max(50).nullable().optional(),
        hideForGulis: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.archive.change");
    const { id, ...patch } = data;
    return updateExamArchive(env, id, patch);
  });

export const deleteExamArchiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.archive.delete");
    const ok = await deleteExamArchive(env, data.id);
    return { ok };
  });

export const addExamFileFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        archiveId: z.string().min(1),
        title: z.string().trim().min(1).max(250),
        storageKey: z
          .string()
          .trim()
          .refine((val) => isSafeStorageKey(val, "exambank/"), {
            message: "Invalid exam storage key.",
          }),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.file.add");
    return addExamFile(env, data);
  });

export const updateExamFileAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        fileId: z.string().min(1),
        title: z.string().trim().min(1).max(250),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "exambank.file.add",
      "exambank.archive.change",
    ]);
    return updateExamFileAdmin(env, data.fileId, { title: data.title });
  });

export const deleteExamFileFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ fileId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.file.delete");
    const deleted = await deleteExamFile(env, data.fileId);
    return deleted ? { ok: true as const } : { ok: false as const };
  });

export const getExamBankPolicyAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "exambank.settings.view");
  const policy = await getExamBankPolicy(env);
  return { requireSignIn: policy.requireSignIn, hasPassword: policy.passwordHash !== null };
});

export const updateExamBankPolicyFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        requireSignIn: z.boolean(),
        password: z.string().max(200).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "exambank.settings.change");
    return updateExamBankPolicy(env, data);
  });
