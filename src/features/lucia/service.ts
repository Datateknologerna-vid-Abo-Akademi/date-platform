import { and, asc, count, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { deleteMediaObject, isSafeStorageKey } from "@/platform/storage";
import { luciaCandidates } from "./schema";
import { isReservedLuciaSlug } from "./validation";

function hasB2Credentials(env: PlatformEnv): boolean {
  return Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
}

const LUCIA_PUBLIC_IMAGE_PREFIX = "editor/lucia-";

function extractLuciaPublicStorageKey(
  env: PlatformEnv,
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("/")) {
    return isSafeStorageKey(trimmed, LUCIA_PUBLIC_IMAGE_PREFIX) ? trimmed : null;
  }
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const publicPrefix = env.B2_PUBLIC_PREFIX.replace(/^\/+|\/+$/g, "");
    const customDomain = (env.B2_PUBLIC_CUSTOM_DOMAIN ?? "").replace(/^\/+|\/+$/g, "");
    let candidatePath: string | null = null;
    if (customDomain && parsed.protocol === "https:" && parsed.host === customDomain) {
      candidatePath = parsed.pathname.replace(/^\/+/, "");
    } else if (env.B2_ENDPOINT_URL && env.B2_PUBLIC_BUCKET) {
      const endpoint = new URL(env.B2_ENDPOINT_URL);
      const bucketPrefix = `/${encodeURIComponent(env.B2_PUBLIC_BUCKET)}/`;
      if (parsed.origin === endpoint.origin && parsed.pathname.startsWith(bucketPrefix)) {
        candidatePath = parsed.pathname.slice(bucketPrefix.length);
      }
    }
    if (!candidatePath) return null;
    const decoded = candidatePath
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    const stripped =
      publicPrefix && decoded.startsWith(`${publicPrefix}/`)
        ? decoded.slice(publicPrefix.length + 1)
        : decoded;
    return isSafeStorageKey(stripped, LUCIA_PUBLIC_IMAGE_PREFIX) ? stripped : null;
  } catch {
    return null;
  }
}

async function deleteLuciaImageBestEffort(
  env: PlatformEnv,
  imgUrl: string | null | undefined,
): Promise<void> {
  if (!hasB2Credentials(env)) return;
  const key = extractLuciaPublicStorageKey(env, imgUrl);
  if (!key || !isSafeStorageKey(key, LUCIA_PUBLIC_IMAGE_PREFIX)) return;
  try {
    await deleteMediaObject(env, "public", key);
  } catch (error) {
    console.error("Failed to delete Lucia candidate storage object", {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function listPublishedLuciaCandidates(env: PlatformEnv, now = new Date()) {
  const association = getAssociationConfig(env);
  if (!association.features.lucia) {
    return null;
  }
  const db = createDb(env.DB);
  return db
    .select()
    .from(luciaCandidates)
    .where(and(isNotNull(luciaCandidates.publishedAt), lte(luciaCandidates.publishedAt, now)))
    .orderBy(asc(luciaCandidates.createdAt), asc(luciaCandidates.legacyId), asc(luciaCandidates.id))
    .limit(100);
}

export async function getPublishedLuciaCandidateBySlug(
  env: PlatformEnv,
  slug: string,
  now = new Date(),
) {
  const association = getAssociationConfig(env);
  if (!association.features.lucia) {
    return null;
  }
  const db = createDb(env.DB);
  const candidate = await db.query.luciaCandidates.findFirst({
    where: and(
      eq(luciaCandidates.slug, slug),
      isNotNull(luciaCandidates.publishedAt),
      lte(luciaCandidates.publishedAt, now),
    ),
  });
  return candidate ?? null;
}

export type LuciaCandidatesAdminListParams = {
  query?: string;
  status?: "all" | "published" | "scheduled" | "draft";
  page?: number;
  pageSize?: number;
};

export async function listLuciaCandidatesAdminPage(
  env: PlatformEnv,
  params: LuciaCandidatesAdminListParams = {},
) {
  const db = createDb(env.DB);
  const nowMs = Date.now();
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${luciaCandidates.slug}) LIKE ${pattern} OR LOWER(${luciaCandidates.title}) LIKE ${pattern})`,
    );
  }
  if (params.status === "published") {
    conditions.push(
      sql`${luciaCandidates.publishedAt} IS NOT NULL AND ${luciaCandidates.publishedAt} <= ${nowMs}`,
    );
  } else if (params.status === "scheduled") {
    conditions.push(
      sql`${luciaCandidates.publishedAt} IS NOT NULL AND ${luciaCandidates.publishedAt} > ${nowMs}`,
    );
  } else if (params.status === "draft") {
    conditions.push(isNull(luciaCandidates.publishedAt));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const buildRowsQuery = (limit: number, offset: number) =>
    db
      .select()
      .from(luciaCandidates)
      .where(whereClause)
      .orderBy(
        desc(luciaCandidates.createdAt),
        asc(luciaCandidates.title),
        asc(luciaCandidates.legacyId),
        asc(luciaCandidates.id),
      )
      .limit(limit)
      .offset(offset);

  return runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db.select({ total: count() }).from(luciaCandidates).where(whereClause),
        buildRowsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildRowsQuery(limit, offset),
  });
}

export async function getLuciaCandidateAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const candidate = await db.query.luciaCandidates.findFirst({
    where: eq(luciaCandidates.id, id),
  });
  return candidate ?? null;
}

export async function listLuciaCandidatesAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  return db
    .select()
    .from(luciaCandidates)
    .orderBy(
      desc(luciaCandidates.createdAt),
      asc(luciaCandidates.title),
      asc(luciaCandidates.legacyId),
      asc(luciaCandidates.id),
    )
    .limit(100);
}

export async function saveLuciaCandidate(
  env: PlatformEnv,
  input: {
    id?: string;
    slug: string;
    title: string;
    content: string;
    imgUrl: string;
    pollUrl: string;
    published: boolean;
    publishedAt?: Date | null;
  },
): Promise<
  { ok: true; id: string } | { ok: false; code: "not_found" | "duplicate_slug" | "reserved_slug" }
> {
  const db = createDb(env.DB);
  const slug = input.slug.trim().toLowerCase();
  if (isReservedLuciaSlug(slug)) {
    return { ok: false, code: "reserved_slug" };
  }

  const now = new Date();
  if (input.id) {
    const existing = await db
      .select({ publishedAt: luciaCandidates.publishedAt })
      .from(luciaCandidates)
      .where(eq(luciaCandidates.id, input.id))
      .limit(1);
    if (!existing[0]) return { ok: false, code: "not_found" };

    const resolvedPublishedAt =
      input.publishedAt !== undefined
        ? input.publishedAt
        : input.published
          ? (existing[0].publishedAt ?? now)
          : null;

    try {
      const updated = await db
        .update(luciaCandidates)
        .set({
          slug,
          title: input.title.trim(),
          content: input.content.trim(),
          imgUrl: input.imgUrl.trim(),
          pollUrl: input.pollUrl.trim(),
          publishedAt: resolvedPublishedAt,
        })
        .where(eq(luciaCandidates.id, input.id))
        .returning({ id: luciaCandidates.id });
      return updated[0] ? { ok: true, id: updated[0].id } : { ok: false, code: "not_found" };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false, code: "duplicate_slug" };
      }
      throw error;
    }
  }

  const id = crypto.randomUUID();
  const resolvedPublishedAt =
    input.publishedAt !== undefined ? input.publishedAt : input.published ? now : null;
  try {
    await db.insert(luciaCandidates).values({
      id,
      slug,
      title: input.title.trim(),
      content: input.content.trim(),
      imgUrl: input.imgUrl.trim(),
      pollUrl: input.pollUrl.trim(),
      publishedAt: resolvedPublishedAt,
      createdAt: now,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug" };
    }
    throw error;
  }
  return { ok: true, id };
}

export async function deleteLuciaCandidate(env: PlatformEnv, id: string): Promise<boolean> {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(luciaCandidates)
    .where(eq(luciaCandidates.id, id))
    .returning({ id: luciaCandidates.id, imgUrl: luciaCandidates.imgUrl });
  if (deleted.length > 0) {
    await deleteLuciaImageBestEffort(env, deleted[0]?.imgUrl);
  }
  return deleted.length > 0;
}
