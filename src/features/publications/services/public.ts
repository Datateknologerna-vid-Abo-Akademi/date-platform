import { and, asc, desc, eq, exists, lte, ne, sql } from "drizzle-orm";
import { verifyExamBankPassword } from "@/features/exambank/password";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { clearD1RateLimit, consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";
import { buildPublicMediaUrl } from "@/platform/storage";
import { publicationCollectionAllowedTypes, publicationCollections, publications } from "../schema";
import {
  evaluatePublicationCollectionAccess,
  isPublicationCollectionVisibleOnIndex,
  isSafePublicationCoverKey,
  isSafePublicationFileKey,
} from "../validation";
import { resolvePublicationIssueFileAccessForRequest } from "./file-access";

export { resolvePublicationIssueFileAccessForRequest };

const PUBLICATION_PASSWORD_ATTEMPT_LIMIT = 5;
const PUBLICATION_PASSWORD_ATTEMPT_WINDOW_SECONDS = 15 * 60;

export function publicationCookieNameForSlug(slug: string): string {
  return `pub_unlock_${slug.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

export interface PublicPublicationCollection {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  description: string;
  accessMode: string;
  sortOrder: number;
  coverUrl: string | null;
}

export interface PublicPublicationItem {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  description: string;
  publishedAt: Date;
  redirectUrl: string | null;
  pdfUrl: string | null;
  coverUrl: string | null;
}

function resolveRenderableCoverUrl(
  env: PlatformEnv,
  coverImageKey: string | null | undefined,
): string | null {
  // Legacy Django rows sometimes store a PDF in cover_image; browsers cannot render PDFs in <img>.
  if (
    !coverImageKey ||
    !isSafePublicationCoverKey(coverImageKey) ||
    coverImageKey.trim().toLowerCase().endsWith(".pdf")
  ) {
    return null;
  }
  return buildPublicMediaUrl(env, coverImageKey);
}

function projectPublicCollection(
  env: PlatformEnv,
  col: typeof publicationCollections.$inferSelect,
): PublicPublicationCollection {
  return {
    id: col.id,
    slug: col.slug,
    titleSv: col.titleSv,
    titleEn: col.titleEn,
    titleFi: col.titleFi,
    description: col.description,
    accessMode: col.accessMode,
    sortOrder: col.sortOrder,
    coverUrl: resolveRenderableCoverUrl(env, col.coverImageKey),
  };
}

function projectPublicPublicationItem(
  env: PlatformEnv,
  collectionSlug: string,
  item: typeof publications.$inferSelect,
): PublicPublicationItem {
  // Match Django redirect priority: external redirect_url takes precedence over internal PDF file.
  const pdfUrl = item.redirectUrl
    ? item.redirectUrl
    : item.storageKey && isSafePublicationFileKey(item.storageKey)
      ? `/api/v1/publications/${encodeURIComponent(collectionSlug)}/${encodeURIComponent(item.slug)}/file`
      : null;

  return {
    id: item.id,
    slug: item.slug,
    titleSv: item.titleSv,
    titleEn: item.titleEn,
    titleFi: item.titleFi,
    description: item.description,
    publishedAt: item.publishedAt,
    redirectUrl: item.redirectUrl,
    pdfUrl,
    coverUrl: resolveRenderableCoverUrl(env, item.coverImageKey),
  };
}

function buildCollectionIdSubquery(collectionSlug: string) {
  return sql`(SELECT ${publicationCollections.id} FROM ${publicationCollections} WHERE ${publicationCollections.slug} = ${collectionSlug} LIMIT 1)`;
}

function buildCollectionBySlugQuery(db: ReturnType<typeof createDb>, collectionSlug: string) {
  return db
    .select()
    .from(publicationCollections)
    .where(eq(publicationCollections.slug, collectionSlug))
    .limit(1);
}

function buildCollectionAllowedTypesQuery(
  db: ReturnType<typeof createDb>,
  collectionIdSubquery: ReturnType<typeof buildCollectionIdSubquery>,
) {
  return db
    .select({
      id: sql<string>`${membershipTypes.id}`.as("allowed_mt_id"),
      permissionProfile: sql<string>`${membershipTypes.permissionProfile}`.as(
        "allowed_mt_permission_profile",
      ),
    })
    .from(publicationCollectionAllowedTypes)
    .innerJoin(
      membershipTypes,
      eq(membershipTypes.id, publicationCollectionAllowedTypes.membershipTypeId),
    )
    .where(eq(publicationCollectionAllowedTypes.collectionId, collectionIdSubquery));
}

function buildMemberProfileTypeQuery(db: ReturnType<typeof createDb>, userId: string) {
  return db
    .select({ membershipTypeId: memberProfiles.membershipTypeId })
    .from(memberProfiles)
    .where(eq(memberProfiles.userId, userId))
    .limit(1);
}

export async function listVisiblePublicationCollections(
  env: PlatformEnv,
  actor: AuthActor | null,
): Promise<PublicPublicationCollection[]> {
  const association = getAssociationConfig(env);
  if (!association.features.publications) {
    return [];
  }

  const db = createDb(env.DB);
  const isPublicationsAdmin =
    canAccessAdmin(actor) && hasPermission(actor, "publications.collection.view");
  const isAuthenticated = Boolean(actor?.isActive);
  const now = new Date();
  const visibleIssueExists = exists(
    db
      .select({ id: publications.id })
      .from(publications)
      .where(
        and(
          eq(publications.collectionId, publicationCollections.id),
          eq(publications.isPublic, true),
          lte(publications.publishedAt, now),
          isAuthenticated ? undefined : eq(publications.requiresLogin, false),
        ),
      ),
  );

  const collections = await db
    .select()
    .from(publicationCollections)
    .where(
      and(
        eq(publicationCollections.isActive, true),
        ne(publicationCollections.accessMode, "hidden"),
        isPublicationsAdmin ? undefined : visibleIssueExists,
      ),
    )
    .orderBy(asc(publicationCollections.sortOrder))
    .limit(500);

  const needsMembershipLookup =
    Boolean(actor?.isActive) && collections.some((col) => col.accessMode === "membership_types");

  const allowMap = new Map<string, Array<{ id: string; permissionProfile: string }>>();
  let actorMembershipTypeId: string | null = null;
  if (needsMembershipLookup && actor) {
    const [allowRows, memberRows] = await db.batch([
      db
        .select({
          collectionId: sql<string>`${publicationCollectionAllowedTypes.collectionId}`.as(
            "allowed_col_id",
          ),
          membershipTypeId: sql<string>`${membershipTypes.id}`.as("allowed_mt_id"),
          permissionProfile: sql<string>`${membershipTypes.permissionProfile}`.as(
            "allowed_mt_permission_profile",
          ),
        })
        .from(publicationCollectionAllowedTypes)
        .innerJoin(
          membershipTypes,
          eq(membershipTypes.id, publicationCollectionAllowedTypes.membershipTypeId),
        ),
      buildMemberProfileTypeQuery(db, actor.id),
    ]);
    actorMembershipTypeId = memberRows[0]?.membershipTypeId ?? null;
    for (const row of allowRows) {
      const list = allowMap.get(row.collectionId) ?? [];
      list.push({ id: row.membershipTypeId, permissionProfile: row.permissionProfile });
      allowMap.set(row.collectionId, list);
    }
  }

  return collections
    .filter((col) =>
      isPublicationCollectionVisibleOnIndex({
        actor,
        actorMembershipTypeId,
        accessMode: col.accessMode,
        isActive: col.isActive,
        allowedMembershipTypes: allowMap.get(col.id) ?? [],
      }),
    )
    .map((col) => projectPublicCollection(env, col));
}

function emptyCollectionDetail() {
  return {
    status: "not_found" as const,
    collectionExists: false,
    collection: null,
    items: [] as PublicPublicationItem[],
    passwordTitle: null,
  };
}

export async function getPublicationCollectionDetail(
  env: PlatformEnv,
  collectionSlug: string,
  actor: AuthActor | null,
  sessionPasswordHash?: string | null,
) {
  if (!getAssociationConfig(env).features.publications) {
    return emptyCollectionDetail();
  }

  const db = createDb(env.DB);
  const isAuthenticated = Boolean(actor?.isActive);
  const now = new Date();
  const collectionIdSubquery = buildCollectionIdSubquery(collectionSlug);
  const collectionQuery = buildCollectionBySlugQuery(db, collectionSlug);
  const itemsQuery = db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.collectionId, collectionIdSubquery),
        eq(publications.isPublic, true),
        lte(publications.publishedAt, now),
        isAuthenticated ? undefined : eq(publications.requiresLogin, false),
      ),
    )
    .orderBy(desc(publications.publishedAt))
    .limit(500);
  const allowRowsQuery = buildCollectionAllowedTypesQuery(db, collectionIdSubquery);
  const memberQuery = isAuthenticated && actor ? buildMemberProfileTypeQuery(db, actor.id) : null;

  const batchResults = await db.batch([
    collectionQuery,
    itemsQuery,
    allowRowsQuery,
    ...(memberQuery ? [memberQuery] : []),
  ]);
  const collection = (batchResults[0] as Awaited<typeof collectionQuery>)[0];
  if (!collection) return emptyCollectionDetail();
  const rows = batchResults[1] as Awaited<typeof itemsQuery>;
  const allowRows = batchResults[2] as Awaited<typeof allowRowsQuery>;
  const actorMembershipTypeId = memberQuery
    ? ((batchResults[3] as Array<{ membershipTypeId: string | null }>)[0]?.membershipTypeId ?? null)
    : null;

  const decision = evaluatePublicationCollectionAccess({
    actor,
    actorMembershipTypeId,
    accessMode: collection.accessMode,
    isActive: collection.isActive,
    passwordHash: collection.passwordHash,
    sessionPasswordHash,
    allowedMembershipTypes: allowRows,
  });

  if (!decision.allowed) {
    return {
      status: decision.reason,
      collectionExists: true,
      collection: null,
      items: [] as PublicPublicationItem[],
      passwordTitle:
        decision.reason === "password_required"
          ? {
              sv: collection.titleSv,
              en: collection.titleEn,
              fi: collection.titleFi,
              description: collection.description,
            }
          : null,
    };
  }

  return {
    status: "ok" as const,
    collectionExists: true,
    collection: projectPublicCollection(env, collection),
    items: rows.map((item) => projectPublicPublicationItem(env, collection.slug, item)),
    passwordTitle: null,
  };
}

export async function isPublicationIssueLoginRequired(
  env: PlatformEnv,
  collectionId: string,
  issueSlug: string,
): Promise<boolean> {
  const db = createDb(env.DB);
  const now = new Date();
  const rows = await db
    .select({ id: publications.id })
    .from(publications)
    .where(
      and(
        eq(publications.collectionId, collectionId),
        eq(publications.slug, issueSlug),
        eq(publications.isPublic, true),
        eq(publications.requiresLogin, true),
        lte(publications.publishedAt, now),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function findLegacyIssueCollection(
  env: PlatformEnv,
  slug: string,
  options?: { skipCollectionCheck?: boolean },
) {
  if (!getAssociationConfig(env).features.publications) {
    return null;
  }
  const db = createDb(env.DB);
  if (!options?.skipCollectionCheck) {
    const existing = await db.query.publicationCollections.findFirst({
      where: eq(publicationCollections.slug, slug),
      columns: { id: true },
    });
    if (existing) return null;
  }
  const now = new Date();
  const [row] = await db
    .select({ slug: publicationCollections.slug })
    .from(publications)
    .innerJoin(publicationCollections, eq(publications.collectionId, publicationCollections.id))
    .where(
      and(
        eq(publications.slug, slug),
        eq(publications.isPublic, true),
        eq(publications.requiresLogin, false),
        lte(publications.publishedAt, now),
        eq(publicationCollections.isActive, true),
        eq(publicationCollections.accessMode, "public"),
      ),
    )
    .limit(1);
  return row?.slug ?? null;
}

export type PublicationIssueFileAccessResult =
  | { status: "not_found" | "login_required" | "password_required" | "forbidden" }
  | {
      status: "ok";
      storageKey: string | null;
      redirectUrl: string | null;
      issueSlug: string;
      isRestricted: boolean;
    };

function finalizePublicationIssueFileAccess(params: {
  collection: typeof publicationCollections.$inferSelect | undefined;
  item: typeof publications.$inferSelect | undefined;
  allowRows: Array<{ id: string; permissionProfile: string }>;
  actor: AuthActor | null;
  actorMembershipTypeId: string | null;
  sessionPasswordHash?: string | null;
}): PublicationIssueFileAccessResult {
  const { collection, item, allowRows, actor, actorMembershipTypeId, sessionPasswordHash } = params;
  if (!collection) return { status: "not_found" };
  const decision = evaluatePublicationCollectionAccess({
    actor,
    actorMembershipTypeId,
    accessMode: collection.accessMode,
    isActive: collection.isActive,
    passwordHash: collection.passwordHash,
    sessionPasswordHash,
    allowedMembershipTypes: allowRows,
  });
  if (!decision.allowed) return { status: decision.reason };
  if (!item?.isPublic) return { status: "not_found" };
  if (item.requiresLogin && !actor?.isActive) return { status: "login_required" };
  const safeStorageKey =
    item.storageKey && isSafePublicationFileKey(item.storageKey) ? item.storageKey : null;
  return {
    status: "ok",
    storageKey: safeStorageKey,
    redirectUrl: item.redirectUrl,
    issueSlug: item.slug,
    isRestricted: collection.accessMode !== "public" || item.requiresLogin,
  };
}

export async function resolvePublicationIssueFileAccess(
  env: PlatformEnv,
  collectionSlug: string,
  issueSlug: string,
  actor: AuthActor | null,
  sessionPasswordHash?: string | null,
): Promise<PublicationIssueFileAccessResult> {
  if (!getAssociationConfig(env).features.publications) return { status: "not_found" };
  const db = createDb(env.DB);
  const collectionIdSubquery = buildCollectionIdSubquery(collectionSlug);
  const collectionQuery = buildCollectionBySlugQuery(db, collectionSlug);
  const issueQuery = db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.collectionId, collectionIdSubquery),
        eq(publications.slug, issueSlug),
        lte(publications.publishedAt, new Date()),
      ),
    )
    .limit(1);
  const allowRowsQuery = buildCollectionAllowedTypesQuery(db, collectionIdSubquery);
  const memberQuery = actor?.isActive ? buildMemberProfileTypeQuery(db, actor.id) : null;
  const batchResults = await db.batch([
    collectionQuery,
    issueQuery,
    allowRowsQuery,
    ...(memberQuery ? [memberQuery] : []),
  ]);
  return finalizePublicationIssueFileAccess({
    collection: (batchResults[0] as Awaited<typeof collectionQuery>)[0],
    item: (batchResults[1] as Awaited<typeof issueQuery>)[0],
    allowRows: batchResults[2] as Awaited<typeof allowRowsQuery>,
    actor,
    actorMembershipTypeId: memberQuery
      ? ((batchResults[3] as Array<{ membershipTypeId: string | null }>)[0]?.membershipTypeId ??
        null)
      : null,
    sessionPasswordHash,
  });
}

export async function verifyPublicationCollectionPassword(
  env: PlatformEnv,
  slug: string,
  candidatePassword: string,
  clientKey: string,
): Promise<
  | { ok: true; passwordHash: string }
  | { ok: false; code: "not_found" | "password_not_required" | "invalid_password" | "rate_limited" }
> {
  if (!getAssociationConfig(env).features.publications) {
    return { ok: false, code: "not_found" };
  }
  const db = createDb(env.DB);
  const collection = await db.query.publicationCollections.findFirst({
    where: eq(publicationCollections.slug, slug),
  });
  if (
    !collection?.isActive ||
    collection.accessMode === "hidden" ||
    collection.accessMode === "membership_types"
  ) {
    return { ok: false, code: "not_found" };
  }
  if (collection.accessMode !== "password" || !collection.passwordHash) {
    return { ok: false, code: "password_not_required" };
  }

  const attemptKey = `pub:pw:attempts:${slug}:${clientKey}`;
  const attempt = await consumeD1RateLimit(env, {
    key: attemptKey,
    limit: PUBLICATION_PASSWORD_ATTEMPT_LIMIT,
    windowSeconds: PUBLICATION_PASSWORD_ATTEMPT_WINDOW_SECONDS,
  });
  if (!attempt.allowed) {
    return { ok: false, code: "rate_limited" };
  }

  const valid = await verifyExamBankPassword(collection.passwordHash, candidatePassword);
  if (!valid) {
    return {
      ok: false,
      code:
        attempt.count >= PUBLICATION_PASSWORD_ATTEMPT_LIMIT ? "rate_limited" : "invalid_password",
    };
  }

  await clearD1RateLimit(env, attemptKey);
  return { ok: true, passwordHash: collection.passwordHash };
}
