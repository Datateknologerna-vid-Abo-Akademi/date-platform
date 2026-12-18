import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { ForbiddenError, requireAnyPermission, requirePermission } from "@/platform/auth/session";
import { getEnv } from "@/platform/env";
import { hasPermission } from "@/platform/permissions";
import {
  deleteBillingInvoiceAdmin,
  deleteEventBillingConfigAdmin,
  exportEventInvoicesCsv,
  getBillingConfigAdmin,
  hasEventBillingConfig,
  listBillingConfigsAdminPage,
  listBillingEventOptionsAdmin,
  listBillingInvoiceEventOptionsAdmin,
  listBillingInvoicesAdminPage,
  upsertEventBillingConfigAdmin,
} from "./service";
import { isValidSelectionPricesJson } from "./validation";

const BillingConfigAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  integration: z.enum(["all", "invoice", "stripe"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listBillingConfigsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => BillingConfigAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "billing.config.view");
    return listBillingConfigsAdminPage(env, data);
  });

export const getBillingConfigAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "billing.config.view");
    return getBillingConfigAdmin(env, data.eventId);
  });

export const listBillingEventOptionsAdminFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) =>
    z.object({ unconfiguredOnly: z.boolean().optional() }).parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "billing.config.view",
      "billing.config.add",
    ]);
    return listBillingEventOptionsAdmin(env, data);
  });

const BillingInvoiceAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  eventId: z.string().min(1).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listBillingInvoicesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => BillingInvoiceAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "billing.invoice.view");
    return listBillingInvoicesAdminPage(env, data);
  });

export const listBillingInvoiceEventOptionsAdminFn = createServerFn({
  method: "GET",
}).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "billing.invoice.view");
  return listBillingInvoiceEventOptionsAdmin(env);
});

const SelectionPricesJsonSchema = z
  .string()
  .max(10_000)
  .refine((raw) => isValidSelectionPricesJson(raw), {
    message:
      "Selection prices must be a JSON object mapping options to non-negative integer cent amounts.",
  });

export const upsertEventBillingConfigAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        integrationType: z.enum(["invoice", "stripe"]).default("invoice"),
        dueDate: z
          .string()
          .datetime()
          .refine(
            (value) => !Number.isNaN(new Date(value).getTime()),
            "Due date must be a valid ISO date.",
          ),
        basePriceCents: z.number().int().min(0).max(10_000_000),
        priceSelector: z.string().trim().max(120).nullable().optional(),
        selectionPricesJson: SelectionPricesJsonSchema.optional(),
        currency: z.string().trim().min(3).max(3).default("EUR"),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "billing.config.add",
      "billing.config.change",
    ]);
    const canAdd = hasPermission(actor, "billing.config.add");
    const canChange = hasPermission(actor, "billing.config.change");
    const exists = await hasEventBillingConfig(env, data.eventId);
    if (exists && !canChange) {
      throw new ForbiddenError('Missing permission "billing.config.change".');
    }
    if (!exists && !canAdd) {
      throw new ForbiddenError('Missing permission "billing.config.add".');
    }
    const mode = canAdd && canChange ? "upsert" : canAdd ? "create" : "update";
    const result = await upsertEventBillingConfigAdmin(
      env,
      {
        ...data,
        dueDate: new Date(data.dueDate),
      },
      { mode },
    );
    if (!result.ok && result.code === "already_exists" && !canChange) {
      throw new ForbiddenError('Missing permission "billing.config.change".');
    }
    return result;
  });

export const deleteEventBillingConfigAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "billing.config.delete");
    return deleteEventBillingConfigAdmin(env, data.eventId);
  });

export const deleteBillingInvoiceAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ invoiceId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "billing.config.delete");
    return deleteBillingInvoiceAdmin(env, data.invoiceId);
  });

export const exportBillingInvoicesCsvAdminFn = createServerFn({ method: "GET" })
  .validator((eventId: string) => z.string().min(1).parse(eventId))
  .handler(async ({ data: eventId }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "billing.invoice.view");
    if (!hasPermission(actor, "billing.config.view")) {
      throw new ForbiddenError('Missing permission "billing.config.view".');
    }
    return exportEventInvoicesCsv(env, eventId);
  });
