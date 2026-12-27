#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";

const DEFAULT_ROOT = path.resolve(import.meta.dirname, "..");

const VALID_GROUPS = new Set(["Workspace", "Content", "Community", "Finance", "Settings"]);
const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
const RESOURCE_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;

export interface ScaffoldOptions {
  name: string;
  title?: string;
  resource?: string;
  group?: string;
  includePublic?: boolean;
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

function pluralizeResource(resource: string): string {
  if (resource.endsWith("y") && resource.length > 2) {
    return `${resource.slice(0, -1)}ies`;
  }
  return `${resource}s`;
}

function escapeJsxAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function escapeJsxText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

function sortImportNames(names: readonly string[]): string[] {
  return [...names].sort((a, b) =>
    a.localeCompare(b, "en", { sensitivity: "base", numeric: true }),
  );
}

function formatTsString(value: string): string {
  return JSON.stringify(value);
}

function formatPermLine(key: string, label: string, description: string): string {
  const single = `    ${formatTsString(key)}: [${formatTsString(label)}, ${formatTsString(description)}],`;
  if (single.length <= 100) return single;
  return `    ${formatTsString(key)}: [\n      ${formatTsString(label)},\n      ${formatTsString(description)},\n    ],`;
}

function formatAdminAccessDenied(message: string): string {
  const single = `      <AdminAccessDenied header={header} message="${message}" />`;
  if (single.length <= 100) return single;
  return `      <AdminAccessDenied\n        header={header}\n        message="${message}"\n      />`;
}

export function parseScaffoldArgs(argv: readonly string[]): ScaffoldOptions {
  const options: ScaffoldOptions = {
    name: "",
    title: "",
    resource: "",
    group: "Community",
    includePublic: false,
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
    } else if (arg === "--public") {
      options.includePublic = true;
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
  const group = input.group || "Community";
  if (!VALID_GROUPS.has(group)) {
    throw new Error(
      `Invalid admin nav group "${group}". Choose one of: ${[...VALID_GROUPS].join(", ")}.`,
    );
  }

  const title = input.title || defaultTitle(slug);
  const lowerTitle = title.toLowerCase();
  const titleAttr = escapeJsxAttr(title);
  const lowerTitleAttr = escapeJsxAttr(lowerTitle);
  const titleText = escapeJsxText(title);
  const resourceLabel = resource.replace(/_/g, " ");
  const featureKey = toCamelCase(slug);
  const area = toSnakeCase(slug);
  const pluralResource = pluralizeResource(resource);
  const tableName = area === pluralResource ? area : `${area}_${pluralResource}`;
  const tableVar =
    area === pluralResource
      ? `${featureKey}Items`
      : `${featureKey}${toPascalCase(pluralResource.replace(/_/g, "-"))}`;
  const pascal = toPascalCase(slug);
  const resourceCamel = toCamelCase(resource.replace(/_/g, "-"));
  const resourcePascal = toPascalCase(resource.replace(/_/g, "-"));
  const idParam = `${resourceCamel}Id`;
  const viewPerm = `${area}.${resource}.view`;
  const addPerm = `${area}.${resource}.add`;
  const changePerm = `${area}.${resource}.change`;
  const deletePerm = `${area}.${resource}.delete`;

  const files = new Map<string, string>();

  // 1. Colocated feature manifest
  files.set(
    `src/features/${slug}/feature.ts`,
    `import { defineFeature } from "@/features/manifest";

export const ${featureKey}Feature = defineFeature({
  key: ${formatTsString(featureKey)},${input.includePublic ? `\n  publicRoutes: [${formatTsString(`/${slug}`)}],` : ""}
  permissions: {
${formatPermLine(viewPerm, `View ${lowerTitle}`, `View ${lowerTitle} in the admin workbench.`)}
${formatPermLine(addPerm, `Add ${lowerTitle}`, `Create new ${lowerTitle} entries.`)}
${formatPermLine(changePerm, `Edit ${lowerTitle}`, `Edit existing ${lowerTitle} entries.`)}
${formatPermLine(deletePerm, `Delete ${lowerTitle}`, `Delete ${lowerTitle} entries.`)}
  },
  adminApp: {
    group: ${formatTsString(group)},
    to: ${formatTsString(`/admin/${slug}`)},
    label: ${formatTsString(title)},
    icon: "StickyNote",
    permissions: [${formatTsString(viewPerm)}],
  },
});
`,
  );

  // 2. Drizzle schema
  files.set(
    `src/features/${slug}/schema.ts`,
    `import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const ${tableVar} = sqliteTable(
  ${formatTsString(tableName)},
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index(${formatTsString(`idx_${tableName}_created_at`)}).on(table.createdAt)],
);
`,
  );

  // 3. Service
  const listQuerySingle = `  return db.select().from(${tableVar}).orderBy(desc(${tableVar}.createdAt)).limit(100);`;
  const listQuery =
    listQuerySingle.length <= 100
      ? listQuerySingle
      : `  return db\n    .select()\n    .from(${tableVar})\n    .orderBy(desc(${tableVar}.createdAt))\n    .limit(100);`;

  const getQuerySingle = `  const [row] = await db.select().from(${tableVar}).where(eq(${tableVar}.id, id)).limit(1);`;
  const getQuery =
    getQuerySingle.length <= 100
      ? getQuerySingle
      : `  const [row] = await db\n    .select()\n    .from(${tableVar})\n    .where(eq(${tableVar}.id, id))\n    .limit(1);`;

  const updateSig = `export async function update${resourcePascal}(env: PlatformEnv, id: string, input: ${resourcePascal}Input) {`;
  const formattedUpdateSig =
    updateSig.length <= 100
      ? updateSig
      : `export async function update${resourcePascal}(\n  env: PlatformEnv,\n  id: string,\n  input: ${resourcePascal}Input,\n) {`;

  files.set(
    `src/features/${slug}/service.ts`,
    `import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { ${tableVar} } from "./schema";

export const ${resourcePascal}InputSchema = z.object({
  title: z.string().trim().min(1).max(200),
});

export type ${resourcePascal}Input = z.infer<typeof ${resourcePascal}InputSchema>;

export async function list${pascal}(env: PlatformEnv) {
  if (!getAssociationConfig(env).features.${featureKey}) {
    return null;
  }
  const db = createDb(env.DB);
${listQuery}
}

export async function get${resourcePascal}(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
${getQuery}
  return row ?? null;
}

export async function create${resourcePascal}(env: PlatformEnv, input: ${resourcePascal}Input) {
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  await db.insert(${tableVar}).values({
    id,
    title: input.title,
    createdAt: new Date(),
  });
  return { id };
}

${formattedUpdateSig}
  const db = createDb(env.DB);
  const [updated] = await db
    .update(${tableVar})
    .set({ title: input.title })
    .where(eq(${tableVar}.id, id))
    .returning({ id: ${tableVar}.id });
  return Boolean(updated);
}

export async function delete${resourcePascal}(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const [deleted] = await db
    .delete(${tableVar})
    .where(eq(${tableVar}.id, id))
    .returning({ id: ${tableVar}.id });
  return Boolean(deleted);
}
`,
  );

  // 4. Server functions
  const serviceImports = sortImportNames([
    `create${resourcePascal}`,
    `delete${resourcePascal}`,
    `get${resourcePascal}`,
    `list${pascal}`,
    `${resourcePascal}InputSchema`,
    `update${resourcePascal}`,
  ]);

  const createHandlerSingle = `  .handler(adminHandler(${formatTsString(addPerm)}, async ({ env, data }) => create${resourcePascal}(env, data)));`;
  const createHandler =
    createHandlerSingle.length <= 100
      ? createHandlerSingle
      : `  .handler(\n    adminHandler(${formatTsString(addPerm)}, async ({ env, data }) =>\n      create${resourcePascal}(env, data),\n    ),\n  );`;

  const updateValidatorSingle = `  .validator((input: unknown) => ${resourcePascal}InputSchema.extend({ id: z.string().min(1) }).parse(input))`;
  const updateValidator =
    updateValidatorSingle.length <= 100
      ? updateValidatorSingle
      : `  .validator((input: unknown) =>\n    ${resourcePascal}InputSchema.extend({ id: z.string().min(1) }).parse(input),\n  )`;

  files.set(
    `src/features/${slug}/server-fns.ts`,
    `import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { AdminIdSchema } from "@/platform/database/pagination";
${input.includePublic ? 'import { getEnv } from "@/platform/env";\n' : ""}import {
${serviceImports.map((name) => `  ${name},`).join("\n")}
} from "./service";
${
  input.includePublic
    ? `
export const listPublic${pascal}Fn = createServerFn({ method: "GET" }).handler(async () => {
  const items = await list${pascal}(getEnv());
  if (items === null) {
    return { enabled: false as const, items: [] };
  }
  return { enabled: true as const, items };
});
`
    : ""
}
export const list${pascal}AdminFn = createServerFn({ method: "GET" }).handler(
  adminHandler(
    ${formatTsString(viewPerm)},
    { feature: ${formatTsString(featureKey)}, disabledResult: { enabled: false as const } },
    async ({ env }) => ({
      enabled: true as const,
      items: (await list${pascal}(env)) ?? [],
    }),
  ),
);

export const get${resourcePascal}AdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler(
      ${formatTsString(viewPerm)},
      { feature: ${formatTsString(featureKey)}, disabledResult: { enabled: false as const } },
      async ({ env, data }) => ({
        enabled: true as const,
        item: await get${resourcePascal}(env, data.id),
      }),
    ),
  );

export const create${resourcePascal}AdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => ${resourcePascal}InputSchema.parse(input))
${createHandler}

export const update${resourcePascal}AdminFn = createServerFn({ method: "POST" })
${updateValidator}
  .handler(
    adminHandler(${formatTsString(changePerm)}, async ({ env, data }) => ({
      ok: await update${resourcePascal}(env, data.id, { title: data.title }),
    })),
  );

export const delete${resourcePascal}AdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler(${formatTsString(deletePerm)}, async ({ env, data }) => ({
      ok: await delete${resourcePascal}(env, data.id),
    })),
  );
`,
  );

  // 5. Admin list route
  const disabledNoticeLine = `<AdminNotice tone="info">${titleText} is not enabled for this association.</AdminNotice>`;
  const disabledNoticeJsx =
    disabledNoticeLine.length <= 92
      ? `        ${disabledNoticeLine}`
      : `        <AdminNotice tone="info">\n          ${titleText} is not enabled for this association.\n        </AdminNotice>`;

  files.set(
    `src/routes/admin/${slug}.index.tsx`,
    `import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus, StickyNote } from "lucide-react";
import { AdminAccessDenied } from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
} from "@/components/admin/admin-ui";
import { list${pascal}AdminFn } from "@/features/${slug}/server-fns";

export const Route = createFileRoute("/admin/${slug}/")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has(${formatTsString(viewPerm)})) return { status: "forbidden" as const };
    const result = await list${pascal}AdminFn();
    if (!result.enabled) return { status: "disabled" as const };
    return {
      status: "ok" as const,
      items: result.items,
      canAdd: permissions.has(${formatTsString(addPerm)}),
    };
  },
  component: Admin${pascal}Page,
});

function Admin${pascal}Page() {
  const data = Route.useLoaderData();

  const header = (
    <AdminPageHeader
      eyebrow="${group}"
      icon={<StickyNote className="h-7 w-7" />}
      title="${titleAttr}"
      description="Manage ${lowerTitleAttr}."
      actions={
        data.status === "ok" && data.canAdd ? (
          <Link to="/admin/${slug}/new" className="admin-primary-button">
            <Plus className="h-4 w-4" />
            New ${escapeJsxText(resourceLabel)}
          </Link>
        ) : undefined
      }
    />
  );

  if (data.status === "forbidden") {
    return (
${formatAdminAccessDenied(`You do not have permission to view ${lowerTitleAttr}.`)}
    );
  }

  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
${disabledNoticeJsx}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}
      {data.items.length === 0 ? (
        <AdminEmptyState
          icon={<StickyNote className="h-6 w-6" />}
          title="No items yet"
          description="Create the first item to get started."
        />
      ) : (
        <AdminSection title="${titleAttr}">
          <div className="divide-y divide-border">
            {data.items.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-4 py-3">
                <Link
                  to="/admin/${slug}/$${idParam}"
                  params={{ ${idParam}: item.id }}
                  className="font-medium hover:underline"
                >
                  {item.title}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {formatAdminDateTime(item.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </AdminSection>
      )}
    </div>
  );
}
`,
  );

  // 6. Admin create route
  files.set(
    `src/routes/admin/${slug}.new.tsx`,
    `import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { StickyNote } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { create${resourcePascal}AdminFn } from "@/features/${slug}/server-fns";

export const Route = createFileRoute("/admin/${slug}/new")({
  loader: ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    return { canAdd: permissions.has(${formatTsString(addPerm)}) };
  },
  component: AdminNew${resourcePascal}Page,
});

function AdminNew${resourcePascal}Page() {
  const { canAdd } = Route.useLoaderData();
  const navigate = useNavigate();
  const [title, setTitle] = React.useState("");
  const { error, busy, run } = useAdminFormAction();

  const header = (
    <AdminPageHeader
      eyebrow="${group}"
      icon={<StickyNote className="h-7 w-7" />}
      title="New ${escapeJsxAttr(resourceLabel)}"
      back={<AdminBackLink to="/admin/${slug}" label="${titleAttr}" />}
    />
  );

  if (!canAdd) {
    return (
${formatAdminAccessDenied(`You do not have permission to create ${lowerTitleAttr}.`)}
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      const created = await create${resourcePascal}AdminFn({ data: { title } });
      await navigate({ to: "/admin/${slug}/$${idParam}", params: { ${idParam}: created.id } });
      return true;
    });
  }

  return (
    <div className="space-y-5">
      {header}
      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}
      <form onSubmit={handleSubmit} className="space-y-5">
        <AdminSection title="Details">
          <div className="space-y-1.5 text-sm">
            <label htmlFor="${slug}-title" className="block font-medium">
              Title
            </label>
            <Input
              id="${slug}-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
              maxLength={200}
            />
          </div>
        </AdminSection>
        <div className="flex justify-end">
          <Button type="submit" disabled={busy}>
            Create
          </Button>
        </div>
      </form>
    </div>
  );
}
`,
  );

  // 7. Admin detail/edit/delete route
  files.set(
    `src/routes/admin/${slug}.$${idParam}.tsx`,
    `import { createFileRoute, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { StickyNote } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  delete${resourcePascal}AdminFn,
  get${resourcePascal}AdminFn,
  update${resourcePascal}AdminFn,
} from "@/features/${slug}/server-fns";

export const Route = createFileRoute("/admin/${slug}/$${idParam}")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has(${formatTsString(viewPerm)})) return { status: "forbidden" as const };
    const result = await get${resourcePascal}AdminFn({ data: { id: params.${idParam} } });
    if (!result.enabled) return { status: "disabled" as const };
    if (!result.item) throw notFound();
    return {
      status: "ok" as const,
      item: result.item,
      canChange: permissions.has(${formatTsString(changePerm)}),
      canDelete: permissions.has(${formatTsString(deletePerm)}),
    };
  },
  component: Admin${resourcePascal}DetailPage,
  notFoundComponent: createAdminNotFound({
    title: "Item not found",
    description: "This item may have been deleted or the link is out of date.",
    backTo: "/admin/${slug}",
    backLabel: ${formatTsString(title)},
  }),
});

function Admin${resourcePascal}DetailPage() {
  const data = Route.useLoaderData();
  const header = (
    <AdminPageHeader
      eyebrow="${group}"
      icon={<StickyNote className="h-7 w-7" />}
      title={data.status === "ok" ? data.item.title : ${formatTsString(title)}}
      literalTitle={data.status === "ok"}
      back={<AdminBackLink to="/admin/${slug}" label="${titleAttr}" />}
    />
  );

  if (data.status === "forbidden") {
    return (
${formatAdminAccessDenied(`You do not have permission to view ${lowerTitleAttr}.`)}
    );
  }
  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
${disabledNoticeJsx}
      </div>
    );
  }

  return (
    <${resourcePascal}DetailForm
      item={data.item}
      canChange={data.canChange}
      canDelete={data.canDelete}
      header={header}
    />
  );
}

function ${resourcePascal}DetailForm({
  item,
  canChange,
  canDelete,
  header,
}: {
  item: { id: string; title: string };
  canChange: boolean;
  canDelete: boolean;
  header: React.ReactNode;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [title, setTitle] = React.useState(item.title);
  const { notice, error, setError, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      async () => {
        const result = await update${resourcePascal}AdminFn({ data: { id: item.id, title } });
        if (!result.ok) {
          setError("Item not found.");
          return false;
        }
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? "Saved." : null),
      },
    );
  }

  async function remove() {
    await run(async () => {
      const result = await delete${resourcePascal}AdminFn({ data: { id: item.id } });
      if (!result.ok) {
        setError("Item not found.");
        return false;
      }
      await navigate({ to: "/admin/${slug}" });
      return true;
    });
  }

  return (
    <div className="space-y-5">
      {header}
      {notice ? <AdminNotice tone={notice.tone}>{notice.message}</AdminNotice> : null}
      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}
      <form onSubmit={save} className="space-y-5">
        <AdminSection title="Details">
          <div className="space-y-1.5 text-sm">
            <label htmlFor="${slug}-title" className="block font-medium">
              Title
            </label>
            <Input
              id="${slug}-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              disabled={!canChange}
              required
              maxLength={200}
            />
          </div>
        </AdminSection>
        {canChange ? (
          <div className="flex justify-end">
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </div>
        ) : null}
      </form>
      {canDelete ? (
        <AdminDangerZone
          description="Permanently delete this item. This cannot be undone."
          action={
            <AdminDeleteAction
              label="Delete"
              confirmLabel="Confirm delete"
              prompt="Permanently delete this item?"
              disabled={busy}
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
`,
  );

  // 8. Optional public route
  if (input.includePublic) {
    const titleJson = formatTsString(title);
    const singleLineHead = `    buildLocalizedRouteHead({ sv: ${titleJson}, en: ${titleJson}, fi: ${titleJson} }, matches),`;
    const headCall =
      singleLineHead.length <= 100
        ? singleLineHead
        : `    buildLocalizedRouteHead(\n      { sv: ${titleJson}, en: ${titleJson}, fi: ${titleJson} },\n      matches,\n    ),`;

    files.set(
      `src/routes/${slug}.tsx`,
      `import { createFileRoute, notFound } from "@tanstack/react-router";
import { listPublic${pascal}Fn } from "@/features/${slug}/server-fns";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/${slug}")({
  loader: async () => {
    const data = await listPublic${pascal}Fn();
    if (!data.enabled) throw notFound();
    return data.items;
  },
  head: ({ matches }) =>
${headCall}
  component: ${pascal}Page,
});

function ${pascal}Page() {
  const items = Route.useLoaderData();

  return (
    <section className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <h1 className="text-3xl font-bold tracking-tight">${titleText}</h1>
      {items.length === 0 ? (
        <p className="text-muted-foreground">Nothing here yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {items.map((item) => (
            <li key={item.id} className="px-4 py-3 font-medium">
              {item.title}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
`,
    );
  }

  const wiringChecklist = [
    `Next steps to activate "${slug}" (3 small edits + codegen):`,
    `  1. Feature flag: add \`${featureKey}: z.boolean().default(false)\` to AssociationFeaturesSchema in associations/schema.ts (and set \`${featureKey}: true\` in associations/default.ts for local dev).`,
    `  2. Register manifest: import \`${featureKey}Feature\` from "@/features/${slug}/feature" and add it to FEATURE_MANIFESTS in src/features/registry.ts.`,
    `  3. Database schema: re-export "@/features/${slug}/schema" from src/platform/database/schema.ts and run \`pnpm db:generate && pnpm db:migrate:local\`.`,
    "  4. Regenerate route tree & format: run `pnpm build` (updates src/routeTree.gen.ts) and `pnpm lint:fix`, then `pnpm verify`.",
    "",
    "That is enough for `pnpm verify` to pass. Translations, custom interactive help, public-admin links, and MCP are optional.",
  ].join("\n");

  return { files, wiringChecklist };
}

function printUsage() {
  console.log(
    [
      "Usage: pnpm scaffold:feature -- --name <slug> [options]",
      "",
      "Options:",
      "  --name <slug>       Lowercase feature slug (e.g. lost-and-found)",
      '  --title "<Title>"   Display title (defaults to Title Case of slug)',
      "  --resource <name>   Singular resource name for permissions/table (default: derived from slug)",
      "  --group <name>      Admin sidebar group: Workspace | Content | Community | Finance | Settings (default: Community)",
      "  --public            Also generate a starter public route under src/routes/<slug>.tsx",
      "  --dry-run           Print planned files without writing to disk",
      "  --force             Overwrite existing files",
      "  --out-dir <path>    Target repo root (default: current repository)",
    ].join("\n"),
  );
}

function main() {
  const options = parseScaffoldArgs(process.argv.slice(2));
  if (options.help || !options.name) {
    printUsage();
    process.exitCode = options.help ? 0 : 1;
    return;
  }

  const outDir = options.outDir ?? DEFAULT_ROOT;
  const { files, wiringChecklist } = buildFeatureTemplates(options);

  if (options.dryRun) {
    console.log("Dry run - files that would be created:");
    for (const relPath of files.keys()) {
      console.log(`  + ${relPath}`);
    }
    console.log(`\n${wiringChecklist}`);
    return;
  }

  for (const [relPath] of files) {
    const target = path.join(outDir, relPath);
    if (!options.force && fs.existsSync(target)) {
      throw new Error(`Refusing to overwrite existing file: ${relPath} (pass --force to override)`);
    }
  }

  for (const [relPath, content] of files) {
    const target = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
    console.log(`Created ${relPath}`);
  }

  console.log(`\n${wiringChecklist}`);
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  main();
}
