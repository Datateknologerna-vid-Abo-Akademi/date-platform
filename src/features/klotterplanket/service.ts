import { and, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { klotterPosts } from "./schema";

export const MAX_KLOTTER_POSTS = 100;

export const KlotterPostInputSchema = z.object({
  pseudonym: z.string().trim().min(1).max(50),
  content: z.string().trim().min(1).max(1000),
  turnstileToken: z.string().optional(),
});

export type KlotterPostInput = z.infer<typeof KlotterPostInputSchema>;

export async function listKlotterPosts(env: PlatformEnv) {
  const association = getAssociationConfig(env);
  if (!association.features.klotterplanket) {
    return null;
  }
  const db = createDb(env.DB);
  return db
    .select()
    .from(klotterPosts)
    .orderBy(desc(klotterPosts.createdAt))
    .limit(MAX_KLOTTER_POSTS);
}

export async function createKlotterPostValidated(env: PlatformEnv, input: KlotterPostInput) {
  const association = getAssociationConfig(env);
  if (!association.features.klotterplanket) {
    return { ok: false as const, code: "klotterplanket_disabled" as const };
  }
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  await db.insert(klotterPosts).values({
    id,
    pseudonym: input.pseudonym,
    content: input.content,
    createdAt: new Date(),
  });
  return { ok: true as const, id };
}

export async function createKlotterPost(env: PlatformEnv, rawInput: unknown) {
  const association = getAssociationConfig(env);
  if (!association.features.klotterplanket) {
    return { ok: false as const, code: "klotterplanket_disabled" as const };
  }
  const input = KlotterPostInputSchema.parse(rawInput);
  return createKlotterPostValidated(env, input);
}

export type KlotterPostsAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listKlotterPostsAdminPage(
  env: PlatformEnv,
  params: KlotterPostsAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${klotterPosts.pseudonym}) LIKE ${pattern} OR LOWER(${klotterPosts.content}) LIKE ${pattern})`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(klotterPosts).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items = await db
    .select()
    .from(klotterPosts)
    .where(whereClause)
    .orderBy(desc(klotterPosts.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function getKlotterPostAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const rows = await db.select().from(klotterPosts).where(eq(klotterPosts.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function listKlotterPostsAdmin(env: PlatformEnv, limit = 200) {
  const db = createDb(env.DB);
  return db.select().from(klotterPosts).orderBy(desc(klotterPosts.createdAt)).limit(limit);
}

export async function updateKlotterPost(
  env: PlatformEnv,
  id: string,
  input: { pseudonym: string; content: string },
): Promise<boolean> {
  const parsed = KlotterPostInputSchema.pick({ pseudonym: true, content: true }).parse(input);
  const db = createDb(env.DB);
  const updated = await db
    .update(klotterPosts)
    .set({ pseudonym: parsed.pseudonym, content: parsed.content })
    .where(eq(klotterPosts.id, id))
    .returning({ id: klotterPosts.id });
  return updated.length > 0;
}

export async function deleteKlotterPost(env: PlatformEnv, id: string): Promise<boolean> {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(klotterPosts)
    .where(eq(klotterPosts.id, id))
    .returning({ id: klotterPosts.id });
  return deleted.length > 0;
}
