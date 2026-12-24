import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { AdminIdSchema, AdminListPageSchema } from "@/platform/database/pagination";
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

const FeedbackSubmissionAdminListSchema = AdminListPageSchema.extend({
  contact: z.enum(["all", "identified", "anonymous"]).optional(),
});

export const listFeedbackSubmissionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => FeedbackSubmissionAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("feedback.submission.view", ({ env, data }) =>
      listFeedbackSubmissionsAdminPage(env, data),
    ),
  );

export const getFeedbackSubmissionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("feedback.submission.view", ({ env, data }) =>
      getFeedbackSubmissionByIdAdmin(env, data.id),
    ),
  );

export const deleteFeedbackSubmissionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    // The permission catalogue has no `feedback.submission.delete` key, so deleting a
    // submission is gated on `feedback.settings.change`, the write permission for feedback.
    adminHandler("feedback.settings.change", async ({ env, data }) => ({
      ok: await deleteFeedbackSubmissionAdmin(env, data.id),
    })),
  );

export const getFeedbackIntroSettingsAdminFn = createServerFn({ method: "GET" }).handler(
  adminHandler("feedback.settings.change", ({ env }) => getFeedbackIntroSettings(env)),
);

const FeedbackRecipientAdminListSchema = AdminListPageSchema.extend({
  active: z.enum(["all", "active", "paused"]).optional(),
});

export const listFeedbackRecipientsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => FeedbackRecipientAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("feedback.settings.change", ({ env, data }) =>
      listFeedbackRecipientsAdminPage(env, data),
    ),
  );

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
  .handler(
    adminHandler("feedback.settings.change", ({ env, data }) =>
      updateFeedbackIntroSettings(env, data),
    ),
  );

export const addFeedbackRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ email: z.string().trim().email() }).parse(input))
  .handler(
    adminHandler("feedback.settings.change", ({ env, data }) =>
      addFeedbackRecipient(env, data.email),
    ),
  );

export const setFeedbackRecipientActiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ id: z.string().min(1), isActive: z.boolean() }).parse(input),
  )
  .handler(
    adminHandler("feedback.settings.change", async ({ env, data }) => ({
      ok: await setFeedbackRecipientActive(env, data.id, data.isActive),
    })),
  );

export const deleteFeedbackRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("feedback.settings.change", async ({ env, data }) => ({
      ok: await deleteFeedbackRecipient(env, data.id),
    })),
  );
