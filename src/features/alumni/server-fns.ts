import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { AdminIdSchema, AdminListPageSchema } from "@/platform/database/pagination";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { verifyTurnstile } from "@/platform/security/turnstile";
import {
  addAlumniRecipient,
  createAndDispatchAlumniUpdateToken,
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
    const association = getAssociationConfig(env);
    const token = await createAndDispatchAlumniUpdateToken(
      env,
      data.email,
      association.defaultLocale,
    );
    if (!token) {
      return { ok: false as const, code: "alumni_disabled" as const };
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

export const listAlumniRecipientsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AdminListPageSchema.parse(input ?? {}))
  .handler(
    adminHandler("alumni.recipient.view", ({ env, data }) =>
      listAlumniRecipientsAdminPage(env, data),
    ),
  );

const AlumniSubmissionAdminListSchema = AdminListPageSchema.extend({
  sync: z.enum(["all", "pending", "synced"]).optional(),
});

export const listAlumniSubmissionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AlumniSubmissionAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("alumni.submission.view", ({ env, data }) =>
      listAlumniSubmissionsAdminPage(env, data),
    ),
  );

export const getAlumniSubmissionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("alumni.submission.view", ({ env, data }) =>
      getAlumniSubmissionAdmin(env, data.id),
    ),
  );

export const addAlumniRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ email: z.string().email() }).parse(input))
  .handler(
    adminHandler("alumni.recipient.add", ({ env, data }) => addAlumniRecipient(env, data.email)),
  );

export const deleteAlumniRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("alumni.recipient.delete", async ({ env, data }) => ({
      ok: await deleteAlumniRecipient(env, data.id),
    })),
  );

export const markAlumniSubmissionSyncedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("alumni.submission.change", async ({ env, data }) => ({
      ok: await markAlumniSubmissionSynced(env, data.id),
    })),
  );

export const retryAlumniSubmissionSyncAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("alumni.submission.change", ({ env, data }) =>
      retryAlumniSubmissionSyncAdmin(env, data.id),
    ),
  );
