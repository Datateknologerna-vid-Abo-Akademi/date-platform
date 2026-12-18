import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { requirePermission } from "@/platform/auth/session";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { enqueueJob } from "@/platform/jobs/producer";
import { verifyTurnstile } from "@/platform/security/turnstile";
import {
  addAlumniRecipient,
  createAlumniUpdateToken,
  deleteAlumniRecipient,
  getAlumniSubmissionAdmin,
  listAlumniRecipientsAdminPage,
  listAlumniSubmissionsAdminPage,
  markAlumniSubmissionSynced,
  retryAlumniSubmissionSyncAdmin,
  submitAlumniForm,
  submitAlumniUpdate,
  verifyAlumniUpdateToken,
} from "./service";
import {
  AlumniSignupInputSchema,
  AlumniUpdateInputSchema,
  AlumniUpdateRequestSchema,
} from "./validation";

function buildPayload(input: z.infer<typeof AlumniSignupInputSchema>) {
  const { turnstileToken: _token, consent: _consent, ...payload } = input;
  return payload;
}

export const submitAlumniSignupFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AlumniSignupInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.alumni) {
      return { ok: false as const, code: "alumni_disabled" as const };
    }
    const headers = getRequestHeaders();
    const clientIp = headers.get("cf-connecting-ip");
    const rateLimit = await consumeD1RateLimit(env, {
      key: `alumni:signup:${clientIp?.trim().toLowerCase() || "unknown"}`,
      limit: 5,
      windowSeconds: 900,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const captcha = await verifyTurnstile(env, data.turnstileToken, clientIp);
    if (!captcha.ok) {
      return { ok: false as const, code: "captcha_failed" as const };
    }
    return submitAlumniForm(env, {
      email: data.email,
      fullName: `${data.firstName} ${data.lastName}`.trim(),
      graduationYear: data.yearOfAdmission,
      operation: "CREATE",
      payload: buildPayload(data),
    });
  });

export const requestAlumniUpdateFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AlumniUpdateRequestSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.alumni) {
      return { ok: false as const, code: "alumni_disabled" as const };
    }
    const headers = getRequestHeaders();
    const clientIp = headers.get("cf-connecting-ip");
    const rateLimit = await consumeD1RateLimit(env, {
      key: `alumni:update-request:${clientIp?.trim().toLowerCase() || "unknown"}`,
      limit: 5,
      windowSeconds: 900,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const captcha = await verifyTurnstile(env, data.turnstileToken, clientIp);
    if (!captcha.ok) {
      return { ok: false as const, code: "captcha_failed" as const };
    }
    const token = await createAlumniUpdateToken(env, data.email);
    if (!token) {
      return { ok: false as const, code: "alumni_disabled" as const };
    }
    const association = getAssociationConfig(env);
    try {
      await enqueueJob(env, {
        type: "alumni.send_update_token",
        token: token.token,
        email: data.email,
        locale: association.defaultLocale,
      });
    } catch (error) {
      console.error("Failed to enqueue alumni update token email:", error);
    }
    return { ok: true as const };
  });

export const getAlumniUpdateTokenFn = createServerFn({ method: "GET" })
  .validator((token: string) => z.string().min(1).parse(token))
  .handler(async ({ data: token }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.alumni) {
      return { status: "disabled" as const };
    }
    const row = await verifyAlumniUpdateToken(env, token);
    return row ? { status: "ok" as const, email: row.email } : { status: "not_found" as const };
  });

export const submitAlumniUpdateFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AlumniUpdateInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.alumni) {
      return { ok: false as const, code: "alumni_disabled" as const };
    }
    const clientIp = getRequestHeaders().get("cf-connecting-ip");
    const rateLimit = await consumeD1RateLimit(env, {
      key: `alumni:update-submit:${clientIp?.trim().toLowerCase() || "unknown"}`,
      limit: 10,
      windowSeconds: 900,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    return submitAlumniUpdate(env, data.token, data);
  });

const AlumniRecipientAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAlumniRecipientsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AlumniRecipientAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "alumni.recipient.view");
    return listAlumniRecipientsAdminPage(env, data);
  });

const AlumniSubmissionAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  sync: z.enum(["all", "pending", "synced"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAlumniSubmissionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AlumniSubmissionAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "alumni.submission.view");
    return listAlumniSubmissionsAdminPage(env, data);
  });

export const getAlumniSubmissionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "alumni.submission.view");
    return getAlumniSubmissionAdmin(env, data.id);
  });

export const addAlumniRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ email: z.string().email() }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "alumni.recipient.add");
    return addAlumniRecipient(env, data.email);
  });

export const deleteAlumniRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "alumni.recipient.delete");
    const deleted = await deleteAlumniRecipient(env, data.id);
    return deleted ? { ok: true as const } : { ok: false as const };
  });

export const markAlumniSubmissionSyncedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "alumni.submission.change");
    const updated = await markAlumniSubmissionSynced(env, data.id);
    return updated ? { ok: true as const } : { ok: false as const };
  });

export const retryAlumniSubmissionSyncAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "alumni.submission.change");
    return retryAlumniSubmissionSyncAdmin(env, data.id);
  });
