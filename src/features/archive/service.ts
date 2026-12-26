import { and, asc, count, desc, eq, gt, lte, or, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { type AuthActor, canAccessArchive } from "@/platform/permissions";
import {
  buildPublicMediaUrl,
  createPresignedDownloadUrl,
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
  isSafeStorageKey,
} from "@/platform/storage";
import { archiveCollections, archiveDocuments } from "./schema";
import { archiveDocumentStorageVisibility, type DocumentSearch } from "./validation";

async function deleteArchiveObjectsBestEffort(
  env: PlatformEnv,
  documents: Array<{ storageKey: string; isPublicFile: boolean }>,
): Promise<void> {
  await deleteMediaObjectsBestEffort(
    env,
    documents.map((document) => ({
      visibility: archiveDocumentStorageVisibility(document.isPublicFile),
      key: document.storageKey,
    })),
    { requiredPrefix: "archive/" },
  );
}

export async function listArchiveCollections(env: PlatformEnv, actor: AuthActor | null) {
  if (!canAccessArchive(actor, getAssociationConfig(env))) return [];
  const db = createDb(env.DB);
  return db
    .select()
    .from(archiveCollections)
    .where(visibleCollections(actor, new Date()))
    .orderBy(desc(archiveCollections.publishedAt), asc(archiveCollections.id))
    .limit(500);
}

function visibleCollections(actor: AuthActor | null, now: Date) {
  return and(
    eq(archiveCollections.collectionType, "documents"),
    gt(archiveCollections.publishedAt, new Date(0)),
    lte(archiveCollections.publishedAt, now),
    actor?.permissionProfile === "freshman"
      ? eq(archiveCollections.hideForGulis, false)
      : undefined,
  );
}

const PAGE_SIZE = 15;

export async function listArchiveDocuments(
  env: PlatformEnv,
  actor: AuthActor | null,
  search: DocumentSearch,
) {
  if (!canAccessArchive(actor, getAssociationConfig(env))) return null;
  const db = createDb(env.DB);
  const { collection, title__contains: title, sort = "-date" } = search;
  const now = new Date();
  const where = and(
    visibleCollections(actor, now),
    eq(archiveDocuments.isPublicFile, false),
    collection
      ? or(
          eq(archiveCollections.slug, collection),
          /^\d+$/.test(collection)
            ? eq(archiveCollections.legacyId, Number(collection))
            : undefined,
        )
      : undefined,
    title ? sql`instr(lower(${archiveDocuments.title}),lower(${title})) > 0` : undefined,
  );
  const join = eq(archiveDocuments.collectionId, archiveCollections.id);
  const direction = sort.startsWith("-") ? desc : asc;
  const column = sort.endsWith("title")
    ? archiveDocuments.title
    : sort.endsWith("collection")
      ? archiveCollections.titleSv
      : archiveDocuments.createdAt;
  const selectDocRows = (limit: number, offset: number) =>
    db
      .select({
        id: archiveDocuments.id,
        title: archiveDocuments.title,
        storageKey: archiveDocuments.storageKey,
        createdAt: archiveDocuments.createdAt,
        slug: archiveCollections.slug,
        sv: archiveCollections.titleSv,
        en: archiveCollections.titleEn,
        fi: archiveCollections.titleFi,
      })
      .from(archiveDocuments)
      .innerJoin(archiveCollections, join)
      .where(where)
      .orderBy(direction(column), asc(archiveDocuments.id))
      .limit(limit)
      .offset(offset);

  const paged = await runBatchedPaginatedQuery({
    page: search.page ?? 1,
    pageSize: PAGE_SIZE,
    defaultPageSize: PAGE_SIZE,
    maxPageSize: PAGE_SIZE,
    fetchInitial: async ({ limit, offset }) => {
      const [totalRows, rows] = await db.batch([
        db
          .select({ n: count() })
          .from(archiveDocuments)
          .innerJoin(archiveCollections, join)
          .where(where),
        selectDocRows(limit, offset),
      ]);
      return { totalCount: Number(totalRows[0]?.n ?? 0), items: rows };
    },
    fetchPage: ({ limit, offset }) => selectDocRows(limit, offset),
  });
  const documents = await Promise.all(
    paged.items.map(async ({ storageKey, ...document }) => ({
      ...document,
      url: await documentUrl(env, storageKey),
    })),
  );
  return { page: paged.page, pages: paged.totalPages, documents };
}

async function documentUrl(env: PlatformEnv, key: string) {
  return hasB2Credentials(env) ? createPresignedDownloadUrl(env, key, 300) : null;
}

export async function getArchiveCollectionBySlug(
  env: PlatformEnv,
  slug: string,
  actor: AuthActor | null,
) {
  const association = getAssociationConfig(env);
  if (!canAccessArchive(actor, association)) {
    return null;
  }

  const db = createDb(env.DB);
  const now = new Date();
  const collectionWhere = and(eq(archiveCollections.slug, slug), visibleCollections(actor, now));
  const collectionIdSubquery = sql`(SELECT ${archiveCollections.id} FROM ${archiveCollections} WHERE ${collectionWhere} LIMIT 1)`;
  const [collectionRows, documents] = await db.batch([
    db.select().from(archiveCollections).where(collectionWhere).limit(1),
    db
      .select()
      .from(archiveDocuments)
      .where(
        and(
          eq(archiveDocuments.collectionId, collectionIdSubquery),
          eq(archiveDocuments.isPublicFile, false),
        ),
      )
      .orderBy(desc(archiveDocuments.createdAt))
      .limit(500),
  ]);
  const collection = collectionRows[0];
  if (!collection) {
    return null;
  }

  const resolvedDocs = await Promise.all(
    documents.map(async (doc) => ({
      id: doc.id,
      title: doc.title,
      url: await documentUrl(env, doc.storageKey),
    })),
  );
  return { collection, documents: resolvedDocs };
}

export async function listArchiveCollectionsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [collections, counts] = await db.batch([
    db.select().from(archiveCollections).orderBy(desc(archiveCollections.publishedAt)),
    db
      .select({ collectionId: archiveDocuments.collectionId, documents: count() })
      .from(archiveDocuments)
      .groupBy(archiveDocuments.collectionId),
  ]);
  const countMap = new Map(counts.map((row) => [row.collectionId, Number(row.documents)]));
  return collections.map((collection) => ({
    ...collection,
    documentCount: countMap.get(collection.id) ?? 0,
  }));
}

export type ArchiveCollectionAdminListParams = {
  query?: string;
  type?: "all" | "documents" | "public_files";
  freshmen?: "all" | "hidden" | "visible";
  page?: number;
  pageSize?: number;
};

export async function listArchiveCollectionsAdminPage(
  env: PlatformEnv,
  params: ArchiveCollectionAdminListParams = {},
) {
  const db = createDb(env.DB);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${archiveCollections.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${archiveCollections.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${archiveCollections.titleFi}, '')) LIKE ${pattern} OR LOWER(${archiveCollections.slug}) LIKE ${pattern})`,
    );
  }
  if (params.type && params.type !== "all") {
    conditions.push(eq(archiveCollections.collectionType, params.type));
  }
  if (params.freshmen === "hidden") {
    conditions.push(eq(archiveCollections.hideForGulis, true));
  } else if (params.freshmen === "visible") {
    conditions.push(eq(archiveCollections.hideForGulis, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const selectCollections = (limit: number, offset: number) =>
    db
      .select({
        id: archiveCollections.id,
        slug: archiveCollections.slug,
        titleSv: archiveCollections.titleSv,
        titleEn: archiveCollections.titleEn,
        titleFi: archiveCollections.titleFi,
        collectionType: archiveCollections.collectionType,
        hideForGulis: archiveCollections.hideForGulis,
        publishedAt: archiveCollections.publishedAt,
        createdAt: archiveCollections.createdAt,
        documentCount: sql<number>`COUNT(${archiveDocuments.id})`.as("document_count"),
      })
      .from(archiveCollections)
      .leftJoin(archiveDocuments, eq(archiveDocuments.collectionId, archiveCollections.id))
      .where(whereClause)
      .groupBy(archiveCollections.id)
      .orderBy(desc(archiveCollections.publishedAt), asc(archiveCollections.slug))
      .limit(limit)
      .offset(offset);

  const paged = await runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, rows] = await db.batch([
        db.select({ total: count() }).from(archiveCollections).where(whereClause),
        selectCollections(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items: rows };
    },
    fetchPage: ({ limit, offset }) => selectCollections(limit, offset),
  });
  return {
    ...paged,
    items: paged.items.map((row) => ({ ...row, documentCount: Number(row.documentCount) })),
  };
}

export async function getArchiveCollectionAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const [collectionRows, countRows] = await db.batch([
    db.select().from(archiveCollections).where(eq(archiveCollections.id, id)).limit(1),
    db
      .select({ total: count() })
      .from(archiveDocuments)
      .where(eq(archiveDocuments.collectionId, id)),
  ]);
  return collectionRows[0]
    ? { ...collectionRows[0], documentCount: Number(countRows[0]?.total ?? 0) }
    : null;
}

export type ArchiveDocumentAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

async function resolveAdminArchiveDocumentUrl(
  env: PlatformEnv,
  doc: { storageKey: string; isPublicFile: boolean },
  isPublicCollection: boolean,
): Promise<string | null> {
  if (!isSafeStorageKey(doc.storageKey, "archive/")) return null;
  if (isPublicCollection || doc.isPublicFile) return buildPublicMediaUrl(env, doc.storageKey);
  return documentUrl(env, doc.storageKey);
}

export async function listArchiveDocumentsAdminPage(
  env: PlatformEnv,
  collectionId: string,
  params: ArchiveDocumentAdminListParams = {},
) {
  const db = createDb(env.DB);
  const conditions = [eq(archiveDocuments.collectionId, collectionId)];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${archiveDocuments.title}) LIKE ${pattern} OR LOWER(${archiveDocuments.storageKey}) LIKE ${pattern})`,
    );
  }
  const whereClause = and(...conditions);

  let isPublicCollection = false;
  const selectDocs = (limit: number, offset: number) =>
    db
      .select()
      .from(archiveDocuments)
      .where(whereClause)
      .orderBy(desc(archiveDocuments.createdAt), asc(archiveDocuments.id))
      .limit(limit)
      .offset(offset);
  const paged = await runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, collectionRows, rows] = await db.batch([
        db.select({ total: count() }).from(archiveDocuments).where(whereClause),
        db
          .select({ collectionType: archiveCollections.collectionType })
          .from(archiveCollections)
          .where(eq(archiveCollections.id, collectionId))
          .limit(1),
        selectDocs(limit, offset),
      ]);
      isPublicCollection = collectionRows[0]?.collectionType === "public_files";
      return { totalCount: Number(countRows[0]?.total ?? 0), items: rows };
    },
    fetchPage: ({ limit, offset }) => selectDocs(limit, offset),
  });
  const items = await Promise.all(
    paged.items.map(async (row) => ({
      ...row,
      fileUrl: await resolveAdminArchiveDocumentUrl(env, row, isPublicCollection),
    })),
  );
  return { ...paged, items };
}

export async function createArchiveCollection(
  env: PlatformEnv,
  input: {
    slug: string;
    titleSv: string;
    titleEn?: string;
    titleFi?: string;
    collectionType: "documents" | "public_files";
    hideForGulis: boolean;
    publishImmediately: boolean;
  },
) {
  const db = createDb(env.DB);
  const now = new Date();
  const id = crypto.randomUUID();
  try {
    await db.insert(archiveCollections).values({
      id,
      slug: input.slug,
      titleSv: input.titleSv,
      titleEn: input.titleEn || null,
      titleFi: input.titleFi || null,
      collectionType: input.collectionType,
      hideForGulis: input.hideForGulis,
      publishedAt: input.publishImmediately ? now : new Date(0),
      createdAt: now,
    });
    return { ok: true as const, id, slug: input.slug };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false as const, code: "slug_conflict" as const };
    }
    throw error;
  }
}

export async function updateArchiveCollection(
  env: PlatformEnv,
  id: string,
  patch: {
    slug?: string;
    titleSv?: string;
    titleEn?: string;
    titleFi?: string;
    collectionType?: "documents" | "public_files";
    hideForGulis?: boolean;
  },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "slug_conflict" }> {
  const db = createDb(env.DB);
  const set = {
    ...(patch.slug !== undefined ? { slug: patch.slug } : {}),
    ...(patch.titleSv !== undefined ? { titleSv: patch.titleSv } : {}),
    ...(patch.titleEn !== undefined ? { titleEn: patch.titleEn || null } : {}),
    ...(patch.titleFi !== undefined ? { titleFi: patch.titleFi || null } : {}),
    ...(patch.collectionType !== undefined ? { collectionType: patch.collectionType } : {}),
    ...(patch.hideForGulis !== undefined ? { hideForGulis: patch.hideForGulis } : {}),
  };
  if (Object.keys(set).length === 0) {
    const existing = await db
      .select({ id: archiveCollections.id })
      .from(archiveCollections)
      .where(eq(archiveCollections.id, id))
      .limit(1);
    return existing.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  }
  try {
    if (patch.collectionType !== undefined) {
      const targetIsPublicFile = patch.collectionType === "public_files";
      const [updated] = await db.batch([
        db
          .update(archiveCollections)
          .set(set)
          .where(eq(archiveCollections.id, id))
          .returning({ id: archiveCollections.id }),
        db
          .update(archiveDocuments)
          .set({ isPublicFile: targetIsPublicFile })
          .where(eq(archiveDocuments.collectionId, id)),
      ]);
      return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
    }
    const updated = await db
      .update(archiveCollections)
      .set(set)
      .where(eq(archiveCollections.id, id))
      .returning({ id: archiveCollections.id });
    return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "slug_conflict" };
    }
    throw error;
  }
}

export async function deleteArchiveCollection(env: PlatformEnv, id: string): Promise<boolean> {
  const db = createDb(env.DB);
  const [deletedDocuments, deletedCollections] = await db.batch([
    db.delete(archiveDocuments).where(eq(archiveDocuments.collectionId, id)).returning({
      storageKey: archiveDocuments.storageKey,
      isPublicFile: archiveDocuments.isPublicFile,
    }),
    db
      .delete(archiveCollections)
      .where(eq(archiveCollections.id, id))
      .returning({ id: archiveCollections.id }),
  ]);
  if (deletedCollections.length === 0) return false;
  await deleteArchiveObjectsBestEffort(env, deletedDocuments);
  return true;
}

export async function addArchiveDocument(
  env: PlatformEnv,
  input: { collectionId: string; title: string; storageKey: string; isPublicFile?: boolean },
): Promise<{ ok: true } | { ok: false; code: "not_found" }> {
  const db = createDb(env.DB);
  const collection = await db.query.archiveCollections.findFirst({
    where: eq(archiveCollections.id, input.collectionId),
    columns: { id: true, collectionType: true },
  });
  if (!collection) {
    return { ok: false, code: "not_found" };
  }
  const derivedIsPublicFile = input.isPublicFile ?? collection.collectionType === "public_files";
  try {
    await db.insert(archiveDocuments).values({
      id: crypto.randomUUID(),
      collectionId: input.collectionId,
      title: input.title,
      storageKey: input.storageKey,
      isPublicFile: derivedIsPublicFile,
      createdAt: new Date(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("FOREIGN KEY constraint failed")) {
      return { ok: false, code: "not_found" };
    }
    throw error;
  }
  return { ok: true as const };
}

export async function listArchiveDocumentsAdmin(env: PlatformEnv, collectionId: string) {
  const db = createDb(env.DB);
  return db
    .select()
    .from(archiveDocuments)
    .where(eq(archiveDocuments.collectionId, collectionId))
    .orderBy(asc(archiveDocuments.createdAt));
}

export async function updateArchiveDocumentAdmin(
  env: PlatformEnv,
  documentId: string,
  input: { title: string },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "title_required" }> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) return { ok: false, code: "title_required" };
  const updated = await createDb(env.DB)
    .update(archiveDocuments)
    .set({ title: cleanTitle })
    .where(eq(archiveDocuments.id, documentId))
    .returning({ id: archiveDocuments.id });
  return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
}

export async function deleteArchiveDocument(env: PlatformEnv, documentId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(archiveDocuments)
    .where(eq(archiveDocuments.id, documentId))
    .returning({
      id: archiveDocuments.id,
      storageKey: archiveDocuments.storageKey,
      isPublicFile: archiveDocuments.isPublicFile,
    });
  if (deleted.length === 0) return false;
  await deleteArchiveObjectsBestEffort(env, deleted);
  return true;
}
