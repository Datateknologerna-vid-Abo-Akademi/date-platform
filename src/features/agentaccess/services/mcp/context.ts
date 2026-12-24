import { and, count, eq, like, or, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn, AnySQLiteTable, SelectedFields } from "drizzle-orm/sqlite-core";
import type { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  type AgentHandleMappingEntry,
  paginateRows,
  type ResolvedAgentToken,
  recordAgentHandleMappings,
  resolveAgentHandleForToken,
} from "../shared";

export type McpToolOutcome =
  | { kind: "ok"; payload: unknown }
  | { kind: "deny"; reason: string }
  | { kind: "fail"; reason: string };

export interface McpToolContext {
  env: PlatformEnv;
  db: ReturnType<typeof createDb>;
  resolved: ResolvedAgentToken;
  args: Record<string, unknown>;
  limit: number;
  offset: number;
  search: string;
  searchPattern: string | null;
}

export type McpToolHandler = (ctx: McpToolContext) => Promise<McpToolOutcome>;

type ColumnMap = Record<string, AnySQLiteColumn>;
type RowOf<T extends ColumnMap> = {
  [K in keyof T]: T[K]["_"]["notNull"] extends true ? T[K]["_"]["data"] : T[K]["_"]["data"] | null;
};

export function okResult(payload: unknown): McpToolOutcome {
  return { kind: "ok", payload };
}

export function failResult(reason: string): McpToolOutcome {
  return { kind: "fail", reason };
}

export function denyResult(reason: string): McpToolOutcome {
  return { kind: "deny", reason };
}

export function strArg(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === "string" ? v.trim() : "";
}

export function rawStrArg(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === "string" ? v : "";
}

export function optStrArg(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === "string" ? v : undefined;
}

export function optBoolArg(args: Record<string, unknown>, key: string): boolean | undefined {
  const v = args[key];
  return typeof v === "boolean" ? v : undefined;
}

export function optIntArg(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key];
  return typeof v === "number" && Number.isInteger(v) ? v : undefined;
}

export function toIsoOrNull(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function combineWhere(...clauses: Array<SQL | undefined>): SQL | undefined {
  const present = clauses.filter((clause): clause is SQL => clause !== undefined);
  if (present.length === 0) return undefined;
  return present.length === 1 ? present[0] : and(...present);
}

export function searchLike(pattern: string | null, ...cols: AnySQLiteColumn[]): SQL | undefined {
  if (!pattern || cols.length === 0) return undefined;
  return cols.length === 1
    ? like(cols[0] as AnySQLiteColumn, pattern)
    : or(...cols.map((c) => like(c, pattern)));
}

export async function countWhere(
  db: ReturnType<typeof createDb>,
  table: AnySQLiteTable,
  col: AnySQLiteColumn,
  value: string,
): Promise<number> {
  const [row] = await db.select({ total: count() }).from(table).where(eq(col, value));
  return Number(row?.total ?? 0);
}

export function createTableListHandler<TSelect extends ColumnMap, TItem>(config: {
  table: AnySQLiteTable;
  select: TSelect;
  searchCols?: AnySQLiteColumn[];
  extraWhere?: (ctx: McpToolContext) => SQL | undefined;
  orderBy: [SQL, ...SQL[]];
  mapRow: (row: RowOf<TSelect>, ctx: McpToolContext) => TItem | Promise<TItem>;
  afterMap?: (rows: RowOf<TSelect>[], items: TItem[], ctx: McpToolContext) => Promise<void>;
}): McpToolHandler {
  return async (ctx) => {
    const whereClause = combineWhere(
      config.extraWhere?.(ctx),
      config.searchCols ? searchLike(ctx.searchPattern, ...config.searchCols) : undefined,
    );
    const selectFields: SelectedFields = config.select;
    const rows = (await ctx.db
      .select(selectFields)
      .from(config.table)
      .where(whereClause)
      .orderBy(...config.orderBy)
      .limit(ctx.limit + 1)
      .offset(ctx.offset)) as RowOf<TSelect>[];
    const { pageRows, nextCursor } = paginateRows(rows, ctx.limit, ctx.offset);
    const items = await Promise.all(pageRows.map((row) => config.mapRow(row, ctx)));
    if (config.afterMap) {
      await config.afterMap(pageRows, items, ctx);
    }
    return okResult({ count: items.length, items, nextCursor });
  };
}

export function createTableGetHandler<TSelect extends ColumnMap>(config: {
  table: AnySQLiteTable;
  select: TSelect;
  idCol: AnySQLiteColumn;
  secondary?: { arg?: string; col: AnySQLiteColumn };
  missingMessage: string;
  notFoundMessage: string;
  serialize: (row: RowOf<TSelect>, ctx: McpToolContext) => unknown | Promise<unknown>;
}): McpToolHandler {
  return async (ctx) => {
    const id = strArg(ctx.args, "id");
    const secondary = config.secondary ? strArg(ctx.args, config.secondary.arg ?? "slug") : "";
    if (!id && !secondary) return failResult(config.missingMessage);
    const where = id
      ? eq(config.idCol, id)
      : eq((config.secondary as { col: AnySQLiteColumn }).col, secondary);
    const rows = (await ctx.db
      .select(config.select)
      .from(config.table)
      .where(where)
      .limit(1)) as RowOf<TSelect>[];
    const row = rows[0];
    if (!row) return failResult(config.notFoundMessage);
    return okResult(await config.serialize(row, ctx));
  };
}

export function createHandleGetHandler<TSelect extends ColumnMap, TItem>(config: {
  table: AnySQLiteTable;
  select: TSelect;
  idCol: AnySQLiteColumn;
  appLabel: string;
  modelName: string;
  missingMessage: string;
  notFoundMessage: string;
  serialize: (row: RowOf<TSelect>, ctx: McpToolContext) => Promise<TItem>;
  extraHandles?: (row: RowOf<TSelect>, item: TItem) => AgentHandleMappingEntry[];
}): McpToolHandler {
  return async (ctx) => {
    const handle = strArg(ctx.args, "handle");
    if (!handle) return failResult(config.missingMessage);
    const targetId = await resolveAgentHandleForToken(
      ctx.db,
      ctx.resolved.tokenId,
      handle,
      config.appLabel,
      config.modelName,
    );
    if (!targetId) return failResult(config.notFoundMessage);
    const rows = (await ctx.db
      .select(config.select)
      .from(config.table)
      .where(eq(config.idCol, targetId))
      .limit(1)) as RowOf<TSelect>[];
    const row = rows[0];
    if (!row) return failResult(config.notFoundMessage);
    const serialized = await config.serialize(row, ctx);
    const extra = config.extraHandles?.(row, serialized) ?? [];
    if (extra.length > 0) {
      await recordAgentHandleMappings(ctx.env, ctx.resolved, extra);
    }
    return okResult(serialized);
  };
}

export function createDeleteByIdHandler(
  deleteFn: (env: PlatformEnv, id: string) => Promise<boolean>,
  missingMessage: string,
  notFoundMessage: string,
): McpToolHandler {
  return async ({ env, args }) => {
    const id = strArg(args, "id");
    if (!id) return failResult(missingMessage);
    const deleted = await deleteFn(env, id);
    if (!deleted) return failResult(notFoundMessage);
    return okResult({ deleted: true, id });
  };
}
