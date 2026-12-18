import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { getCurrentActor, requireAnyPermission, requirePermission } from "@/platform/auth/session";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { canAccessArchive, hasPermission } from "@/platform/permissions";
import { isSafeStorageKey } from "@/platform/storage";
import {
  addArchiveDocument,
  createArchiveCollection,
  deleteArchiveCollection,
  deleteArchiveDocument,
  getArchiveCollectionAdmin,
  getArchiveCollectionBySlug,
  listArchiveCollections,
  listArchiveCollectionsAdminPage,
  listArchiveDocuments,
  listArchiveDocumentsAdminPage,
  updateArchiveCollection,
  updateArchiveDocumentAdmin,
} from "./service";
import { documentSearchSchema, isSafeArchiveSlug } from "./validation";

export const listArchiveCollectionsFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => documentSearchSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const association = getAssociationConfig(env);
    if (!association.features.archive) return null;
    const current = await getCurrentActor(env, getRequestHeaders());
    const actor = current?.actor ?? null;
    if (!actor || !canAccessArchive(actor, association))
      return { allowed: false as const, authenticated: Boolean(actor) };
    const [collections, listing] = await Promise.all([
      listArchiveCollections(env, actor),
      listArchiveDocuments(env, actor, data),
    ]);
    if (!listing) return null;
    return {
      allowed: true as const,
      collections,
      ...listing,
      canUpload:
        hasPermission(actor, "archive.document.add") &&
        hasPermission(actor, "archive.collection.view"),
    };
  });

export const getArchiveCollectionFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    if (!getAssociationConfig(env).features.archive) return null;
    if (!current) return { login: true as const };
    const detail = await getArchiveCollectionBySlug(env, slug, current.actor);
    return detail ? { login: false as const, ...detail } : null;
  });

const ArchiveCollectionAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  type: z.enum(["all", "documents", "public_files"]).optional(),
  freshmen: z.enum(["all", "hidden", "visible"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listArchiveCollectionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => ArchiveCollectionAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.collection.view");
    return listArchiveCollectionsAdminPage(env, data);
  });

export const getArchiveCollectionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.collection.view");
    return getArchiveCollectionAdmin(env, data.id);
  });

const ArchiveDocumentAdminListSchema = z.object({
  collectionId: z.string().min(1),
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listArchiveDocumentsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => ArchiveDocumentAdminListSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.document.view");
    return listArchiveDocumentsAdminPage(env, data.collectionId, {
      query: data.query,
      page: data.page,
      pageSize: data.pageSize,
    });
  });

const SafeArchiveSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((val) => isSafeArchiveSlug(val), { message: "Invalid slug." });

export const createArchiveCollectionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        slug: SafeArchiveSlugSchema,
        titleSv: z.string().trim().min(1).max(200),
        titleEn: z.string().trim().max(200).optional(),
        titleFi: z.string().trim().max(200).optional(),
        collectionType: z.enum(["documents", "public_files"]).default("documents"),
        hideForGulis: z.boolean().default(false),
        publishImmediately: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.collection.add");
    return createArchiveCollection(env, data);
  });

export const updateArchiveCollectionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        slug: SafeArchiveSlugSchema.optional(),
        titleSv: z.string().trim().min(1).max(200).optional(),
        titleEn: z.string().trim().max(200).optional(),
        titleFi: z.string().trim().max(200).optional(),
        collectionType: z.enum(["documents", "public_files"]).optional(),
        hideForGulis: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.collection.change");
    const { id, ...patch } = data;
    if (patch.collectionType !== undefined) {
      const existing = await getArchiveCollectionAdmin(env, id);
      if (
        existing &&
        existing.collectionType !== patch.collectionType &&
        existing.documentCount > 0
      ) {
        return { ok: false as const, code: "collection_not_empty" as const };
      }
    }
    return updateArchiveCollection(env, id, patch);
  });

export const deleteArchiveCollectionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.collection.delete");
    const ok = await deleteArchiveCollection(env, data.id);
    return { ok };
  });

export const addArchiveDocumentFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        collectionId: z.string().min(1),
        title: z.string().trim().min(1).max(250),
        storageKey: z
          .string()
          .trim()
          .refine((val) => isSafeStorageKey(val, "archive/"), {
            message: "Invalid archive storage key.",
          }),
        isPublicFile: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.document.add");
    return addArchiveDocument(env, {
      collectionId: data.collectionId,
      title: data.title,
      storageKey: data.storageKey,
    });
  });

export const updateArchiveDocumentAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        documentId: z.string().min(1),
        title: z.string().trim().min(1).max(250),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "archive.document.add",
      "archive.collection.change",
    ]);
    return updateArchiveDocumentAdmin(env, data.documentId, { title: data.title });
  });

export const deleteArchiveDocumentFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ documentId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "archive.document.delete");
    const deleted = await deleteArchiveDocument(env, data.documentId);
    return deleted ? { ok: true as const } : { ok: false as const };
  });
