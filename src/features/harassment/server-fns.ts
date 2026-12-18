import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { requirePermission } from "@/platform/auth/session";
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

const HarassmentReportAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "new", "reviewed"]).optional(),
  contact: z.enum(["all", "identified", "anonymous"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listHarassmentReportsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => HarassmentReportAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "harassment.report.view");
    return listHarassmentReportsAdminPage(env, data);
  });

export const getHarassmentReportAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "harassment.report.view");
    return getHarassmentReportByIdAdmin(env, data.id);
  });

const HarassmentRecipientAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  active: z.enum(["all", "active", "paused"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listHarassmentRecipientsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => HarassmentRecipientAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "harassment.recipient.change");
    return listHarassmentRecipientsAdminPage(env, data);
  });

export const setHarassmentReviewedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ reportId: z.string().min(1), isReviewed: z.boolean() }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "harassment.report.change");
    return setHarassmentReviewed(env, data.reportId, data.isReviewed);
  });

export const deleteHarassmentReportAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    // The permission catalogue has no `harassment.report.delete` key, so deleting a
    // report is gated on `harassment.report.change`, the write permission for reports.
    await requirePermission(env, getRequestHeaders(), "harassment.report.change");
    const ok = await deleteHarassmentReportAdmin(env, data.id);
    return { ok };
  });

export const addHarassmentRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ email: z.string().trim().email() }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "harassment.recipient.change");
    return addHarassmentRecipient(env, data.email);
  });

export const setHarassmentRecipientActiveFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ id: z.string().min(1), isActive: z.boolean() }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "harassment.recipient.change");
    const ok = await setHarassmentRecipientActive(env, data.id, data.isActive);
    return { ok };
  });

export const deleteHarassmentRecipientFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "harassment.recipient.change");
    const ok = await deleteHarassmentRecipient(env, data.id);
    return { ok };
  });
