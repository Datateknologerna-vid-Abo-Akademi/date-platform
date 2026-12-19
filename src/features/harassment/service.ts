import { and, asc, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { buildHarassmentAdminNotificationEmail } from "@/platform/email/templates";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import {
  buildOutboxInsertStmt,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { harassmentRecipients, harassmentReports } from "./schema";
import {
  buildHarassmentRedactedLabel,
  type HarassmentReportInput,
  HarassmentReportInputSchema,
} from "./validation";

/**
 * Persists a harassment report and notifies configured harassment contact recipients
 * with ONLY the redacted label and admin URL (never placing report content in email).
 */
export async function submitHarassmentReport(env: PlatformEnv, rawInput: HarassmentReportInput) {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const input = HarassmentReportInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const association = getAssociationConfig(env);
  const now = new Date();
  const id = crypto.randomUUID();
  const normalizedEmail = input.email && input.email.length > 0 ? input.email.toLowerCase() : null;

  const recipients = await db
    .select({ email: harassmentRecipients.email })
    .from(harassmentRecipients)
    .where(eq(harassmentRecipients.isActive, true));

  const reportUrl = `${association.siteUrl.replace(/\/+$/, "")}/admin/harassment/${encodeURIComponent(id)}`;
  const redactedLabel = buildHarassmentRedactedLabel(id);

  const outboxEntries =
    recipients.length > 0
      ? (() => {
          const email = buildHarassmentAdminNotificationEmail({
            association,
            redactedLabel,
            reportUrl,
          });
          return recipients.map((recipient) =>
            prepareOutboxEntry(
              {
                type: "email.send",
                to: recipient.email,
                subject: email.subject,
                textBody: email.textBody,
                htmlBody: email.htmlBody,
                locale: email.locale,
              },
              { now },
            ),
          );
        })()
      : [];

  const reportInsert = db.insert(harassmentReports).values({
    id,
    email: normalizedEmail,
    message: input.message,
    isReviewed: false,
    createdAt: now,
  });

  if (outboxEntries.length > 0) {
    const firstChunk = outboxEntries.slice(0, 40);
    await db.batch([reportInsert, ...firstChunk.map((entry) => buildOutboxInsertStmt(db, entry))]);
    for (let i = 40; i < outboxEntries.length; i += 40) {
      const chunk = outboxEntries.slice(i, i + 40);
      const stmts = chunk.map((entry) => buildOutboxInsertStmt(db, entry));
      if (stmts[0]) {
        await db.batch([stmts[0], ...stmts.slice(1)]);
      }
    }
  } else {
    await reportInsert;
  }

  const dispatch = await dispatchOutboxEntriesFastPath(env, outboxEntries, { now });

  return { id, redactedLabel, notifiedCount: dispatch.dispatched };
}

export type HarassmentReportAdminListParams = {
  query?: string;
  status?: "all" | "new" | "reviewed";
  contact?: "all" | "identified" | "anonymous";
  page?: number;
  pageSize?: number;
};

export async function listHarassmentReportsAdminPage(
  env: PlatformEnv,
  params: HarassmentReportAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${harassmentReports.message}) LIKE ${pattern} OR LOWER(COALESCE(${harassmentReports.email}, '')) LIKE ${pattern})`,
    );
  }
  if (params.status === "new") {
    conditions.push(eq(harassmentReports.isReviewed, false));
  } else if (params.status === "reviewed") {
    conditions.push(eq(harassmentReports.isReviewed, true));
  }
  if (params.contact === "identified") {
    conditions.push(isNotNull(harassmentReports.email));
  } else if (params.contact === "anonymous") {
    conditions.push(isNull(harassmentReports.email));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildItemsQuery = (offset: number) =>
    db
      .select()
      .from(harassmentReports)
      .where(whereClause)
      .orderBy(desc(harassmentReports.createdAt), asc(harassmentReports.id))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialItems] = await db.batch([
    db.select({ total: count() }).from(harassmentReports).where(whereClause),
    buildItemsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items =
    page === requestedPage || totalCount === 0
      ? initialItems
      : await buildItemsQuery((page - 1) * pageSize);
  return { items, totalCount, page, pageSize, totalPages };
}

export type HarassmentRecipientAdminListParams = {
  query?: string;
  active?: "all" | "active" | "paused";
  page?: number;
  pageSize?: number;
};

export async function listHarassmentRecipientsAdminPage(
  env: PlatformEnv,
  params: HarassmentRecipientAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    conditions.push(sql`LOWER(${harassmentRecipients.email}) LIKE ${`%${needle}%`}`);
  }
  if (params.active === "active") {
    conditions.push(eq(harassmentRecipients.isActive, true));
  } else if (params.active === "paused") {
    conditions.push(eq(harassmentRecipients.isActive, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildItemsQuery = (offset: number) =>
    db
      .select()
      .from(harassmentRecipients)
      .where(whereClause)
      .orderBy(asc(harassmentRecipients.email))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialItems] = await db.batch([
    db.select({ total: count() }).from(harassmentRecipients).where(whereClause),
    buildItemsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items =
    page === requestedPage || totalCount === 0
      ? initialItems
      : await buildItemsQuery((page - 1) * pageSize);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function listHarassmentReportsAdmin(env: PlatformEnv, limit = 100) {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  return db
    .select()
    .from(harassmentReports)
    .orderBy(desc(harassmentReports.createdAt))
    .limit(limit);
}

export async function setHarassmentReviewed(
  env: PlatformEnv,
  reportId: string,
  isReviewed: boolean,
) {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const updated = await db
    .update(harassmentReports)
    .set({ isReviewed })
    .where(eq(harassmentReports.id, reportId))
    .returning({ id: harassmentReports.id });
  return updated.length > 0;
}

export async function getHarassmentReportByIdAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(harassmentReports)
    .where(eq(harassmentReports.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteHarassmentReportAdmin(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(harassmentReports)
    .where(eq(harassmentReports.id, id))
    .returning({ id: harassmentReports.id });
  return deleted.length > 0;
}

export async function listHarassmentRecipientsAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  return db.select().from(harassmentRecipients).orderBy(harassmentRecipients.email);
}

export async function addHarassmentRecipient(
  env: PlatformEnv,
  email: string,
): Promise<{ ok: true; id: string } | { ok: false; code: "duplicate_email" }> {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const normalized = email.trim().toLowerCase();
  const existing = await db
    .select({ id: harassmentRecipients.id })
    .from(harassmentRecipients)
    .where(eq(harassmentRecipients.email, normalized))
    .limit(1);
  if (existing.length > 0) return { ok: false, code: "duplicate_email" };
  const id = crypto.randomUUID();
  try {
    await db.insert(harassmentRecipients).values({ id, email: normalized, isActive: true });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_email" };
    }
    throw error;
  }
  return { ok: true, id };
}

export async function setHarassmentRecipientActive(
  env: PlatformEnv,
  id: string,
  isActive: boolean,
): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const updated = await db
    .update(harassmentRecipients)
    .set({ isActive })
    .where(eq(harassmentRecipients.id, id))
    .returning({ id: harassmentRecipients.id });
  return updated.length > 0;
}

export async function deleteHarassmentRecipient(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "harassment");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(harassmentRecipients)
    .where(eq(harassmentRecipients.id, id))
    .returning({ id: harassmentRecipients.id });
  return deleted.length > 0;
}
