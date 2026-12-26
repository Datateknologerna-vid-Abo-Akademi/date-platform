import type { PermissionKey } from "@/platform/permissions";

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
}

export interface McpToolDescriptor {
  name: string;
  requiredScope: string;
  requiredPermission: PermissionKey;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}

const READ: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
};
const CREATE: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
};
const UPDATE: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
};
const DELETE: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
};

type FieldType = "string" | "boolean" | "integer";

function objSchema(
  fields: Record<string, FieldType>,
  required?: readonly string[],
): Record<string, unknown> {
  const properties: Record<string, { type: FieldType }> = {};
  for (const [k, type] of Object.entries(fields)) properties[k] = { type };
  return required
    ? { type: "object", required: [...required], properties }
    : { type: "object", properties };
}

function listTool(
  name: string,
  requiredScope: string,
  requiredPermission: PermissionKey,
  description: string,
  extraFields: Record<string, FieldType> = {},
): McpToolDescriptor {
  return {
    name,
    requiredScope,
    requiredPermission,
    description,
    inputSchema: objSchema({
      search: "string",
      cursor: "string",
      limit: "integer",
      ...extraFields,
    }),
    annotations: READ,
  };
}

function getTool(
  name: string,
  requiredScope: string,
  requiredPermission: PermissionKey,
  description: string,
  key: "id" | "idOrSlug" | "handle" | "idOrEventId" = "idOrSlug",
): McpToolDescriptor {
  const inputSchema =
    key === "id"
      ? objSchema({ id: "string" }, ["id"])
      : key === "handle"
        ? objSchema({ handle: "string" }, ["handle"])
        : key === "idOrEventId"
          ? objSchema({ id: "string", event_id: "string" })
          : objSchema({ id: "string", slug: "string" });
  return { name, requiredScope, requiredPermission, description, inputSchema, annotations: READ };
}

function writeTool(
  annotations: McpToolAnnotations,
  name: string,
  requiredScope: string,
  requiredPermission: PermissionKey,
  description: string,
  fields: Record<string, FieldType>,
  required: readonly string[],
): McpToolDescriptor {
  return {
    name,
    requiredScope,
    requiredPermission,
    description,
    inputSchema: objSchema(fields, required),
    annotations,
  };
}

function deleteTool(
  name: string,
  requiredScope: string,
  requiredPermission: PermissionKey,
  description: string,
): McpToolDescriptor {
  return writeTool(DELETE, name, requiredScope, requiredPermission, description, { id: "string" }, [
    "id",
  ]);
}

const NEWS_FIELDS: Record<string, FieldType> = {
  slug: "string",
  title_sv: "string",
  title_en: "string",
  title_fi: "string",
  body_sv: "string",
  body_en: "string",
  body_fi: "string",
  publish: "boolean",
};

const PAGE_FIELDS: Record<string, FieldType> = {
  slug: "string",
  title_sv: "string",
  title_en: "string",
  title_fi: "string",
  body_sv: "string",
  body_en: "string",
  body_fi: "string",
  members_only: "boolean",
  published: "boolean",
};

const ROLE_FIELDS: Record<string, FieldType> = {
  title_sv: "string",
  title_en: "string",
  title_fi: "string",
  is_board: "boolean",
  is_tutor: "boolean",
  is_active: "boolean",
  sort_order: "integer",
};

const LUCIA_FIELDS: Record<string, FieldType> = {
  slug: "string",
  title: "string",
  content: "string",
  img_url: "string",
  poll_url: "string",
  published: "boolean",
};

export const MCP_TOOL_CATALOG: readonly McpToolDescriptor[] = [
  // Core: Events, News, Static pages, Polls, Booking, Expenses, Attendance
  listTool(
    "events_event_list",
    "read:events",
    "events.event.view",
    "List upcoming and published events (secrets stripped).",
  ),
  getTool(
    "events_event_get",
    "read:events",
    "events.event.view",
    "Get a single event by id or slug (secrets stripped).",
  ),
  listTool("news_post_list", "read:news", "news.post.view", "List news posts."),
  getTool("news_post_get", "read:news", "news.post.view", "Get a single news post by id or slug."),
  writeTool(
    CREATE,
    "news_post_create",
    "write:news",
    "news.post.add",
    "Create a news post draft (setting publish=true also requires news.post.publish).",
    NEWS_FIELDS,
    ["slug", "title_sv", "body_sv"],
  ),
  writeTool(
    UPDATE,
    "news_post_update",
    "write:news",
    "news.post.change",
    "Update an existing news post by id (changing publish status requires news.post.publish).",
    { id: "string", ...NEWS_FIELDS },
    ["id", "slug", "title_sv", "body_sv"],
  ),
  deleteTool("news_post_delete", "delete:news", "news.post.delete", "Delete a news post by id."),
  listTool(
    "staticpages_staticpage_list",
    "read:staticpages",
    "pages.page.view",
    "List static pages.",
  ),
  getTool(
    "staticpages_page_get",
    "read:staticpages",
    "pages.page.view",
    "Get a single static page by id or slug.",
  ),
  listTool(
    "staticpages_navigation_list",
    "read:staticpages",
    "pages.navigation.view",
    "List site navigation items.",
  ),
  writeTool(
    CREATE,
    "staticpages_staticpage_create",
    "write:staticpages",
    "pages.page.add",
    "Create a static page.",
    PAGE_FIELDS,
    ["slug", "title_sv", "body_sv"],
  ),
  writeTool(
    UPDATE,
    "staticpages_staticpage_update",
    "write:staticpages",
    "pages.page.change",
    "Update an existing static page by id.",
    { id: "string", ...PAGE_FIELDS },
    ["id", "slug", "title_sv", "body_sv"],
  ),
  deleteTool(
    "staticpages_staticpage_delete",
    "delete:staticpages",
    "pages.page.delete",
    "Delete a static page by id.",
  ),
  listTool(
    "polls_question_list",
    "read:polls",
    "polls.poll.view",
    "List poll questions (without voter lists).",
  ),
  getTool(
    "polls_poll_get",
    "read:polls",
    "polls.poll.view",
    "Get a single poll and its choices by id (without voter lists).",
    "id",
  ),
  listTool(
    "booking_booking_list",
    "read:booking",
    "booking.booking.view",
    "List room bookings with opaque member handles and no submitter PII.",
  ),
  getTool(
    "booking_booking_get",
    "read:booking",
    "booking.booking.view",
    "Get a single room booking by opaque handle (no submitter PII).",
    "handle",
  ),
  listTool(
    "booking_room_list",
    "read:booking",
    "booking.room.view",
    "List bookable rooms (access codes stripped).",
  ),
  getTool(
    "booking_room_get",
    "read:booking",
    "booking.room.view",
    "Get a bookable room by id or slug (access codes stripped).",
  ),
  listTool(
    "expenses_claim_list",
    "read:expenses",
    "expenses.claim.view",
    "List expense claims with opaque handles and no IBAN, recipient name, or free-text PII.",
  ),
  getTool(
    "expenses_claim_get",
    "read:expenses",
    "expenses.claim.view",
    "Get an expense claim by opaque handle with no IBAN, recipient name, or free-text PII.",
    "handle",
  ),
  listTool(
    "attendance_event_list",
    "read:attendance",
    "attendance.event.view",
    "List attendance events (check-in secrets stripped).",
  ),
  getTool(
    "attendance_event_get",
    "read:attendance",
    "attendance.event.view",
    "Get an attendance event by id or slug (check-in secrets stripped).",
  ),

  // Operations: CTF, Gallery, Publications, Members, Ads, Archive, Billing
  listTool("ctf_event_list", "read:ctf", "ctf.event.view", "List CTF events."),
  getTool(
    "ctf_event_get",
    "read:ctf",
    "ctf.event.view",
    "Get a CTF event and non-secret flag summaries by id or slug.",
  ),
  listTool(
    "ctf_flag_list",
    "read:ctf",
    "ctf.flag.view",
    "List CTF flags without secret flag strings or solutions.",
    { ctf_id: "string" },
  ),
  writeTool(
    CREATE,
    "ctf_event_create",
    "write:ctf",
    "ctf.event.add",
    "Create a CTF event.",
    {
      slug: "string",
      title_sv: "string",
      content_sv: "string",
      start_date: "string",
      end_date: "string",
      publish: "boolean",
    },
    ["slug", "title_sv", "start_date", "end_date"],
  ),
  writeTool(
    UPDATE,
    "ctf_event_update",
    "write:ctf",
    "ctf.event.change",
    "Update an existing CTF event by id.",
    {
      id: "string",
      title_sv: "string",
      content_sv: "string",
      start_date: "string",
      end_date: "string",
      published: "boolean",
    },
    ["id"],
  ),
  writeTool(
    CREATE,
    "ctf_flag_create",
    "write:ctf",
    "ctf.flag.add",
    "Create a CTF flag on a CTF event.",
    {
      ctf_id: "string",
      slug: "string",
      title: "string",
      flag_value: "string",
      clues: "string",
      solution: "string",
    },
    ["ctf_id", "slug", "title", "flag_value"],
  ),
  deleteTool("ctf_flag_delete", "delete:ctf", "ctf.flag.delete", "Delete a CTF flag by id."),
  listTool("gallery_album_list", "read:gallery", "gallery.album.view", "List gallery albums."),
  getTool(
    "gallery_album_get",
    "read:gallery",
    "gallery.album.view",
    "Get a gallery album by id or slug.",
  ),
  listTool(
    "publications_collection_list",
    "read:publications",
    "publications.collection.view",
    "List publication collections (passwords stripped).",
  ),
  getTool(
    "publications_collection_get",
    "read:publications",
    "publications.collection.view",
    "Get a publication collection by id or slug (passwords stripped).",
  ),
  listTool(
    "publications_issue_list",
    "read:publications",
    "publications.file.view",
    "List publication issues.",
    { collection_id: "string" },
  ),
  listTool(
    "members_member_list",
    "read:members",
    "members.member.view",
    "List members using opaque per-token handles and no personal identity fields, respecting object scope.",
  ),
  getTool(
    "members_member_get",
    "read:members",
    "members.member.view",
    "Get a member by opaque per-token handle (m_...) without personal identity fields, respecting object scope.",
    "handle",
  ),
  writeTool(
    UPDATE,
    "members_member_activate",
    "write:members",
    "members.member.change",
    "Activate a member account by opaque handle (m_...).",
    { handle: "string" },
    ["handle"],
  ),
  writeTool(
    DELETE,
    "members_member_deactivate",
    "write:members",
    "members.member.change",
    "Deactivate a member account by opaque handle (m_...), never allowing self-deactivation.",
    { handle: "string" },
    ["handle"],
  ),
  listTool("ads_banner_list", "read:ads", "ads.banner.view", "List sponsor ad banners."),
  getTool("ads_banner_get", "read:ads", "ads.banner.view", "Get a sponsor ad banner by id.", "id"),
  writeTool(
    CREATE,
    "ads_adurl_create",
    "write:ads",
    "ads.banner.change",
    "Create a sponsor ad banner URL.",
    { ad_url: "string", target_url: "string", title: "string" },
    ["ad_url"],
  ),
  writeTool(
    UPDATE,
    "ads_banner_update",
    "write:ads",
    "ads.banner.change",
    "Update an existing sponsor ad banner by id.",
    {
      id: "string",
      name: "string",
      target_url: "string",
      image_url: "string",
      is_active: "boolean",
      sort_order: "integer",
    },
    ["id"],
  ),
  deleteTool(
    "ads_banner_delete",
    "delete:ads",
    "ads.banner.change",
    "Delete a sponsor ad banner by id.",
  ),
  listTool(
    "archive_collection_list",
    "read:archive",
    "archive.collection.view",
    "List archive collections.",
  ),
  getTool(
    "archive_collection_get",
    "read:archive",
    "archive.collection.view",
    "Get an archive collection by id or slug.",
  ),
  listTool(
    "archive_document_list",
    "read:archive",
    "archive.document.view",
    "List archive documents.",
    { collection_id: "string" },
  ),
  listTool(
    "billing_config_list",
    "read:billing",
    "billing.config.view",
    "List event billing configurations.",
  ),
  getTool(
    "billing_config_get",
    "read:billing",
    "billing.config.view",
    "Get an event billing configuration by id or event_id.",
    "idOrEventId",
  ),
  listTool(
    "billing_invoice_list",
    "read:billing",
    "billing.invoice.view",
    "List event invoices with opaque attendee handles and no attendee PII.",
    { event_id: "string" },
  ),

  // Community: Exambank, Functionaries, Instagram, Lucia
  listTool(
    "exambank_archive_list",
    "read:exambank",
    "exambank.archive.view",
    "List exam bank course archives (passwords stripped).",
  ),
  getTool(
    "exambank_archive_get",
    "read:exambank",
    "exambank.archive.view",
    "Get an exam bank archive by id or slug.",
  ),
  listTool("exambank_file_list", "read:exambank", "exambank.file.view", "List exam bank files.", {
    archive_id: "string",
  }),
  listTool(
    "functionaries_role_list",
    "read:functionaries",
    "functionaries.role.view",
    "List functionary roles.",
  ),
  getTool(
    "functionaries_role_get",
    "read:functionaries",
    "functionaries.role.view",
    "Get a functionary role by id.",
    "id",
  ),
  listTool(
    "functionaries_assignment_list",
    "read:functionaries",
    "functionaries.assignment.view",
    "List functionary assignments with opaque member handles.",
    { year: "integer", role_id: "string" },
  ),
  writeTool(
    CREATE,
    "functionaries_role_create",
    "write:functionaries",
    "functionaries.role.add",
    "Create a functionary role.",
    ROLE_FIELDS,
    ["title_sv"],
  ),
  writeTool(
    UPDATE,
    "functionaries_role_update",
    "write:functionaries",
    "functionaries.role.change",
    "Update a functionary role by id.",
    { id: "string", ...ROLE_FIELDS },
    ["id"],
  ),
  writeTool(
    CREATE,
    "functionaries_assignment_create",
    "write:functionaries",
    "functionaries.assignment.add",
    "Create a functionary assignment for a role and year.",
    { role_id: "string", display_name: "string", year: "integer", member_handle: "string" },
    ["role_id", "display_name", "year"],
  ),
  listTool(
    "instagram_embed_list",
    "read:instagram",
    "instagram.embed.view",
    "List Instagram post embeds.",
  ),
  getTool(
    "instagram_embed_get",
    "read:instagram",
    "instagram.embed.view",
    "Get an Instagram post embed by id.",
    "id",
  ),
  writeTool(
    CREATE,
    "instagram_embed_create",
    "write:instagram",
    "instagram.embed.change",
    "Create an Instagram post embed.",
    { embed_url: "string", image_url: "string", caption: "string" },
    ["embed_url"],
  ),
  deleteTool(
    "instagram_embed_delete",
    "delete:instagram",
    "instagram.embed.change",
    "Delete an Instagram post embed by id.",
  ),
  listTool("lucia_candidate_list", "read:lucia", "lucia.candidate.view", "List Lucia candidates."),
  getTool(
    "lucia_candidate_get",
    "read:lucia",
    "lucia.candidate.view",
    "Get a Lucia candidate by id or slug.",
  ),
  writeTool(
    CREATE,
    "lucia_candidate_create",
    "write:lucia",
    "lucia.candidate.change",
    "Create a Lucia candidate.",
    LUCIA_FIELDS,
    ["slug", "title"],
  ),
  writeTool(
    UPDATE,
    "lucia_candidate_update",
    "write:lucia",
    "lucia.candidate.change",
    "Update an existing Lucia candidate by id.",
    { id: "string", ...LUCIA_FIELDS },
    ["id", "slug", "title"],
  ),
];

/**
 * Derives the permission requirement for each OAuth/MCP scope directly from
 * the registered tool catalog so scope grants and tool authorization cannot
 * drift apart.
 */
export function deriveScopeRequiredPermissions(
  catalog: readonly McpToolDescriptor[] = MCP_TOOL_CATALOG,
): Readonly<Record<string, readonly PermissionKey[]>> {
  const byScope = new Map<string, Set<PermissionKey>>();
  for (const tool of catalog) {
    const permissions = byScope.get(tool.requiredScope) ?? new Set<PermissionKey>();
    permissions.add(tool.requiredPermission);
    byScope.set(tool.requiredScope, permissions);
  }

  const out: Record<string, readonly PermissionKey[]> = {};
  for (const [scope, permissions] of byScope.entries()) {
    out[scope] = Array.from(permissions);
  }
  return out;
}
