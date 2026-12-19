import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { membershipTypes } from "@/features/members/schema";
import { hashDjangoPbkdf2Sha256 } from "@/platform/auth/django-password";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import {
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
  isSafeStorageKey,
  type StorageVisibility,
} from "@/platform/storage";
import { publicationCollectionAllowedTypes, publicationCollections, publications } from "../schema";
import {
  chunkPublicationMembershipTypeIds,
  isSafePublicationCoverKey,
  isSafePublicationFileKey,
  type PublicationAccessMode,
  publicationAssetVisibility,
} from "../validation";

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
