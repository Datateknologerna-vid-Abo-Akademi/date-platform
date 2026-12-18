import { and, asc, count, desc, eq, exists, inArray, lte, ne, sql } from "drizzle-orm";
import { verifyExamBankPassword } from "@/features/exambank/password";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { hashDjangoPbkdf2Sha256 } from "@/platform/auth/django-password";
import { clearD1RateLimit, consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";
import {
  buildPublicMediaUrl,
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
  isSafeStorageKey,
  type StorageVisibility,
} from "@/platform/storage";
import { publicationCollectionAllowedTypes, publicationCollections, publications } from "./schema";
import {
  chunkPublicationMembershipTypeIds,
  evaluatePublicationCollectionAccess,
  isPublicationCollectionVisibleOnIndex,
  isSafePublicationCoverKey,
  isSafePublicationFileKey,
  type PublicationAccessMode,
  publicationAssetVisibility,
} from "./validation";

const PUBLICATION_PASSWORD_ATTEMPT_LIMIT = 5;
const PUBLICATION_PASSWORD_ATTEMPT_WINDOW_SECONDS = 15 * 60;

const PUBLICATION_PUBLIC_COVER_PREFIX = "editor/pub-cover-";

async function deletePublicationObjectsBestEffort(
  env: PlatformEnv,
  objects: Array<{
    key: string | null | undefined;
    kind: "file" | "cover";
    visibility: StorageVisibility;
  }>,
): Promise<void> {
  if (!hasB2Credentials(env) || objects.length === 0) return;

  const fileTargets: Array<{ key: string; visibility: StorageVisibility }> = [];
  const candidateCoverKeys = new Set<string>();
  const coverVisibilityByKey = new Map<string, StorageVisibility>();

  for (const object of objects) {
    if (!object.key) continue;
    const trimmed = object.key.trim();
    if (object.kind === "file") {
      if (isSafePublicationFileKey(trimmed)) {
        fileTargets.push({ key: trimmed, visibility: object.visibility });
      }
      continue;
    }
    if (
      isSafePublicationCoverKey(trimmed) &&
      (object.visibility === "private"
        ? isSafeStorageKey(trimmed, "publications/")
        : isSafeStorageKey(trimmed, PUBLICATION_PUBLIC_COVER_PREFIX))
    ) {
      candidateCoverKeys.add(trimmed);
      coverVisibilityByKey.set(trimmed, object.visibility);
    }
  }

  const coverTargets: Array<{ key: string; visibility: StorageVisibility }> = [];
  if (candidateCoverKeys.size > 0) {
    const db = createDb(env.DB);
    const keys = Array.from(candidateCoverKeys);
    const stillReferenced = new Set<string>();
    for (let i = 0; i < keys.length; i += 50) {
      const chunk = keys.slice(i, i + 50);
      const [colRefs, pubRefs] = await db.batch([
        db
          .select({ key: publicationCollections.coverImageKey })
          .from(publicationCollections)
          .where(inArray(publicationCollections.coverImageKey, chunk)),
        db
          .select({ key: publications.coverImageKey })
          .from(publications)
          .where(inArray(publications.coverImageKey, chunk)),
      ]);
      for (const row of colRefs) {
        if (row.key) stillReferenced.add(row.key);
      }
      for (const row of pubRefs) {
        if (row.key) stillReferenced.add(row.key);
      }
    }
    for (const key of keys) {
      if (!stillReferenced.has(key)) {
        coverTargets.push({ key, visibility: coverVisibilityByKey.get(key) ?? "public" });
      }
    }
  }

  await deleteMediaObjectsBestEffort(env, [...fileTargets, ...coverTargets]);
}

function allowedTypeInsertStatements(
  db: ReturnType<typeof createDb>,
  collectionId: string,
  membershipTypeIds: readonly string[],
) {
  return chunkPublicationMembershipTypeIds(membershipTypeIds).map((chunk) =>
    db.insert(publicationCollectionAllowedTypes).values(
      chunk.map((membershipTypeId) => ({
        id: crypto.randomUUID(),
        collectionId,
        membershipTypeId,
      })),
    ),
  );
}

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

function buildProtectedPublicationFileUrl(collectionSlug: string, issueSlug: string): string {
  return `/api/v1/publications/${encodeURIComponent(collectionSlug)}/${encodeURIComponent(issueSlug)}/file`;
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
    coverUrl:
      col.coverImageKey && isSafePublicationCoverKey(col.coverImageKey)
        ? buildPublicMediaUrl(env, col.coverImageKey)
        : null,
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
      ? buildProtectedPublicationFileUrl(collectionSlug, item.slug)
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
    coverUrl:
      item.coverImageKey && isSafePublicationCoverKey(item.coverImageKey)
        ? buildPublicMediaUrl(env, item.coverImageKey)
        : null,
  };
}

async function resolveActorMembershipTypeId(
  env: PlatformEnv,
  actor: AuthActor | null,
): Promise<string | null> {
  if (!actor) return null;
  const db = createDb(env.DB);
  const rows = await db
    .select({ membershipTypeId: memberProfiles.membershipTypeId })
    .from(memberProfiles)
    .where(eq(memberProfiles.userId, actor.id))
    .limit(1);
  return rows[0]?.membershipTypeId ?? null;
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
  if (needsMembershipLookup) {
    const [allowRows, resolvedTypeId] = await Promise.all([
      db
        .select({
          collectionId: publicationCollectionAllowedTypes.collectionId,
          membershipTypeId: membershipTypes.id,
          permissionProfile: membershipTypes.permissionProfile,
        })
        .from(publicationCollectionAllowedTypes)
        .innerJoin(
          membershipTypes,
          eq(membershipTypes.id, publicationCollectionAllowedTypes.membershipTypeId),
        ),
      resolveActorMembershipTypeId(env, actor),
    ]);
    actorMembershipTypeId = resolvedTypeId;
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

export async function getPublicationCollectionDetail(
  env: PlatformEnv,
  collectionSlug: string,
  actor: AuthActor | null,
  sessionPasswordHash?: string | null,
) {
  const association = getAssociationConfig(env);
  if (!association.features.publications) {
    return {
      status: "not_found" as const,
      collectionExists: false,
      collection: null,
      items: [] as PublicPublicationItem[],
      passwordTitle: null,
    };
  }

  const db = createDb(env.DB);
  const collection = await db.query.publicationCollections.findFirst({
    where: eq(publicationCollections.slug, collectionSlug),
  });
  if (!collection) {
    return {
      status: "not_found" as const,
      collectionExists: false,
      collection: null,
      items: [] as PublicPublicationItem[],
      passwordTitle: null,
    };
  }

  const needsMembershipLookup =
    collection.isActive && collection.accessMode === "membership_types" && Boolean(actor?.isActive);

  const [allowRows, actorMembershipTypeId] = needsMembershipLookup
    ? await Promise.all([
        db
          .select({
            id: membershipTypes.id,
            permissionProfile: membershipTypes.permissionProfile,
          })
          .from(publicationCollectionAllowedTypes)
          .innerJoin(
            membershipTypes,
            eq(membershipTypes.id, publicationCollectionAllowedTypes.membershipTypeId),
          )
          .where(eq(publicationCollectionAllowedTypes.collectionId, collection.id)),
        resolveActorMembershipTypeId(env, actor),
      ])
    : [[] as Array<{ id: string; permissionProfile: string }>, null];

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

  const isAuthenticated = Boolean(actor?.isActive);
  const now = new Date();
  const rows = await db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.collectionId, collection.id),
        eq(publications.isPublic, true),
        lte(publications.publishedAt, now),
        isAuthenticated ? undefined : eq(publications.requiresLogin, false),
      ),
    )
    .orderBy(desc(publications.publishedAt))
    .limit(500);

  const visibleItems = rows.map((item) => projectPublicPublicationItem(env, collection.slug, item));

  return {
    status: "ok" as const,
    collectionExists: true,
    collection: projectPublicCollection(env, collection),
    items: visibleItems,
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

export async function resolvePublicationIssueFileAccess(
  env: PlatformEnv,
  collectionSlug: string,
  issueSlug: string,
  actor: AuthActor | null,
  sessionPasswordHash?: string | null,
): Promise<
  | { status: "not_found" | "login_required" | "password_required" | "forbidden" }
  | {
      status: "ok";
      storageKey: string | null;
      redirectUrl: string | null;
      issueSlug: string;
      isRestricted: boolean;
    }
> {
  const association = getAssociationConfig(env);
  if (!association.features.publications) {
    return { status: "not_found" };
  }

  const db = createDb(env.DB);
  const collection = await db.query.publicationCollections.findFirst({
    where: eq(publicationCollections.slug, collectionSlug),
  });
  if (!collection) {
    return { status: "not_found" };
  }

  const needsMembershipLookup =
    collection.isActive && collection.accessMode === "membership_types" && Boolean(actor?.isActive);

  const [allowRows, actorMembershipTypeId] = needsMembershipLookup
    ? await Promise.all([
        db
          .select({
            id: membershipTypes.id,
            permissionProfile: membershipTypes.permissionProfile,
          })
          .from(publicationCollectionAllowedTypes)
          .innerJoin(
            membershipTypes,
            eq(membershipTypes.id, publicationCollectionAllowedTypes.membershipTypeId),
          )
          .where(eq(publicationCollectionAllowedTypes.collectionId, collection.id)),
        resolveActorMembershipTypeId(env, actor),
      ])
    : [[] as Array<{ id: string; permissionProfile: string }>, null];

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
    return { status: decision.reason };
  }

  const now = new Date();
  const item = await db.query.publications.findFirst({
    where: and(
      eq(publications.collectionId, collection.id),
      eq(publications.slug, issueSlug),
      lte(publications.publishedAt, now),
    ),
  });
  if (!item?.isPublic) {
    return { status: "not_found" };
  }
  if (item.requiresLogin && !actor?.isActive) {
    return { status: "login_required" };
  }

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

function generateSalt(length = 16): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[(bytes[i] ?? 0) % alphabet.length];
  }
  return out;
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

export async function listPublicationCollectionsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [collections, itemCounts, allowRows, types] = await Promise.all([
    db.select().from(publicationCollections).orderBy(asc(publicationCollections.sortOrder)),
    db
      .select({ collectionId: publications.collectionId, total: count() })
      .from(publications)
      .groupBy(publications.collectionId),
    db.select().from(publicationCollectionAllowedTypes),
    db.select().from(membershipTypes).orderBy(asc(membershipTypes.name)),
  ]);

  const countMap = new Map(itemCounts.map((row) => [row.collectionId, Number(row.total)]));
  const allowMap = new Map<string, string[]>();
  for (const row of allowRows) {
    const list = allowMap.get(row.collectionId) ?? [];
    list.push(row.membershipTypeId);
    allowMap.set(row.collectionId, list);
  }

  return {
    collections: collections.map((col) => ({
      ...col,
      hasPassword: Boolean(col.passwordHash),
      passwordHash: undefined,
      itemCount: countMap.get(col.id) ?? 0,
      allowedMembershipTypeIds: allowMap.get(col.id) ?? [],
    })),
    membershipTypes: types,
  };
}

export type PublicationCollectionAdminListParams = {
  query?: string;
  access?: "all" | PublicationAccessMode;
  active?: "all" | "active" | "inactive";
  page?: number;
  pageSize?: number;
};

export async function listPublicationCollectionsAdminPage(
  env: PlatformEnv,
  params: PublicationCollectionAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${publicationCollections.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${publicationCollections.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${publicationCollections.titleFi}, '')) LIKE ${pattern} OR LOWER(${publicationCollections.slug}) LIKE ${pattern})`,
    );
  }
  if (params.access && params.access !== "all") {
    conditions.push(eq(publicationCollections.accessMode, params.access));
  }
  if (params.active === "active") {
    conditions.push(eq(publicationCollections.isActive, true));
  } else if (params.active === "inactive") {
    conditions.push(eq(publicationCollections.isActive, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db
    .select({ total: count() })
    .from(publicationCollections)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: publicationCollections.id,
      slug: publicationCollections.slug,
      titleSv: publicationCollections.titleSv,
      titleEn: publicationCollections.titleEn,
      titleFi: publicationCollections.titleFi,
      description: publicationCollections.description,
      coverImageKey: publicationCollections.coverImageKey,
      accessMode: publicationCollections.accessMode,
      isActive: publicationCollections.isActive,
      sortOrder: publicationCollections.sortOrder,
      createdAt: publicationCollections.createdAt,
      passwordHash: publicationCollections.passwordHash,
      itemCount: count(publications.id),
    })
    .from(publicationCollections)
    .leftJoin(publications, eq(publications.collectionId, publicationCollections.id))
    .where(whereClause)
    .groupBy(publicationCollections.id)
    .orderBy(asc(publicationCollections.sortOrder), asc(publicationCollections.slug))
    .limit(pageSize)
    .offset(offset);

  return {
    items: rows.map(({ passwordHash, ...row }) => ({
      ...row,
      hasPassword: Boolean(passwordHash),
      itemCount: Number(row.itemCount),
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getPublicationCollectionAdmin(
  env: PlatformEnv,
  id: string,
  options?: { includeMembershipTypes?: boolean },
) {
  const db = createDb(env.DB);
  const collection = await db.query.publicationCollections.findFirst({
    where: eq(publicationCollections.id, id),
  });
  if (!collection) return null;
  const includeMembershipTypes = options?.includeMembershipTypes ?? true;
  const [allowRows, countRows, types] = await Promise.all([
    db
      .select({ membershipTypeId: publicationCollectionAllowedTypes.membershipTypeId })
      .from(publicationCollectionAllowedTypes)
      .where(eq(publicationCollectionAllowedTypes.collectionId, id)),
    db.select({ total: count() }).from(publications).where(eq(publications.collectionId, id)),
    includeMembershipTypes
      ? listPublicationMembershipTypesAdmin(env)
      : Promise.resolve([] as Array<{ id: string; name: string }>),
  ]);
  const { passwordHash, ...rest } = collection;
  return {
    collection: {
      ...rest,
      hasPassword: Boolean(passwordHash),
      itemCount: Number(countRows[0]?.total ?? 0),
      allowedMembershipTypeIds: allowRows.map((row) => row.membershipTypeId),
    },
    membershipTypes: types,
  };
}

export async function listPublicationMembershipTypesAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  return db
    .select({ id: membershipTypes.id, name: membershipTypes.name })
    .from(membershipTypes)
    .orderBy(asc(membershipTypes.name));
}

export type PublicationIssueAdminListParams = {
  query?: string;
  visibility?: "all" | "public" | "hidden";
  login?: "all" | "required" | "not_required";
  page?: number;
  pageSize?: number;
};

export async function listPublicationsInCollectionAdminPage(
  env: PlatformEnv,
  collectionId: string,
  params: PublicationIssueAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [eq(publications.collectionId, collectionId)];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${publications.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${publications.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${publications.titleFi}, '')) LIKE ${pattern} OR LOWER(${publications.slug}) LIKE ${pattern})`,
    );
  }
  if (params.visibility === "public") {
    conditions.push(eq(publications.isPublic, true));
  } else if (params.visibility === "hidden") {
    conditions.push(eq(publications.isPublic, false));
  }
  if (params.login === "required") {
    conditions.push(eq(publications.requiresLogin, true));
  } else if (params.login === "not_required") {
    conditions.push(eq(publications.requiresLogin, false));
  }
  const whereClause = and(...conditions);

  const [countRow] = await db.select({ total: count() }).from(publications).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const items = await db
    .select()
    .from(publications)
    .where(whereClause)
    .orderBy(desc(publications.publishedAt), desc(publications.createdAt))
    .limit(pageSize)
    .offset(offset);

  return { items, totalCount, page, pageSize, totalPages };
}

export async function createPublicationCollectionAdmin(
  env: PlatformEnv,
  input: {
    slug: string;
    titleSv: string;
    titleEn?: string;
    titleFi?: string;
    description?: string;
    coverImageKey?: string | null;
    accessMode: PublicationAccessMode;
    isActive?: boolean;
    password?: string | null;
    sortOrder?: number;
    allowedMembershipTypeIds?: string[];
  },
): Promise<{ ok: true; id: string; slug: string } | { ok: false; code: "slug_conflict" }> {
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  const now = new Date();
  const passwordHash =
    input.accessMode === "password" && input.password
      ? await hashDjangoPbkdf2Sha256(input.password, generateSalt(), 100_000)
      : null;

  const allowIds =
    input.accessMode === "membership_types" ? (input.allowedMembershipTypeIds ?? []) : [];

  const allowInserts = allowedTypeInsertStatements(db, id, allowIds);

  try {
    await db.batch([
      db.insert(publicationCollections).values({
        id,
        slug: input.slug.trim(),
        titleSv: input.titleSv.trim(),
        titleEn: input.titleEn?.trim() || null,
        titleFi: input.titleFi?.trim() || null,
        description: input.description?.trim() ?? "",
        coverImageKey: input.coverImageKey?.trim() || null,
        accessMode: input.accessMode,
        isActive: input.isActive ?? true,
        passwordHash,
        sortOrder: input.sortOrder ?? 0,
        createdAt: now,
      }),
      ...allowInserts,
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "slug_conflict" };
    }
    throw error;
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.publications]);
  return { ok: true as const, id, slug: input.slug.trim() };
}

export async function updatePublicationCollectionAdmin(
  env: PlatformEnv,
  id: string,
  input: {
    titleSv?: string;
    titleEn?: string;
    titleFi?: string;
    description?: string;
    coverImageKey?: string | null;
    accessMode?: PublicationAccessMode;
    isActive?: boolean;
    password?: string | null;
    sortOrder?: number;
    allowedMembershipTypeIds?: string[];
  },
) {
  const db = createDb(env.DB);
  const existing = await db.query.publicationCollections.findFirst({
    where: eq(publicationCollections.id, id),
  });
  if (!existing) return { ok: false as const };

  const nextMode = input.accessMode ?? (existing.accessMode as PublicationAccessMode);
  let nextPasswordHash = existing.passwordHash;
  if (nextMode !== "password") {
    nextPasswordHash = null;
  } else if (input.password && input.password.length > 0) {
    nextPasswordHash = await hashDjangoPbkdf2Sha256(input.password, generateSalt(), 100_000);
  }

  const shouldClearAllowlist =
    input.allowedMembershipTypeIds !== undefined ||
    (existing.accessMode === "membership_types" && nextMode !== "membership_types");

  const allowInserts =
    input.allowedMembershipTypeIds !== undefined && nextMode === "membership_types"
      ? allowedTypeInsertStatements(db, id, input.allowedMembershipTypeIds)
      : [];

  const nextCoverImageKey =
    input.coverImageKey !== undefined
      ? input.coverImageKey?.trim() || null
      : existing.coverImageKey;

  await db.batch([
    db
      .update(publicationCollections)
      .set({
        ...(input.titleSv !== undefined ? { titleSv: input.titleSv.trim() } : {}),
        ...(input.titleEn !== undefined ? { titleEn: input.titleEn.trim() || null } : {}),
        ...(input.titleFi !== undefined ? { titleFi: input.titleFi.trim() || null } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.coverImageKey !== undefined ? { coverImageKey: nextCoverImageKey } : {}),
        accessMode: nextMode,
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        passwordHash: nextPasswordHash,
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      })
      .where(eq(publicationCollections.id, id)),
    ...(shouldClearAllowlist
      ? [
          db
            .delete(publicationCollectionAllowedTypes)
            .where(eq(publicationCollectionAllowedTypes.collectionId, id)),
        ]
      : []),
    ...allowInserts,
  ]);

  if (
    input.coverImageKey !== undefined &&
    existing.coverImageKey &&
    existing.coverImageKey !== nextCoverImageKey
  ) {
    await deletePublicationObjectsBestEffort(env, [
      {
        key: existing.coverImageKey,
        kind: "cover",
        visibility: publicationAssetVisibility("cover"),
      },
    ]);
  }

  await purgePublicCache([PUBLIC_CACHE_TAGS.publications]);
  return { ok: true as const };
}

export async function deletePublicationCollectionAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(publicationCollections)
    .where(
      and(
        eq(publicationCollections.id, id),
        sql`NOT EXISTS (SELECT 1 FROM publications WHERE collection_id = ${id})`,
      ),
    )
    .returning({
      id: publicationCollections.id,
      coverImageKey: publicationCollections.coverImageKey,
    });
  if (deleted.length === 0) {
    const existing = await db
      .select({ id: publicationCollections.id })
      .from(publicationCollections)
      .where(eq(publicationCollections.id, id))
      .limit(1);
    return existing.length > 0
      ? { ok: false as const, code: "has_items" as const }
      : { ok: false as const, code: "not_found" as const };
  }
  await deletePublicationObjectsBestEffort(
    env,
    deleted.map((row) => ({
      key: row.coverImageKey,
      kind: "cover" as const,
      visibility: publicationAssetVisibility("cover"),
    })),
  );
  await purgePublicCache([PUBLIC_CACHE_TAGS.publications]);
  return { ok: true as const };
}

export async function listPublicationsInCollectionAdmin(env: PlatformEnv, collectionId: string) {
  const db = createDb(env.DB);
  return db
    .select()
    .from(publications)
    .where(eq(publications.collectionId, collectionId))
    .orderBy(desc(publications.publishedAt));
}

export async function addPublicationAdmin(
  env: PlatformEnv,
  input: {
    collectionId: string;
    slug: string;
    titleSv: string;
    titleEn?: string;
    titleFi?: string;
    description?: string;
    storageKey?: string | null;
    redirectUrl?: string | null;
    coverImageKey?: string | null;
    isPublic?: boolean;
    requiresLogin?: boolean;
    publishedAt?: Date;
  },
): Promise<{ ok: true; id: string } | { ok: false; code: "slug_conflict" }> {
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  const now = new Date();
  try {
    await db.insert(publications).values({
      id,
      collectionId: input.collectionId,
      slug: input.slug.trim(),
      titleSv: input.titleSv.trim(),
      titleEn: input.titleEn?.trim() || null,
      titleFi: input.titleFi?.trim() || null,
      description: input.description?.trim() ?? "",
      storageKey: input.storageKey?.trim() || null,
      redirectUrl: input.redirectUrl?.trim() || null,
      coverImageKey: input.coverImageKey?.trim() || null,
      isPublic: input.isPublic ?? true,
      requiresLogin: input.requiresLogin ?? false,
      publishedAt: input.publishedAt ?? now,
      createdAt: now,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "slug_conflict" };
    }
    throw error;
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.publications]);
  return { ok: true as const, id };
}

export async function updatePublicationAdmin(
  env: PlatformEnv,
  id: string,
  input: {
    titleSv?: string;
    titleEn?: string | null;
    titleFi?: string | null;
    description?: string;
    storageKey?: string | null;
    redirectUrl?: string | null;
    coverImageKey?: string | null;
    isPublic?: boolean;
    requiresLogin?: boolean;
    publishedAt?: Date;
  },
) {
  const db = createDb(env.DB);
  const existing = await db.query.publications.findFirst({
    where: eq(publications.id, id),
    columns: { id: true, storageKey: true, coverImageKey: true },
  });
  if (!existing) {
    return { ok: false as const };
  }

  const nextStorageKey =
    input.storageKey !== undefined ? input.storageKey?.trim() || null : undefined;
  const nextCoverImageKey =
    input.coverImageKey !== undefined ? input.coverImageKey?.trim() || null : undefined;

  const set = {
    ...(input.titleSv !== undefined ? { titleSv: input.titleSv.trim() } : {}),
    ...(input.titleEn !== undefined ? { titleEn: input.titleEn?.trim() || null } : {}),
    ...(input.titleFi !== undefined ? { titleFi: input.titleFi?.trim() || null } : {}),
    ...(input.description !== undefined ? { description: input.description.trim() } : {}),
    ...(nextStorageKey !== undefined ? { storageKey: nextStorageKey } : {}),
    ...(input.redirectUrl !== undefined ? { redirectUrl: input.redirectUrl?.trim() || null } : {}),
    ...(nextCoverImageKey !== undefined ? { coverImageKey: nextCoverImageKey } : {}),
    ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
    ...(input.requiresLogin !== undefined ? { requiresLogin: input.requiresLogin } : {}),
    ...(input.publishedAt !== undefined ? { publishedAt: input.publishedAt } : {}),
  };

  if (Object.keys(set).length === 0) {
    return { ok: true as const };
  }

  const updated = await db
    .update(publications)
    .set(set)
    .where(eq(publications.id, id))
    .returning({ id: publications.id });
  if (updated.length > 0) {
    const replacedObjects: Array<{
      key: string | null | undefined;
      kind: "file" | "cover";
      visibility: StorageVisibility;
    }> = [];
    if (
      nextStorageKey !== undefined &&
      existing.storageKey &&
      existing.storageKey !== nextStorageKey
    ) {
      replacedObjects.push(
        { key: existing.storageKey, kind: "file", visibility: "private" },
        { key: existing.storageKey, kind: "file", visibility: "public" },
      );
    }
    if (
      nextCoverImageKey !== undefined &&
      existing.coverImageKey &&
      existing.coverImageKey !== nextCoverImageKey
    ) {
      replacedObjects.push({
        key: existing.coverImageKey,
        kind: "cover",
        visibility: publicationAssetVisibility("cover"),
      });
    }
    if (replacedObjects.length > 0) {
      await deletePublicationObjectsBestEffort(env, replacedObjects);
    }
    await purgePublicCache([PUBLIC_CACHE_TAGS.publications]);
  }
  return updated.length > 0 ? { ok: true as const } : { ok: false as const };
}

export async function deletePublicationAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db.delete(publications).where(eq(publications.id, id)).returning({
    id: publications.id,
    storageKey: publications.storageKey,
    coverImageKey: publications.coverImageKey,
  });
  if (deleted.length === 0) {
    return { ok: false as const };
  }
  await deletePublicationObjectsBestEffort(
    env,
    deleted.flatMap((row) => [
      { key: row.storageKey, kind: "file" as const, visibility: "private" as const },
      { key: row.storageKey, kind: "file" as const, visibility: "public" as const },
      {
        key: row.coverImageKey,
        kind: "cover" as const,
        visibility: publicationAssetVisibility("cover"),
      },
    ]),
  );
  await purgePublicCache([PUBLIC_CACHE_TAGS.publications]);
  return { ok: true as const };
}
