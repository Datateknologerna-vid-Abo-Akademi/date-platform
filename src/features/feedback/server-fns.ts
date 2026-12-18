import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { requirePermission } from "@/platform/auth/session";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { verifyTurnstile } from "@/platform/security/turnstile";
import {
  addFeedbackRecipient,
  consumeFeedbackSubmitRateLimit,
  deleteFeedbackRecipient,
  deleteFeedbackSubmissionAdmin,
  getFeedbackIntroSettings,
  getFeedbackSubmissionByIdAdmin,
  listFeedbackRecipientsAdminPage,
  listFeedbackSubmissionsAdminPage,
  setFeedbackRecipientActive,
  submitFeedback,
  updateFeedbackIntroSettings,
} from "./service";
import { FeedbackSubmissionInputSchema } from "./validation";

export const getFeedbackIntroFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  return getFeedbackIntroSettings(env);
});

export const submitFeedbackFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.feedback) {
      return { ok: false as const, code: "feedback_disabled" as const };
    }
    const parsed = FeedbackSubmissionInputSchema.safeParse(data);
    if (!parsed.success) {
      return { ok: false as const, code: "validation_failed" as const };
    }
    const headers = getRequestHeaders();
    const clientIp = headers.get("cf-connecting-ip");
    if (!(await consumeFeedbackSubmitRateLimit(env, clientIp))) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const captcha = await verifyTurnstile(env, parsed.data.turnstileToken, clientIp);
    if (!captcha.ok) {
      return { ok: false as const, code: "captcha_failed" as const };
    }
    const submission = await submitFeedback(env, parsed.data);
    return { ok: true as const, id: submission.id, auditLabel: submission.auditLabel };
  });

const FeedbackSubmissionAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  contact: z.enum(["all", "identified", "anonymous"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listFeedbackSubmissionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => FeedbackSubmissionAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.submission.view");
    return listFeedbackSubmissionsAdminPage(env, data);
  });

export const getFeedbackSubmissionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.submission.view");
    return getFeedbackSubmissionByIdAdmin(env, data.id);
  });

export const deleteFeedbackSubmissionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    // The permission catalogue has no `feedback.submission.delete` key, so deleting a
    // submission is gated on `feedback.settings.change`, the write permission for feedback.
    await requirePermission(env, getRequestHeaders(), "feedback.settings.change");
    const ok = await deleteFeedbackSubmissionAdmin(env, data.id);
    return { ok };
  });

export const getFeedbackIntroSettingsAdminFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.settings.change");
    return getFeedbackIntroSettings(env);
  },
);

const FeedbackRecipientAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  active: z.enum(["all", "active", "paused"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listFeedbackRecipientsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => FeedbackRecipientAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.settings.change");
    return listFeedbackRecipientsAdminPage(env, data);
  });

export const updateFeedbackIntroSettingsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        introTextSv: z.string().trim().max(4000),
        introTextEn: z.string().trim().max(4000).default(""),
        introTextFi: z.string().trim().max(4000).default(""),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.settings.change");
    return updateFeedbackIntroSettings(env, data);
  });

export const addFeedbackRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ email: z.string().trim().email() }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.settings.change");
    return addFeedbackRecipient(env, data.email);
  });

export const setFeedbackRecipientActiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ id: z.string().min(1), isActive: z.boolean() }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.settings.change");
    const ok = await setFeedbackRecipientActive(env, data.id, data.isActive);
    return { ok };
  });

export const deleteFeedbackRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "feedback.settings.change");
    const ok = await deleteFeedbackRecipient(env, data.id);
    return { ok };
  });
