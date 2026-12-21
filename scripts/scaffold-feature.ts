#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "..");

const VALID_GROUPS = new Set(["Workspace", "Content", "Community", "Finance", "Settings"]);
const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
const RESOURCE_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;

export interface ScaffoldOptions {
  name: string;
  title?: string;
  resource?: string;
  group?: string;
  dryRun?: boolean;
  force?: boolean;
  outDir?: string;
  help?: boolean;
}

export function toCamelCase(slug: string): string {
  return slug.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

export function toPascalCase(slug: string): string {
  const camel = toCamelCase(slug);
  return camel.charAt(0).toUpperCase() + camel.slice(1);
}

export function toSnakeCase(slug: string): string {
  return slug.replace(/-/g, "_");
}

function defaultTitle(slug: string): string {
  return slug
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function defaultResource(slug: string): string {
  const snake = toSnakeCase(slug);
  if (snake.endsWith("ies") && snake.length > 4) {
    return `${snake.slice(0, -3)}y`;
  }
  if (snake.endsWith("s") && snake.length > 3) {
    return snake.slice(0, -1);
  }
  return "item";
}

export function parseScaffoldArgs(argv: readonly string[]): ScaffoldOptions {
  const options: ScaffoldOptions = {
    name: "",
    title: "",
    resource: "",
    group: "Content",
    dryRun: false,
    force: false,
    outDir: DEFAULT_ROOT,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--") continue;
    if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--force") {
      options.force = true;
    } else if (arg === "--name" && next) {
      options.name = next.trim();
      i += 1;
    } else if (arg === "--title" && next) {
      options.title = next.trim();
      i += 1;
    } else if (arg === "--resource" && next) {
      options.resource = next.trim();
      i += 1;
    } else if (arg === "--group" && next) {
      options.group = next.trim();
      i += 1;
    } else if (arg === "--out-dir" && next) {
      options.outDir = path.resolve(next);
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  return options;
}

export function buildFeatureTemplates(input: ScaffoldOptions): {
  files: Map<string, string>;
  wiringChecklist: string;
} {
  const slug = input.name;
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(
      `Invalid feature name "${slug}". Use a lowercase slug matching ${SLUG_PATTERN}.`,
    );
  }
  const resource = input.resource || defaultResource(slug);
  if (!RESOURCE_PATTERN.test(resource)) {
    throw new Error(
      `Invalid resource name "${resource}". Use lowercase letters, digits, or underscores.`,
    );
  }
  const group = input.group || "Content";
  if (!VALID_GROUPS.has(group)) {
    throw new Error(
      `Invalid admin nav group "${group}". Choose one of: ${[...VALID_GROUPS].join(", ")}.`,
    );
  }

  const title = input.title || defaultTitle(slug);
  const camel = toCamelCase(slug);
  const pascal = toPascalCase(slug);
  const snake = toSnakeCase(slug);
  const tableVar = `${camel}Items`;
  const tableSql = `${snake}_items`;
  const permPrefix = `${snake}.${resource}`;
  const viewPerm = `${permPrefix}.view`;
  const addPerm = `${permPrefix}.add`;
  const changePerm = `${permPrefix}.change`;
  const deletePerm = `${permPrefix}.delete`;

  const files = new Map<string, string>();

  files.set(
    `src/features/${slug}/schema.ts`,
    `import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const ${tableVar} = sqliteTable(
  "${tableSql}",
  {
    id: text("id").primaryKey(),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en").notNull().default(""),
    titleFi: text("title_fi").notNull().default(""),
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_${tableSql}_created_at").on(table.createdAt)],
);

export type ${pascal}ItemRecord = typeof ${tableVar}.$inferSelect;
`,
  );

  files.set(
    `src/features/${slug}/validation.ts`,
    `import { z } from "zod";

export const ${pascal}CreateInputSchema = z.object({
  titleSv: z.string().trim().min(1, "Swedish title is required.").max(200),
  titleEn: z.string().trim().max(200).optional().default(""),
  titleFi: z.string().trim().max(200).optional().default(""),
  published: z.boolean().optional().default(false),
});

export const ${pascal}UpdateInputSchema = ${pascal}CreateInputSchema.extend({
  id: z.string().trim().min(1).max(100),
});

export const ${pascal}AdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "published", "draft"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export type ${pascal}CreateInput = z.infer<typeof ${pascal}CreateInputSchema>;
export type ${pascal}UpdateInput = z.infer<typeof ${pascal}UpdateInputSchema>;
export type ${pascal}AdminListInput = z.infer<typeof ${pascal}AdminListSchema>;
`,
  );

  files.set(
    `src/features/${slug}/service.ts`,
    `import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { type ${pascal}ItemRecord, ${tableVar} } from "./schema";
import type {
  ${pascal}AdminListInput,
  ${pascal}CreateInput,
  ${pascal}UpdateInput,
} from "./validation";

export interface ${pascal}AdminPage {
  items: ${pascal}ItemRecord[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function list${pascal}AdminPage(
  env: PlatformEnv,
  input: ${pascal}AdminListInput = {},
): Promise<${pascal}AdminPage> {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(input.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(input.page ?? 1, 1);

  const conditions = [];
  if (input.status === "published") {
    conditions.push(eq(${tableVar}.published, true));
  } else if (input.status === "draft") {
    conditions.push(eq(${tableVar}.published, false));
  }
  const query = input.query?.trim();
  if (query) {
    const pattern = \`%\${query}%\`;
    conditions.push(
      or(
        like(${tableVar}.titleSv, pattern),
        like(${tableVar}.titleEn, pattern),
        like(${tableVar}.titleFi, pattern),
      ),
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db
    .select({ count: sql<number>\`count(*)\` })
    .from(${tableVar})
    .where(whereClause);
  const totalCount = Number(countRow?.count ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);

  const items = await db
    .select()
    .from(${tableVar})
    .where(whereClause)
    .orderBy(desc(${tableVar}.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { items, page, pageSize, totalCount, totalPages };
}

export async function get${pascal}Admin(
  env: PlatformEnv,
  id: string,
): Promise<${pascal}ItemRecord | null> {
  const db = createDb(env.DB);
  const rows = await db.select().from(${tableVar}).where(eq(${tableVar}.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function create${pascal}Item(
  env: PlatformEnv,
  input: ${pascal}CreateInput,
): Promise<${pascal}ItemRecord> {
  const db = createDb(env.DB);
  const now = new Date();
  const record: ${pascal}ItemRecord = {
    id: crypto.randomUUID(),
    titleSv: input.titleSv,
    titleEn: input.titleEn,
    titleFi: input.titleFi,
    published: input.published,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(${tableVar}).values(record);
  return record;
}

export async function update${pascal}Item(
  env: PlatformEnv,
  input: ${pascal}UpdateInput,
): Promise<${pascal}ItemRecord | null> {
  const db = createDb(env.DB);
  const now = new Date();
  const updated = await db
    .update(${tableVar})
    .set({
      titleSv: input.titleSv,
      titleEn: input.titleEn,
      titleFi: input.titleFi,
      published: input.published,
      updatedAt: now,
    })
    .where(eq(${tableVar}.id, input.id))
    .returning();
  return updated[0] ?? null;
}

export async function delete${pascal}Item(env: PlatformEnv, id: string): Promise<boolean> {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(${tableVar})
    .where(eq(${tableVar}.id, id))
    .returning({ id: ${tableVar}.id });
  return deleted.length > 0;
}
`,
  );

  files.set(
    `src/features/${slug}/server-fns.ts`,
    `import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { requirePermission } from "@/platform/auth/session";
import { getEnv } from "@/platform/env";
import {
  create${pascal}Item,
  delete${pascal}Item,
  get${pascal}Admin,
  list${pascal}AdminPage,
  update${pascal}Item,
} from "./service";
import {
  ${pascal}AdminListSchema,
  ${pascal}CreateInputSchema,
  ${pascal}UpdateInputSchema,
} from "./validation";

export const list${pascal}AdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => ${pascal}AdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "${viewPerm}");
    return list${pascal}AdminPage(env, data);
  });

export const get${pascal}AdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "${viewPerm}");
    return get${pascal}Admin(env, data.id);
  });

export const create${pascal}ItemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => ${pascal}CreateInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "${addPerm}");
    return create${pascal}Item(env, data);
  });

export const update${pascal}ItemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => ${pascal}UpdateInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "${changePerm}");
    return update${pascal}Item(env, data);
  });

export const delete${pascal}ItemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "${deletePerm}");
    const deleted = await delete${pascal}Item(env, data.id);
    return deleted ? { ok: true as const } : { ok: false as const };
  });
`,
  );

  files.set(
    `src/features/${slug}/admin/${pascal}Fields.tsx`,
    `import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

export interface ${pascal}Draft {
  titleSv: string;
  titleEn: string;
  titleFi: string;
  published: boolean;
}

export function ${pascal}Fields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  idPrefix,
}: {
  value: ${pascal}Draft;
  onChange: (patch: Partial<${pascal}Draft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  idPrefix: string;
}) {
  const titleKey =
    activeLanguage === "sv" ? "titleSv" : activeLanguage === "en" ? "titleEn" : "titleFi";

  return (
    <div className="space-y-4">
      <LanguageTabs
        value={activeLanguage}
        onChange={onLanguageChange}
        filled={{
          sv: Boolean(value.titleSv.trim()),
          en: Boolean(value.titleEn.trim()),
          fi: Boolean(value.titleFi.trim()),
        }}
      />

      <label className="admin-label" htmlFor={\`\${idPrefix}-title-\${activeLanguage}\`}>
        {translateAdminPhrase("Title")} ({activeLanguage.toUpperCase()})
        <Input
          id={\`\${idPrefix}-title-\${activeLanguage}\`}
          value={value[titleKey]}
          onChange={(event) => onChange({ [titleKey]: event.target.value })}
          required={activeLanguage === "sv"}
        />
      </label>

      <label className="flex items-center gap-2 text-sm text-stone-700">
        <input
          type="checkbox"
          checked={value.published}
          onChange={(event) => onChange({ published: event.target.checked })}
        />
        <span>{translateAdminPhrase("Published")}</span>
      </label>
    </div>
  );
}
`,
  );

  files.set(
    `src/routes/admin/${slug}.tsx`,
    `import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/${slug}")({
  component: Admin${pascal}Layout,
});

function Admin${pascal}Layout() {
  return <Outlet />;
}
`,
  );

  files.set(
    `src/routes/admin/${slug}.index.tsx`,
    `import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FileText, Plus, Search } from "lucide-react";
import * as React from "react";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { list${pascal}AdminPageFn } from "@/features/${slug}/server-fns";

type ${pascal}ListSearch = {
  q?: string;
  status?: "published" | "draft";
  page?: number;
};

export const Route = createFileRoute("/admin/${slug}/")({
  validateSearch: (search: Record<string, unknown>): ${pascal}ListSearch => {
    const out: ${pascal}ListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "published" || search.status === "draft") out.status = search.status;
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    status: search.status ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("${viewPerm}")) return null;
    const directory = await list${pascal}AdminPageFn({ data: { ...deps, pageSize: 25 } });
    return {
      directory,
      canAdd: permissions.has("${addPerm}"),
    };
  },
  component: Admin${pascal}ListPage,
});

function Admin${pascal}ListPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { updateSearch, clearFilters } = useAdminListSearch<${pascal}ListSearch>(navigate);
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">You do not have permission to view ${title.toLowerCase()}.</p>
      </div>
    );
  }

  const { directory, canAdd } = data;

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ q: queryInput.trim() || undefined });
  }

  const activeFilters = [
    ...(search.q
      ? [
          {
            key: "q",
            label: \`Search: \${search.q}\`,
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            label: \`Status: \${search.status}\`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="${group}"
        icon={<FileText className="h-7 w-7" />}
        title="${title}"
        actions={
          canAdd ? (
            <Link to="/admin/${slug}/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("Create")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="${slug}-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="${slug}-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={\`\${directory.totalCount}\`}
        filters={
          <label className="admin-label" htmlFor="${slug}-list-status">
            {translateAdminPhrase("Status")}
            <select
              id="${slug}-list-status"
              className="admin-input h-9 py-0"
              value={search.status ?? "all"}
              onChange={(event) =>
                updateSearch({
                  status:
                    event.target.value === "all"
                      ? undefined
                      : (event.target.value as ${pascal}ListSearch["status"]),
                })
              }
            >
              <option value="all">{translateAdminPhrase("All statuses")}</option>
              <option value="published">{translateAdminPhrase("Published")}</option>
              <option value="draft">{translateAdminPhrase("Draft")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={() => {
          setQueryInput("");
          clearFilters();
        }}
      />

      <section className="admin-section overflow-hidden">
        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<FileText className="h-5 w-5" />}
            title={translateAdminPhrase("No items yet")}
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton
                  onClick={() => {
                    setQueryInput("");
                    clearFilters();
                  }}
                />
              ) : canAdd ? (
                <Link to="/admin/${slug}/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("Create")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Title")}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((item) => (
                  <tr
                    key={item.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/${slug}/$itemId",
                          params: { itemId: item.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4 font-semibold text-stone-900">{item.titleSv}</td>
                    <td className="px-4 py-4">
                      <AdminStatusBadge tone={item.published ? "success" : "neutral"}>
                        {translateAdminPhrase(item.published ? "Published" : "Draft")}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <Link
                        to="/admin/${slug}/$itemId"
                        params={{ itemId: item.id }}
                        className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                      >
                        {translateAdminPhrase("Edit")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel="items"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
`,
  );

  files.set(
    `src/routes/admin/${slug}.new.tsx`,
    `import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FileText } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { type ${pascal}Draft, ${pascal}Fields } from "@/features/${slug}/admin/${pascal}Fields";
import { create${pascal}ItemFn } from "@/features/${slug}/server-fns";

export const Route = createFileRoute("/admin/${slug}/new")({
  loader: ({ context }) => ({
    canAdd: new Set(context.adminAccess.permissions).has("${addPerm}"),
  }),
  component: Admin${pascal}NewPage,
});

function Admin${pascal}NewPage() {
  const { canAdd } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<${pascal}Draft>({
    titleSv: "",
    titleEn: "",
    titleFi: "",
    published: false,
  });
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const { error, setError, busy, run } = useAdminFormAction();

  if (!canAdd) {
    return <AdminNotice tone="error">You do not have permission to create items.</AdminNotice>;
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(() => create${pascal}ItemFn({ data: draft }), {
      errorMessage: "Could not create the item. Check the required fields.",
      onSuccess: async (created) => {
        await navigate({ to: "/admin/${slug}/$itemId", params: { itemId: created.id } });
      },
    });
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="${group}"
        icon={<FileText className="h-7 w-7" />}
        title="${title}"
        back={
          <Link
            to="/admin/${slug}"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All items")}
          </Link>
        }
      />

      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <form onSubmit={onSubmit}>
        <AdminSection
          title="Details"
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/${slug}" className="admin-secondary-button">
                {translateAdminPhrase("Cancel")}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? translateAdminPhrase("Creating...") : translateAdminPhrase("Create")}
              </Button>
            </div>
          }
        >
          <${pascal}Fields
            value={draft}
            onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            activeLanguage={activeLanguage}
            onLanguageChange={setActiveLanguage}
            idPrefix="${slug}-new"
          />
        </AdminSection>
      </form>
    </div>
  );
}
`,
  );

  files.set(
    `src/routes/admin/${slug}.$itemId.tsx`,
    `import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, FileText } from "lucide-react";
import * as React from "react";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
} from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { type ${pascal}Draft, ${pascal}Fields } from "@/features/${slug}/admin/${pascal}Fields";
import {
  delete${pascal}ItemFn,
  get${pascal}AdminFn,
  update${pascal}ItemFn,
} from "@/features/${slug}/server-fns";

export const Route = createFileRoute("/admin/${slug}/$itemId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("${viewPerm}")) return null;
    const item = await get${pascal}AdminFn({ data: { id: params.itemId } });
    if (!item) throw notFound();
    return {
      item,
      permissions: {
        canChange: permissions.has("${changePerm}"),
        canDelete: permissions.has("${deletePerm}"),
      },
    };
  },
  component: Admin${pascal}DetailPage,
});

function Admin${pascal}DetailPage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [draft, setDraft] = React.useState<${pascal}Draft>(() => ({
    titleSv: data?.item.titleSv ?? "",
    titleEn: data?.item.titleEn ?? "",
    titleFi: data?.item.titleFi ?? "",
    published: data?.item.published ?? false,
  }));
  const { notice, setNotice, busy, run } = useAdminFormAction();

  if (!data) {
    return <AdminNotice tone="error">You do not have permission to view this item.</AdminNotice>;
  }

  const { item, permissions } = data;

  async function onSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(() => update${pascal}ItemFn({ data: { id: item.id, ...draft } }), {
      invalidate: () => router.invalidate(),
      successMessage: translateAdminPhrase("Saved"),
      errorMessage: "Could not save changes.",
      errorTarget: "notice",
    });
  }

  async function onDelete() {
    await run(() => delete${pascal}ItemFn({ data: { id: item.id } }), {
      trackBusy: false,
      errorMessage: "Could not delete item.",
      errorTarget: "notice",
      onSuccess: async (result) => {
        if (!result.ok) {
          setNotice({ tone: "error", message: "Could not delete item." });
          return;
        }
        await navigate({ to: "/admin/${slug}" });
      },
    });
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="${group}"
        icon={<FileText className="h-7 w-7" />}
        title={item.titleSv}
        literalTitle
        back={
          <Link
            to="/admin/${slug}"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All items")}
          </Link>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <form onSubmit={onSave}>
        <AdminSection
          title="Details"
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/${slug}" className="admin-secondary-button">
                {translateAdminPhrase("Cancel")}
              </Link>
              {permissions.canChange ? (
                <Button type="submit" disabled={busy}>
                  {busy ? translateAdminPhrase("Saving...") : translateAdminPhrase("Save changes")}
                </Button>
              ) : null}
            </div>
          }
        >
          <fieldset disabled={!permissions.canChange} className="min-w-0">
            <${pascal}Fields
              value={draft}
              onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
              activeLanguage={activeLanguage}
              onLanguageChange={setActiveLanguage}
              idPrefix={\`${slug}-\${item.id}\`}
            />
          </fieldset>
        </AdminSection>
      </form>

      {permissions.canDelete ? (
        <AdminDangerZone
          description="Deleting this item cannot be undone."
          action={
            <AdminDeleteAction
              label="Delete"
              confirmLabel="Confirm delete"
              prompt="Delete?"
              onConfirm={onDelete}
            />
          }
        />
      ) : null}
    </div>
  );
}
`,
  );

  files.set(
    `src/features/admin/lexicon/${slug}.ts`,
    `import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "${title}": {
    sv: "${title}",
    fi: "${title}",
  },
  "All items": {
    sv: "Alla poster",
    fi: "Kaikki kohteet",
  },
  "No items yet": {
    sv: "Inga poster ännu",
    fi: "Ei kohteita vielä",
  },
  "Deleting this item cannot be undone.": {
    sv: "Den här borttagningen kan inte ångras.",
    fi: "Tätä poistoa ei voi perua.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
`,
  );

  files.set(
    `tests/unit/${slug}-validation.test.ts`,
    `import { describe, expect, it } from "vitest";
import { ${pascal}CreateInputSchema, ${pascal}UpdateInputSchema } from "@/features/${slug}/validation";

describe("${slug} validation", () => {
  it("accepts a valid create payload with required Swedish title", () => {
    const parsed = ${pascal}CreateInputSchema.parse({ titleSv: "Exempel" });
    expect(parsed).toEqual({
      titleSv: "Exempel",
      titleEn: "",
      titleFi: "",
      published: false,
    });
  });

  it("rejects blank Swedish titles", () => {
    expect(() => ${pascal}CreateInputSchema.parse({ titleSv: "   " })).toThrow();
  });

  it("requires an id for updates", () => {
    expect(() => ${pascal}UpdateInputSchema.parse({ titleSv: "Exempel" })).toThrow();
  });
});
`,
  );

  const wiringChecklist = [
    `Next wiring steps for "${slug}":`,
    `1. src/platform/database/schema.ts:`,
    `   export * from "@/features/${slug}/schema";`,
    `2. associations/schema.ts (AssociationFeaturesSchema):`,
    `   ${camel}: z.boolean().default(false),`,
    `3. src/platform/feature-registry.ts (FEATURE_REGISTRY):`,
    `   ${camel}: { kind: "app", publicRoutes: ["/${slug}"], adminRoutes: ["/admin/${slug}"], permissionPrefixes: ["${snake}."] },`,
    `4. src/platform/permissions/catalogue.ts (using defineResourcePermissions):`,
    `   ...defineResourcePermissions({ area: "${snake}", resource: "${resource}", singular: "${resource}", plural: "${title.toLowerCase()}", actions: ["view", "add", "change", "delete"] }),`,
    `5. src/features/admin/nav.ts (${group} group):`,
    `   { to: "/admin/${slug}", label: "${title}", icon: FileText, permissions: ["${viewPerm}"], feature: "${camel}" }`,
    `6. src/features/admin/lexicon/index.ts & src/features/admin/help/:`,
    `   Import and spread \`sv\`/\`fi\` from \`./${slug}\` (already generated for you), add the "${title}" nav/segment labels, and add a contextual help entry for "/admin/${slug}".`,
    `7. Optional domain hooks: add src/features/${slug}/gdpr.ts if storing user_id/email PII, or src/features/${slug}/jobs.ts for queue jobs.`,
    `8. Verify wiring, generate D1 migration, and run full checks:`,
    `   pnpm check:feature ${slug} && pnpm db:generate && pnpm lint:fix && pnpm verify`,
  ].join("\n");

  return { files, wiringChecklist };
}

export function scaffoldFeature(options: ScaffoldOptions): {
  written: string[];
  wiringChecklist: string;
} {
  const { files, wiringChecklist } = buildFeatureTemplates(options);
  const root = options.outDir || DEFAULT_ROOT;
  const written: string[] = [];

  for (const [relPath, content] of files.entries()) {
    const fullPath = path.join(root, relPath);
    if (!options.force && fs.existsSync(fullPath)) {
      throw new Error(
        `Refusing to overwrite existing file: ${relPath} (pass --force to overwrite)`,
      );
    }
    if (!options.dryRun) {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, "utf8");
    }
    written.push(relPath);
  }

  return { written, wiringChecklist };
}

function printUsage(): void {
  console.log(`Usage:
  pnpm scaffold:feature -- --name <slug> [--title "<Title>"] [--resource <name>] [--group <Workspace|Content|Community|Finance|Settings>] [--dry-run] [--force] [--out-dir <path>]

Example:
  pnpm scaffold:feature -- --name announcements --title "Announcements" --group Content`);
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const options = parseScaffoldArgs(process.argv.slice(2));
    if (options.help || !options.name) {
      printUsage();
      process.exit(options.help ? 0 : 1);
    }
    const { written, wiringChecklist } = scaffoldFeature(options);
    const verb = options.dryRun ? "Would create" : "Created";
    for (const relPath of written) {
      console.log(`${verb}: ${relPath}`);
    }
    console.log("");
    console.log(wiringChecklist);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
