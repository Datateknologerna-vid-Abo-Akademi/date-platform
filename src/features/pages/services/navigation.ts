import { and, asc, count, eq, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled, isPublicFeaturePathEnabled } from "@/platform/features";
import { navigationItems } from "../schema";
import { filterNavigationForActor, NavigationInputSchema } from "../validation";

export function listNavigationAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  return createDb(env.DB)
    .select()
    .from(navigationItems)
    .orderBy(
      asc(navigationItems.parentKey),
      asc(navigationItems.sortOrder),
      asc(navigationItems.id),
    );
}

export type NavigationAdminListParams = {
  query?: string;
  audience?: "all" | "everyone" | "signed_in";
  page?: number;
  pageSize?: number;
};

export async function listNavigationAdminPage(
  env: PlatformEnv,
  params: NavigationAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${navigationItems.labelSv}) LIKE ${pattern} OR LOWER(COALESCE(${navigationItems.labelEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${navigationItems.labelFi}, '')) LIKE ${pattern} OR LOWER(${navigationItems.href}) LIKE ${pattern})`,
    );
  }
  if (params.audience === "everyone") {
    conditions.push(eq(navigationItems.membersOnly, false));
  } else if (params.audience === "signed_in") {
    conditions.push(eq(navigationItems.membersOnly, true));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(navigationItems).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const parent = alias(navigationItems, "navigation_parent");
  const rows = await db
    .select({
      id: navigationItems.id,
      legacyId: navigationItems.legacyId,
      parentKey: navigationItems.parentKey,
      parentLabelSv: parent.labelSv,
      labelSv: navigationItems.labelSv,
      labelEn: navigationItems.labelEn,
      labelFi: navigationItems.labelFi,
      href: navigationItems.href,
      sortOrder: navigationItems.sortOrder,
      membersOnly: navigationItems.membersOnly,
    })
    .from(navigationItems)
    .leftJoin(parent, eq(parent.id, navigationItems.parentKey))
    .where(whereClause)
    .orderBy(asc(navigationItems.sortOrder), asc(navigationItems.labelSv))
    .limit(pageSize)
    .offset(offset);
  return { items: rows, totalCount, page, pageSize, totalPages };
}

export async function getNavigationItemAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const rows = await db.select().from(navigationItems).where(eq(navigationItems.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function saveNavigationItem(env: PlatformEnv, rawInput: unknown) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const { id, ...input } = NavigationInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const items = await listNavigationAdmin(env);
  const byId = new Map(items.map((item) => [item.id, item]));
  const visited = new Set(id ? [id] : []);
  for (let cursor = input.parentKey; cursor !== null; ) {
    const parent = byId.get(cursor);
    if (!parent || visited.has(cursor)) {
      return { ok: false as const, reason: "invalid_parent" as const };
    }
    visited.add(cursor);
    cursor = parent.parentKey;
  }
  const values = { ...input, labelEn: input.labelEn || null, labelFi: input.labelFi || null };
  if (id) {
    const result = await db.update(navigationItems).set(values).where(eq(navigationItems.id, id));
    if (!result.meta.changes) return { ok: false as const, reason: "missing" as const };
  } else {
    await db.insert(navigationItems).values({ ...values, id: crypto.randomUUID() });
  }
  await invalidateNavigationCache(env);
  return { ok: true as const };
}

export async function deleteNavigationItem(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const children = alias(navigationItems, "children");
  const result = await db
    .delete(navigationItems)
    .where(
      and(
        eq(navigationItems.id, id),
        notExists(db.select({ id: children.id }).from(children).where(eq(children.parentKey, id))),
      ),
    );
  if (!result.meta.changes)
    return { ok: false as const, reason: "has_children_or_missing" as const };
  await invalidateNavigationCache(env);
  return { ok: true as const };
}

export async function reorderNavigationItems(
  env: PlatformEnv,
  parentKey: string | null,
  orderedIds: string[],
) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const siblings = await db
    .select({ id: navigationItems.id })
    .from(navigationItems)
    .where(
      parentKey === null
        ? isNull(navigationItems.parentKey)
        : eq(navigationItems.parentKey, parentKey),
    )
    .orderBy(asc(navigationItems.sortOrder), asc(navigationItems.id));

  const siblingIds = new Set(siblings.map((row) => row.id));
  const validOrdered = orderedIds.filter((id) => siblingIds.has(id));
  const remaining = siblings.map((row) => row.id).filter((id) => !validOrdered.includes(id));
  const finalOrder = [...validOrdered, ...remaining];
  if (finalOrder.length === 0) return { ok: true as const, count: 0 };

  const chunkSize = 40;
  for (let offset = 0; offset < finalOrder.length; offset += chunkSize) {
    const chunk = finalOrder.slice(offset, offset + chunkSize);
    const statements = chunk.map((itemId, idx) =>
      db
        .update(navigationItems)
        .set({ sortOrder: (offset + idx + 1) * 10 })
        .where(eq(navigationItems.id, itemId)),
    );
    const [first, ...rest] = statements;
    if (first) {
      await db.batch([first, ...rest]);
    }
  }
  await invalidateNavigationCache(env);
  return { ok: true as const, count: finalOrder.length };
}

export async function moveNavigationItem(
  env: PlatformEnv,
  input: {
    itemId: string;
    targetParentKey: string | null;
    orderedIds: string[];
  },
) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const items = await listNavigationAdmin(env);
  const byId = new Map(items.map((item) => [item.id, item]));
  const dragged = byId.get(input.itemId);
  if (!dragged) return { ok: false as const, reason: "missing" as const };

  const visited = new Set<string>([input.itemId]);
  for (let cursor = input.targetParentKey; cursor !== null; ) {
    const parent = byId.get(cursor);
    if (!parent || visited.has(cursor)) {
      return { ok: false as const, reason: "invalid_parent" as const };
    }
    visited.add(cursor);
    cursor = parent.parentKey;
  }

  const targetSiblings = items
    .filter((item) => item.parentKey === input.targetParentKey && item.id !== input.itemId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .map((item) => item.id);

  const validPool = new Set<string>([...targetSiblings, input.itemId]);
  const seenOrdered = new Set<string>();
  const validOrdered: string[] = [];
  for (const id of input.orderedIds) {
    if (validPool.has(id) && !seenOrdered.has(id)) {
      seenOrdered.add(id);
      validOrdered.push(id);
    }
  }
  const remaining = [...targetSiblings, input.itemId].filter((id) => !seenOrdered.has(id));
  const finalOrder = [...validOrdered, ...remaining];

  const db = createDb(env.DB);
  const chunkSize = 40;
  for (let offset = 0; offset < finalOrder.length; offset += chunkSize) {
    const chunk = finalOrder.slice(offset, offset + chunkSize);
    const statements = chunk.map((id, idx) =>
      id === input.itemId
        ? db
            .update(navigationItems)
            .set({ parentKey: input.targetParentKey, sortOrder: (offset + idx + 1) * 10 })
            .where(eq(navigationItems.id, id))
        : db
            .update(navigationItems)
            .set({ sortOrder: (offset + idx + 1) * 10 })
            .where(eq(navigationItems.id, id)),
    );
    const [first, ...rest] = statements;
    if (first) {
      await db.batch([first, ...rest]);
    }
  }

  await invalidateNavigationCache(env);
  return { ok: true as const, count: finalOrder.length };
}

export async function loadNavigationItemsForVisitor(
  env: PlatformEnv,
): Promise<Array<typeof navigationItems.$inferSelect>> {
  if (!getAssociationConfig(env).features.navigation) return [];
  return listNavigationAdmin(env);
}

export function filterPreloadedNavigationForVisitor(
  env: Pick<PlatformEnv, "ASSOCIATION_ID">,
  items: Array<typeof navigationItems.$inferSelect>,
  isAuthenticated: boolean,
) {
  const association = getAssociationConfig(env);
  return filterNavigationForActor(items, {
    isAuthenticated,
    archiveEnabled: association.features.archive,
    exambankEnabled: association.features.exambank,
    isPathEnabled: (href) => {
      if (!href.startsWith("/")) return true;
      const pathname = href.split(/[?#]/, 1)[0] || "/";
      return isPublicFeaturePathEnabled(association, pathname);
    },
  });
}

export async function listNavigationForVisitor(env: PlatformEnv, isAuthenticated: boolean) {
  const items = await loadNavigationItemsForVisitor(env);
  return filterPreloadedNavigationForVisitor(env, items, isAuthenticated);
}

export async function invalidateNavigationCache(env: PlatformEnv): Promise<void> {
  void env;
  await purgePublicCache([PUBLIC_CACHE_TAGS.navigation]);
}
