import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminAnyHandler, adminHandler } from "@/platform/auth/admin-server-fn";
import { ForbiddenError } from "@/platform/auth/session";
import { AdminListPageSchema } from "@/platform/database/pagination";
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

const BillingConfigAdminListSchema = AdminListPageSchema.extend({
  integration: z.enum(["all", "invoice", "stripe"]).optional(),
});

export const listBillingConfigsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => BillingConfigAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("billing.config.view", ({ env, data }) => listBillingConfigsAdminPage(env, data)),
  );

export const getBillingConfigAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("billing.config.view", ({ env, data }) =>
      getBillingConfigAdmin(env, data.eventId),
    ),
  );

export const listBillingEventOptionsAdminFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) =>
    z.object({ unconfiguredOnly: z.boolean().optional() }).parse(input ?? {}),
  )
  .handler(
    adminAnyHandler(["billing.config.view", "billing.config.add"], ({ env, data }) =>
      listBillingEventOptionsAdmin(env, data),
    ),
  );

const BillingInvoiceAdminListSchema = AdminListPageSchema.extend({
  eventId: z.string().min(1).optional(),
});

export const listBillingInvoicesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => BillingInvoiceAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("billing.invoice.view", ({ env, data }) =>
      listBillingInvoicesAdminPage(env, data),
    ),
  );

export const listBillingInvoiceEventOptionsAdminFn = createServerFn({
  method: "GET",
}).handler(
  adminHandler("billing.invoice.view", ({ env }) => listBillingInvoiceEventOptionsAdmin(env)),
);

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
  .handler(
    adminAnyHandler(
      ["billing.config.add", "billing.config.change"],
      async ({ env, actor, data }) => {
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
      },
    ),
  );

export const deleteEventBillingConfigAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("billing.config.delete", ({ env, data }) =>
      deleteEventBillingConfigAdmin(env, data.eventId),
    ),
  );

export const deleteBillingInvoiceAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ invoiceId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("billing.config.delete", ({ env, data }) =>
      deleteBillingInvoiceAdmin(env, data.invoiceId),
    ),
  );

export const exportBillingInvoicesCsvAdminFn = createServerFn({ method: "GET" })
  .validator((eventId: string) => z.string().min(1).parse(eventId))
  .handler(
    adminHandler("billing.invoice.view", ({ env, actor, data: eventId }) => {
      if (!hasPermission(actor, "billing.config.view")) {
        throw new ForbiddenError('Missing permission "billing.config.view".');
      }
      return exportEventInvoicesCsv(env, eventId);
    }),
  );
