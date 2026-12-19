import { and, asc, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { buildFeedbackAdminNotificationEmail } from "@/platform/email/templates";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import {
  buildOutboxInsertStmt,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { feedbackRecipients, feedbackSettings, feedbackSubmissions } from "./schema";
import {
  buildFeedbackAuditLabel,
  type FeedbackSubmissionInput,
  FeedbackSubmissionInputSchema,
} from "./validation";

const DEFAULT_INTRO_TEXT_SV =
  "Här kan du skicka in feedback till föreningen. Du kan lämna fältet för e-post tomt om du vill vara anonym.";

export const FEEDBACK_SUBMIT_RATE_LIMIT = 10;
export const FEEDBACK_SUBMIT_RATE_WINDOW_SECONDS = 600;

/**
 * Per-client-IP submission limit shared across Workers isolates via D1.
 */
export async function consumeFeedbackSubmitRateLimit(
  env: PlatformEnv,
  clientIp: string | null | undefined,
  now = Date.now(),
): Promise<boolean> {
  const normalizedIp = clientIp?.trim().toLowerCase() || "unknown";
  const result = await consumeD1RateLimit(env, {
    key: `feedback:submit:${normalizedIp}`,
    limit: FEEDBACK_SUBMIT_RATE_LIMIT,
    windowSeconds: FEEDBACK_SUBMIT_RATE_WINDOW_SECONDS,
    now,
  });
  return result.allowed;
}

export async function getFeedbackIntroSettings(env: PlatformEnv) {
  if (!getAssociationConfig(env).features.feedback) {
    return {
      id: "default",
      introTextSv: DEFAULT_INTRO_TEXT_SV,
      introTextEn: "",
      introTextFi: "",
      updatedAt: new Date(0),
    };
  }
  const db = createDb(env.DB);
  const rows = await db.select().from(feedbackSettings).limit(1);
  if (rows[0]) {
    return rows[0];
  }
  return {
    id: "default",
    introTextSv: DEFAULT_INTRO_TEXT_SV,
    introTextEn: "",
    introTextFi: "",
    updatedAt: new Date(0),
  };
}

/**
 * Saves a feedback submission and notifies configured recipients with ONLY the admin URL
 * (never copying the feedback message into email bodies or audit logs).
 */
export async function submitFeedback(env: PlatformEnv, rawInput: FeedbackSubmissionInput) {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const input = FeedbackSubmissionInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const association = getAssociationConfig(env);
  const now = new Date();
  const id = crypto.randomUUID();
  const normalizedEmail = input.email && input.email.length > 0 ? input.email.toLowerCase() : null;

  const recipients = await db
    .select({ email: feedbackRecipients.email })
    .from(feedbackRecipients)
    .where(eq(feedbackRecipients.isActive, true));

  const submissionUrl = `${association.siteUrl.replace(/\/+$/, "")}/admin/feedback/${encodeURIComponent(id)}`;
  const auditLabel = buildFeedbackAuditLabel(id);

  const outboxEntries =
    recipients.length > 0
      ? (() => {
          const email = buildFeedbackAdminNotificationEmail({
            association,
            auditLabel,
            submissionUrl,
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

  const submissionInsert = db.insert(feedbackSubmissions).values({
    id,
    email: normalizedEmail,
    message: input.message,
    createdAt: now,
  });

  if (outboxEntries.length > 0) {
    const firstChunk = outboxEntries.slice(0, 40);
    await db.batch([
      submissionInsert,
      ...firstChunk.map((entry) => buildOutboxInsertStmt(db, entry)),
    ]);
    for (let i = 40; i < outboxEntries.length; i += 40) {
      const chunk = outboxEntries.slice(i, i + 40);
      const stmts = chunk.map((entry) => buildOutboxInsertStmt(db, entry));
      if (stmts[0]) {
        await db.batch([stmts[0], ...stmts.slice(1)]);
      }
    }
  } else {
    await submissionInsert;
  }

  const dispatch = await dispatchOutboxEntriesFastPath(env, outboxEntries, { now });

  return { id, auditLabel, notifiedCount: dispatch.dispatched };
}

export type FeedbackSubmissionAdminListParams = {
  query?: string;
  contact?: "all" | "identified" | "anonymous";
  page?: number;
  pageSize?: number;
};

export async function listFeedbackSubmissionsAdminPage(
  env: PlatformEnv,
  params: FeedbackSubmissionAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${feedbackSubmissions.message}) LIKE ${pattern} OR LOWER(COALESCE(${feedbackSubmissions.email}, '')) LIKE ${pattern})`,
    );
  }
  if (params.contact === "identified") {
    conditions.push(isNotNull(feedbackSubmissions.email));
  } else if (params.contact === "anonymous") {
    conditions.push(isNull(feedbackSubmissions.email));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildItemsQuery = (offset: number) =>
    db
      .select()
      .from(feedbackSubmissions)
      .where(whereClause)
      .orderBy(desc(feedbackSubmissions.createdAt), asc(feedbackSubmissions.id))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialItems] = await db.batch([
    db.select({ total: count() }).from(feedbackSubmissions).where(whereClause),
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

export type FeedbackRecipientAdminListParams = {
  query?: string;
  active?: "all" | "active" | "paused";
  page?: number;
  pageSize?: number;
};

export async function listFeedbackRecipientsAdminPage(
  env: PlatformEnv,
  params: FeedbackRecipientAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    conditions.push(sql`LOWER(${feedbackRecipients.email}) LIKE ${`%${needle}%`}`);
  }
  if (params.active === "active") {
    conditions.push(eq(feedbackRecipients.isActive, true));
  } else if (params.active === "paused") {
    conditions.push(eq(feedbackRecipients.isActive, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildItemsQuery = (offset: number) =>
    db
      .select()
      .from(feedbackRecipients)
      .where(whereClause)
      .orderBy(asc(feedbackRecipients.email))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialItems] = await db.batch([
    db.select({ total: count() }).from(feedbackRecipients).where(whereClause),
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

export async function listFeedbackSubmissionsAdmin(env: PlatformEnv, limit = 100) {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  return db
    .select()
    .from(feedbackSubmissions)
    .orderBy(desc(feedbackSubmissions.createdAt))
    .limit(limit);
}

export async function getFeedbackSubmissionByIdAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(feedbackSubmissions)
    .where(eq(feedbackSubmissions.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteFeedbackSubmissionAdmin(
  env: PlatformEnv,
  id: string,
): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(feedbackSubmissions)
    .where(eq(feedbackSubmissions.id, id))
    .returning({ id: feedbackSubmissions.id });
  return deleted.length > 0;
}

export async function updateFeedbackIntroSettings(
  env: PlatformEnv,
  input: { introTextSv: string; introTextEn: string; introTextFi: string },
) {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const existing = await db.select({ id: feedbackSettings.id }).from(feedbackSettings).limit(1);
  const id = existing[0]?.id ?? "default";
  const now = new Date();
  await db
    .insert(feedbackSettings)
    .values({
      id,
      introTextSv: input.introTextSv.trim(),
      introTextEn: input.introTextEn.trim(),
      introTextFi: input.introTextFi.trim(),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: feedbackSettings.id,
      set: {
        introTextSv: input.introTextSv.trim(),
        introTextEn: input.introTextEn.trim(),
        introTextFi: input.introTextFi.trim(),
        updatedAt: now,
      },
    });
  return { ok: true as const };
}

export async function listFeedbackRecipientsAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  return db.select().from(feedbackRecipients).orderBy(feedbackRecipients.email);
}

export async function addFeedbackRecipient(
  env: PlatformEnv,
  email: string,
): Promise<{ ok: true; id: string } | { ok: false; code: "duplicate_email" }> {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const normalized = email.trim().toLowerCase();
  const existing = await db
    .select({ id: feedbackRecipients.id })
    .from(feedbackRecipients)
    .where(eq(feedbackRecipients.email, normalized))
    .limit(1);
  if (existing.length > 0) return { ok: false, code: "duplicate_email" };
  const id = crypto.randomUUID();
  try {
    await db.insert(feedbackRecipients).values({ id, email: normalized, isActive: true });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_email" };
    }
    throw error;
  }
  return { ok: true, id };
}

export async function setFeedbackRecipientActive(
  env: PlatformEnv,
  id: string,
  isActive: boolean,
): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const updated = await db
    .update(feedbackRecipients)
    .set({ isActive })
    .where(eq(feedbackRecipients.id, id))
    .returning({ id: feedbackRecipients.id });
  return updated.length > 0;
}

export async function deleteFeedbackRecipient(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "feedback");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(feedbackRecipients)
    .where(eq(feedbackRecipients.id, id))
    .returning({ id: feedbackRecipients.id });
  return deleted.length > 0;
}
