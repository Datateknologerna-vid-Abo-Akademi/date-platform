import { and, asc, desc, eq, exists, lte, ne } from "drizzle-orm";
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

function buildProtectedPublicationFileUrl(collectionSlug: string, issueSlug: string): string {
  return `/api/v1/publications/${encodeURIComponent(collectionSlug)}/${encodeURIComponent(issueSlug)}/file`;
}

function resolveRenderableCoverUrl(
  env: PlatformEnv,
  coverImageKey: string | null | undefined,
): string | null {
  if (!coverImageKey || !isSafePublicationCoverKey(coverImageKey)) {
    return null;
  }
  // Legacy Django rows sometimes store a PDF file in cover_image; browsers
  // cannot render PDFs inside <img>, so fall back to the PDF thumbnail viewer.
  if (coverImageKey.trim().toLowerCase().endsWith(".pdf")) {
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
    coverUrl: resolveRenderableCoverUrl(env, item.coverImageKey),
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
