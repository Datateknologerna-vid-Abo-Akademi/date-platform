import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { getCurrentActor, requireAnyPermission, requirePermission } from "@/platform/auth/session";
import { PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { signAccessGrantToken, verifyAccessGrantToken } from "@/platform/security/grants";
import {
  addPublicationAdmin,
  createPublicationCollectionAdmin,
  deletePublicationAdmin,
  deletePublicationCollectionAdmin,
  findLegacyIssueCollection,
  getPublicationCollectionAdmin,
  getPublicationCollectionDetail,
  isPublicationIssueLoginRequired,
  listPublicationCollectionsAdminPage,
  listPublicationMembershipTypesAdmin,
  listPublicationsInCollectionAdminPage,
  listVisiblePublicationCollections,
  type PublicPublicationItem,
  publicationCookieNameForSlug,
  updatePublicationAdmin,
  updatePublicationCollectionAdmin,
  verifyPublicationCollectionPassword,
} from "./service";
import {
  isSafePublicationCoverKey,
  isSafePublicationFileKey,
  isSafePublicationSlug,
} from "./validation";

const GRANT_TTL_SECONDS = 60 * 60;

async function readPublicationGrant(
  env: ReturnType<typeof getEnv>,
  slug: string,
): Promise<string | null> {
  const token = getCookie(publicationCookieNameForSlug(slug));
  return verifyAccessGrantToken(env, token, {
    scope: "publication",
    resource: slug,
  });
}

export const listPublicationCollectionsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  assertFeatureEnabled(getAssociationConfig(env), "publications");
  const headers = getRequestHeaders();
  const current = await getCurrentActor(env, headers).catch(() => null);
  const collections = await listVisiblePublicationCollections(env, current?.actor ?? null);
  cachePublicServerFnResponse({
    ttlSeconds: 60,
    staleWhileRevalidateSeconds: 300,
    tags: [PUBLIC_CACHE_TAGS.publications],
  });
  return collections;
});

export const getPublicationCollectionFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z.object({ slug: z.string().min(1), issue: z.string().optional() }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "publications");
    const { slug, issue } = data;
    const [current, grant] = await Promise.all([
      getCurrentActor(env, getRequestHeaders()).catch(() => null),
      readPublicationGrant(env, slug),
    ]);
    const actor = current?.actor ?? null;
    const detail = await getPublicationCollectionDetail(env, slug, actor, grant);
    if (!issue && detail.status === "not_found" && !detail.collectionExists) {
      const legacy = await findLegacyIssueCollection(env, slug, { skipCollectionCheck: true });
      if (legacy) {
        cachePublicServerFnResponse({
          ttlSeconds: 60,
          staleWhileRevalidateSeconds: 300,
          tags: [PUBLIC_CACHE_TAGS.publications],
        });
        return {
          slug: legacy,
          issue: slug,
          detail: {
            status: "redirect" as const,
            collection: null,
            items: [] as PublicPublicationItem[],
            passwordTitle: null,
          },
        };
      }
    }
    let resolvedDetail:
      | Awaited<ReturnType<typeof getPublicationCollectionDetail>>
      | {
          status: "login_required" | "not_found";
          collection: null;
          items: PublicPublicationItem[];
          passwordTitle: null;
        } = detail;
    if (issue && detail.status === "ok" && !detail.items.some((item) => item.slug === issue)) {
      const requiresLogin = !actor?.isActive
        ? await isPublicationIssueLoginRequired(env, detail.collection.id, issue)
        : false;
      resolvedDetail = {
        status: requiresLogin ? "login_required" : "not_found",
        collection: null,
        items: [],
        passwordTitle: null,
      };
    }
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.publications],
    });
    return { slug, issue, detail: resolvedDetail };
  });

export const unlockPublicationCollectionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        slug: z.string().trim().min(1).max(100),
        password: z.string().min(1).max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.publications) {
      return { ok: false as const, code: "not_found" as const };
    }
    const headers = getRequestHeaders();
    const clientKey =
      headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for") ?? "unknown";
    const result = await verifyPublicationCollectionPassword(
      env,
      data.slug,
      data.password,
      clientKey,
    );
    if (!result.ok) {
      return result;
    }

    const token = await signAccessGrantToken(env, {
      scope: "publication",
      resource: data.slug,
      passwordHash: result.passwordHash,
      ttlSeconds: GRANT_TTL_SECONDS,
    });
    setCookie(publicationCookieNameForSlug(data.slug), token, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: GRANT_TTL_SECONDS,
    });
    return { ok: true as const };
  });

const AccessModeSchema = z.enum(["public", "login", "membership_types", "password", "hidden"]);

const PublicationCollectionAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  access: z.enum(["all", "public", "login", "membership_types", "password", "hidden"]).optional(),
  active: z.enum(["all", "active", "inactive"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listPublicationCollectionsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => PublicationCollectionAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.collection.view");
    return listPublicationCollectionsAdminPage(env, data);
  });

export const getPublicationCollectionAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        includeMembershipTypes: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.collection.view");
    return getPublicationCollectionAdmin(env, data.id, {
      includeMembershipTypes: data.includeMembershipTypes,
    });
  });

export const listPublicationMembershipTypesAdminFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "publications.collection.view",
      "publications.collection.add",
    ]);
    return listPublicationMembershipTypesAdmin(env);
  },
);

const PublicationIssueAdminListSchema = z.object({
  collectionId: z.string().min(1),
  query: z.string().trim().max(200).optional(),
  visibility: z.enum(["all", "public", "hidden"]).optional(),
  login: z.enum(["all", "required", "not_required"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listPublicationsInCollectionAdminPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => PublicationIssueAdminListSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.file.view");
    return listPublicationsInCollectionAdminPage(env, data.collectionId, {
      query: data.query,
      visibility: data.visibility,
      login: data.login,
      page: data.page,
      pageSize: data.pageSize,
    });
  });

const SafePublicationSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((val) => isSafePublicationSlug(val), { message: "Invalid slug." });

const SafeHttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((val) => /^https?:\/\//i.test(val), { message: "URL must use http:// or https://." });

const SafeOptionalPublicationFileKeySchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => val.length === 0 || isSafePublicationFileKey(val), {
    message: "Invalid publication file storage key.",
  })
  .nullable()
  .optional();

const SafeOptionalPublicationCoverKeySchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => val.length === 0 || isSafePublicationCoverKey(val), {
    message: "Invalid publication cover image key.",
  })
  .nullable()
  .optional();

export const createPublicationCollectionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        slug: SafePublicationSlugSchema,
        titleSv: z.string().trim().min(1).max(200),
        titleEn: z.string().trim().max(200).optional(),
        titleFi: z.string().trim().max(200).optional(),
        description: z.string().trim().optional(),
        coverImageKey: SafeOptionalPublicationCoverKeySchema,
        accessMode: AccessModeSchema.default("public"),
        isActive: z.boolean().default(true),
        password: z.string().max(200).nullable().optional(),
        sortOrder: z.number().int().min(0).max(10_000).default(0),
        allowedMembershipTypeIds: z.array(z.string().min(1)).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.collection.add");
    return createPublicationCollectionAdmin(env, data);
  });

export const updatePublicationCollectionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        titleSv: z.string().trim().min(1).max(200).optional(),
        titleEn: z.string().trim().max(200).optional(),
        titleFi: z.string().trim().max(200).optional(),
        description: z.string().trim().optional(),
        coverImageKey: SafeOptionalPublicationCoverKeySchema,
        accessMode: AccessModeSchema.optional(),
        isActive: z.boolean().optional(),
        password: z.string().max(200).nullable().optional(),
        sortOrder: z.number().int().min(0).max(10_000).optional(),
        allowedMembershipTypeIds: z.array(z.string().min(1)).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.collection.change");
    const { id, ...patch } = data;
    return updatePublicationCollectionAdmin(env, id, patch);
  });

export const deletePublicationCollectionAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.collection.delete");
    return deletePublicationCollectionAdmin(env, data.id);
  });

export const addPublicationAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        collectionId: z.string().min(1),
        slug: SafePublicationSlugSchema,
        titleSv: z.string().trim().min(1).max(200),
        titleEn: z.string().trim().max(200).optional(),
        titleFi: z.string().trim().max(200).optional(),
        description: z.string().trim().optional(),
        storageKey: SafeOptionalPublicationFileKeySchema,
        redirectUrl: SafeHttpUrlSchema.nullable().optional(),
        coverImageKey: SafeOptionalPublicationCoverKeySchema,
        isPublic: z.boolean().default(true),
        requiresLogin: z.boolean().default(false),
        publishedAt: z.string().datetime().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.file.add");
    return addPublicationAdmin(env, {
      ...data,
      publishedAt: data.publishedAt ? new Date(data.publishedAt) : undefined,
    });
  });

export const updatePublicationAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        titleSv: z.string().trim().min(1).max(200).optional(),
        titleEn: z.string().trim().max(200).nullable().optional(),
        titleFi: z.string().trim().max(200).nullable().optional(),
        description: z.string().trim().optional(),
        storageKey: SafeOptionalPublicationFileKeySchema,
        redirectUrl: SafeHttpUrlSchema.nullable().optional(),
        coverImageKey: SafeOptionalPublicationCoverKeySchema,
        isPublic: z.boolean().optional(),
        requiresLogin: z.boolean().optional(),
        publishedAt: z.string().datetime().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.file.change");
    const { id, publishedAt, ...patch } = data;
    return updatePublicationAdmin(env, id, {
      ...patch,
      ...(publishedAt ? { publishedAt: new Date(publishedAt) } : {}),
    });
  });

export const deletePublicationAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "publications.file.delete");
    return deletePublicationAdmin(env, data.id);
  });
