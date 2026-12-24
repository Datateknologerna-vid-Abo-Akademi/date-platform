import { and, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { events } from "@/features/events/schema";
import { createDb } from "@/platform/database";
import { isForeignKeyConstraintError, isUniqueConstraintError } from "@/platform/database/errors";
import { runPaginatedQuery } from "@/platform/database/pagination";
import type { PlatformEnv } from "@/platform/env";
import { eventBillingConfigurations, eventInvoices } from "../schema";

export async function hasEventBillingConfig(env: PlatformEnv, eventId: string): Promise<boolean> {
  const db = createDb(env.DB);
  const existing = await db
    .select({ id: eventBillingConfigurations.id })
    .from(eventBillingConfigurations)
    .where(eq(eventBillingConfigurations.eventId, eventId))
    .limit(1);
  return existing.length > 0;
}

export type BillingConfigAdminListParams = {
  query?: string;
  integration?: "all" | "invoice" | "stripe";
  page?: number;
  pageSize?: number;
};

export async function listBillingConfigsAdminPage(
  env: PlatformEnv,
  params: BillingConfigAdminListParams = {},
) {
  const db = createDb(env.DB);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    conditions.push(sql`LOWER(${events.titleSv}) LIKE ${`%${needle}%`}`);
  }
  if (params.integration && params.integration !== "all") {
    conditions.push(eq(eventBillingConfigurations.integrationType, params.integration));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(eventBillingConfigurations.eventId, events.id);
  return runPaginatedQuery({
    ...params,
    count: async () => {
      const [row] = await db
        .select({ total: count() })
        .from(eventBillingConfigurations)
        .innerJoin(events, join)
        .where(whereClause);
      return Number(row?.total ?? 0);
    },
    fetchItems: async ({ limit, offset }) => {
      const rows = await db
        .select({
          id: eventBillingConfigurations.id,
          eventId: eventBillingConfigurations.eventId,
          integrationType: eventBillingConfigurations.integrationType,
          dueDate: eventBillingConfigurations.dueDate,
          basePriceCents: eventBillingConfigurations.basePriceCents,
          priceSelector: eventBillingConfigurations.priceSelector,
          selectionPricesJson: eventBillingConfigurations.selectionPricesJson,
          currency: eventBillingConfigurations.currency,
          createdAt: eventBillingConfigurations.createdAt,
          eventTitleSv: events.titleSv,
          eventSlug: events.slug,
          eventDateStart: events.eventDateStart,
        })
        .from(eventBillingConfigurations)
        .innerJoin(events, join)
        .where(whereClause)
        .orderBy(desc(eventBillingConfigurations.createdAt))
        .limit(limit)
        .offset(offset);

      const pageEventIds = rows.map((row) => row.eventId);
      const invoiceCountByEvent = new Map<string, number>();
      for (let i = 0; i < pageEventIds.length; i += 40) {
        const chunk = pageEventIds.slice(i, i + 40);
        const chunkSet = new Set(chunk);
        const invoiceCounts = await db
          .select({
            eventId: events.id,
            parentEventId: events.parentEventId,
            total: count(),
          })
          .from(eventInvoices)
          .innerJoin(events, eq(events.id, eventInvoices.eventId))
          .where(or(inArray(events.id, chunk), inArray(events.parentEventId, chunk)))
          .groupBy(events.id, events.parentEventId);
        for (const row of invoiceCounts) {
          const total = Number(row.total);
          if (chunkSet.has(row.eventId)) {
            invoiceCountByEvent.set(
              row.eventId,
              (invoiceCountByEvent.get(row.eventId) ?? 0) + total,
            );
          }
          if (row.parentEventId && chunkSet.has(row.parentEventId)) {
            invoiceCountByEvent.set(
              row.parentEventId,
              (invoiceCountByEvent.get(row.parentEventId) ?? 0) + total,
            );
          }
        }
      }
      return rows.map((row) => ({
        ...row,
        invoiceCount: invoiceCountByEvent.get(row.eventId) ?? 0,
      }));
    },
  });
}

export async function getBillingConfigAdmin(env: PlatformEnv, eventId: string) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: eventBillingConfigurations.id,
      eventId: eventBillingConfigurations.eventId,
      integrationType: eventBillingConfigurations.integrationType,
      dueDate: eventBillingConfigurations.dueDate,
      basePriceCents: eventBillingConfigurations.basePriceCents,
      priceSelector: eventBillingConfigurations.priceSelector,
      selectionPricesJson: eventBillingConfigurations.selectionPricesJson,
      currency: eventBillingConfigurations.currency,
      createdAt: eventBillingConfigurations.createdAt,
      eventTitleSv: events.titleSv,
      eventSlug: events.slug,
      eventDateStart: events.eventDateStart,
    })
    .from(eventBillingConfigurations)
    .innerJoin(events, eq(eventBillingConfigurations.eventId, events.id))
    .where(eq(eventBillingConfigurations.eventId, eventId))
    .limit(1);
  const config = rows[0];
  if (!config) return null;
  const [countRow] = await db
    .select({ total: count() })
    .from(eventInvoices)
    .innerJoin(events, eq(events.id, eventInvoices.eventId))
    .where(or(eq(events.id, eventId), eq(events.parentEventId, eventId)));
  return { ...config, invoiceCount: Number(countRow?.total ?? 0) };
}

export async function listBillingEventOptionsAdmin(
  env: PlatformEnv,
  options: { unconfiguredOnly?: boolean } = {},
) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: events.id,
      titleSv: events.titleSv,
      eventDateStart: events.eventDateStart,
      configId: eventBillingConfigurations.id,
    })
    .from(events)
    .leftJoin(eventBillingConfigurations, eq(eventBillingConfigurations.eventId, events.id))
    .where(options.unconfiguredOnly ? isNull(eventBillingConfigurations.id) : undefined)
    .orderBy(desc(events.eventDateStart))
    .limit(500);
  return rows.map((row) => ({
    id: row.id,
    titleSv: row.titleSv,
    eventDateStart: row.eventDateStart,
    hasConfig: Boolean(row.configId),
  }));
}

export async function upsertEventBillingConfigAdmin(
  env: PlatformEnv,
  input: {
    eventId: string;
    integrationType: "invoice" | "stripe";
    dueDate: Date;
    basePriceCents: number;
    priceSelector?: string | null;
    selectionPricesJson?: string;
    currency?: string;
  },
  options?: { mode?: "create" | "update" | "upsert" },
): Promise<{ ok: true } | { ok: false; code: "already_exists" | "not_found" | "event_not_found" }> {
  const db = createDb(env.DB);
  const mode = options?.mode ?? "upsert";
  const now = new Date();
  const id = crypto.randomUUID();
  const editableFields = {
    integrationType: input.integrationType,
    dueDate: input.dueDate,
    basePriceCents: input.basePriceCents,
    priceSelector: input.priceSelector?.trim() || null,
    selectionPricesJson: input.selectionPricesJson?.trim() || "{}",
    currency: (input.currency ?? "EUR").trim().toUpperCase(),
  };

  if (mode === "update") {
    const updated = await db
      .update(eventBillingConfigurations)
      .set(editableFields)
      .where(eq(eventBillingConfigurations.eventId, input.eventId))
      .returning({ id: eventBillingConfigurations.id });
    return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  }

  if (mode === "create") {
    try {
      await db.insert(eventBillingConfigurations).values({
        id,
        eventId: input.eventId,
        ...editableFields,
        createdAt: now,
      });
      return { ok: true };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false, code: "already_exists" };
      }
      if (isForeignKeyConstraintError(error)) {
        return { ok: false, code: "event_not_found" };
      }
      throw error;
    }
  }

  try {
    await db
      .insert(eventBillingConfigurations)
      .values({
        id,
        eventId: input.eventId,
        ...editableFields,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: eventBillingConfigurations.eventId,
        set: editableFields,
      });
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "event_not_found" };
    }
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
    const updated = await db
      .update(eventBillingConfigurations)
      .set(editableFields)
      .where(eq(eventBillingConfigurations.eventId, input.eventId))
      .returning({ id: eventBillingConfigurations.id });
    if (updated.length === 0) {
      throw error;
    }
  }
  return { ok: true };
}

export async function deleteEventBillingConfigAdmin(env: PlatformEnv, eventId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(eventBillingConfigurations)
    .where(eq(eventBillingConfigurations.eventId, eventId))
    .returning({ id: eventBillingConfigurations.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}
