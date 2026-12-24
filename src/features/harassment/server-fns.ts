import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { AdminIdSchema, AdminListPageSchema } from "@/platform/database/pagination";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { verifyTurnstile } from "@/platform/security/turnstile";
import {
  addHarassmentRecipient,
  deleteHarassmentRecipient,
  deleteHarassmentReportAdmin,
  getHarassmentReportByIdAdmin,
  listHarassmentRecipientsAdminPage,
  listHarassmentReportsAdminPage,
  setHarassmentRecipientActive,
  setHarassmentReviewed,
  submitHarassmentReport,
} from "./service";
import { HarassmentReportInputSchema } from "./validation";

export const submitHarassmentReportFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.harassment) {
      return { ok: false as const, code: "harassment_disabled" as const };
    }
    const parsed = HarassmentReportInputSchema.safeParse(data);
    if (!parsed.success) {
      return { ok: false as const, code: "validation_failed" as const };
    }
    const clientIp = getRequestHeaders().get("cf-connecting-ip");
    const rateLimit = await consumeD1RateLimit(env, {
      key: `harassment:submit:${clientIp?.trim().toLowerCase() || "unknown"}`,
      limit: 5,
      windowSeconds: 600,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const captcha = await verifyTurnstile(env, parsed.data.turnstileToken, clientIp);
    if (!captcha.ok) {
      return { ok: false as const, code: "captcha_failed" as const };
    }
    const report = await submitHarassmentReport(env, parsed.data);
    return { ok: true as const, id: report.id, redactedLabel: report.redactedLabel };
  });

const HarassmentReportAdminListSchema = AdminListPageSchema.extend({
  status: z.enum(["all", "new", "reviewed"]).optional(),
  contact: z.enum(["all", "identified", "anonymous"]).optional(),
});

export const listHarassmentReportsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => HarassmentReportAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("harassment.report.view", ({ env, data }) =>
      listHarassmentReportsAdminPage(env, data),
    ),
  );

export const getHarassmentReportAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("harassment.report.view", ({ env, data }) =>
      getHarassmentReportByIdAdmin(env, data.id),
    ),
  );

const HarassmentRecipientAdminListSchema = AdminListPageSchema.extend({
  active: z.enum(["all", "active", "paused"]).optional(),
});

export const listHarassmentRecipientsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => HarassmentRecipientAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("harassment.recipient.change", ({ env, data }) =>
      listHarassmentRecipientsAdminPage(env, data),
    ),
  );

export const setHarassmentReviewedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ reportId: z.string().min(1), isReviewed: z.boolean() }).parse(input),
  )
  .handler(
    adminHandler("harassment.report.change", ({ env, data }) =>
      setHarassmentReviewed(env, data.reportId, data.isReviewed),
    ),
  );

export const deleteHarassmentReportAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    // The permission catalogue has no `harassment.report.delete` key, so deleting a
    // report is gated on `harassment.report.change`, the write permission for reports.
    adminHandler("harassment.report.change", async ({ env, data }) => ({
      ok: await deleteHarassmentReportAdmin(env, data.id),
    })),
  );

export const addHarassmentRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ email: z.string().trim().email() }).parse(input))
  .handler(
    adminHandler("harassment.recipient.change", ({ env, data }) =>
      addHarassmentRecipient(env, data.email),
    ),
  );

export const setHarassmentRecipientActiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ id: z.string().min(1), isActive: z.boolean() }).parse(input),
  )
  .handler(
    adminHandler("harassment.recipient.change", async ({ env, data }) => ({
      ok: await setHarassmentRecipientActive(env, data.id, data.isActive),
    })),
  );

export const deleteHarassmentRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("harassment.recipient.change", async ({ env, data }) => ({
      ok: await deleteHarassmentRecipient(env, data.id),
    })),
  );
