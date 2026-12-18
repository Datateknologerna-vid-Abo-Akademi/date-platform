import type { AssociationConfig } from "@associations/schema";
import {
  type AuthActor,
  canAccessAdmin,
  hasAnyPermission,
  type PermissionKey,
} from "@/platform/permissions";
import { isLocalHostname } from "@/platform/routing/local-host";
import {
  constantTimeEqual,
  fromBase64UrlSafe,
  hmacSha256,
  sha256Base64Url,
  toBase64Url,
  toHex,
} from "@/platform/security/encoding";

export const MCP_SUPPORTED_VERSIONS = ["2025-06-18", "2026-07-28"] as const;
export const MCP_MAX_BODY_BYTES = 256 * 1024;

/**
 * Permanently excluded apps that NEVER expose MCP scopes or tools
 * (parity with `agentaccess/tests/test_scopes_and_privacy.py`).
 */
export const FORBIDDEN_MCP_APPS = new Set([
  "harassment",
  "feedback",
  "alumni",
  "admin",
  "auth",
  "sessions",
  "oauth2_provider",
  "agentaccess",
]);

export type ScopeAction = "read" | "write" | "delete";

export interface ExposedAppDefinition {
  app: string;
  featureFlag?: keyof AssociationConfig["features"];
  actions: ScopeAction[];
}

const EXPOSED_APP_DEFINITIONS: ExposedAppDefinition[] = [
  { app: "news", featureFlag: "news", actions: ["read", "write", "delete"] },
  { app: "staticpages", featureFlag: "pages", actions: ["read", "write", "delete"] },
  { app: "events", featureFlag: "events", actions: ["read"] },
  { app: "polls", featureFlag: "polls", actions: ["read"] },
  { app: "booking", featureFlag: "booking", actions: ["read"] },
  { app: "expenses", featureFlag: "expenses", actions: ["read"] },
  { app: "attendance", featureFlag: "attendance", actions: ["read"] },
  { app: "ctf", featureFlag: "ctf", actions: ["read", "write", "delete"] },
  { app: "gallery", featureFlag: "gallery", actions: ["read"] },
  { app: "publications", featureFlag: "publications", actions: ["read"] },
  { app: "members", actions: ["read", "write"] },
  { app: "ads", featureFlag: "ads", actions: ["read", "write", "delete"] },
  { app: "archive", featureFlag: "archive", actions: ["read"] },
  { app: "billing", featureFlag: "billing", actions: ["read"] },
  { app: "exambank", featureFlag: "exambank", actions: ["read"] },
  { app: "functionaries", featureFlag: "functionaries", actions: ["read", "write"] },
  { app: "instagram", featureFlag: "instagram", actions: ["read", "write", "delete"] },
  { app: "lucia", featureFlag: "lucia", actions: ["read", "write"] },
];

export function getExposedAppLabels(association: AssociationConfig): string[] {
  return EXPOSED_APP_DEFINITIONS.filter((def) => {
    if (FORBIDDEN_MCP_APPS.has(def.app)) return false;
    if (def.featureFlag && !association.features[def.featureFlag]) return false;
    return true;
  }).map((def) => def.app);
}

export function getAllScopeDescriptions(association: AssociationConfig): Record<string, string> {
  const exposed = new Set(getExposedAppLabels(association));
  const out: Record<string, string> = {};
  for (const def of EXPOSED_APP_DEFINITIONS) {
    if (!exposed.has(def.app)) continue;
    for (const action of def.actions) {
      out[`${action}:${def.app}`] = `${action} access to ${def.app}`;
    }
  }
  return out;
}

const SCOPE_REQUIRED_PERMISSIONS: Record<string, readonly PermissionKey[]> = {
  "read:news": ["news.post.view"],
  "write:news": ["news.post.add", "news.post.change"],
  "delete:news": ["news.post.delete"],
  "read:staticpages": ["pages.page.view", "pages.navigation.view"],
  "write:staticpages": ["pages.page.add", "pages.page.change"],
  "delete:staticpages": ["pages.page.delete"],
  "read:events": ["events.event.view", "events.registration.view"],
  "read:polls": ["polls.poll.view"],
  "read:booking": ["booking.booking.view", "booking.room.view"],
  "read:expenses": ["expenses.claim.view"],
  "read:attendance": ["attendance.event.view"],
  "read:ctf": ["ctf.event.view", "ctf.flag.view"],
  "write:ctf": ["ctf.event.add", "ctf.event.change", "ctf.flag.add"],
  "delete:ctf": ["ctf.flag.delete"],
  "read:gallery": ["gallery.album.view"],
  "read:publications": ["publications.collection.view", "publications.file.view"],
  "read:members": ["members.member.view"],
  "write:members": ["members.member.change"],
  "read:ads": ["ads.banner.view"],
  "write:ads": ["ads.banner.change"],
  "delete:ads": ["ads.banner.change"],
  "read:archive": ["archive.collection.view", "archive.document.view"],
  "read:billing": ["billing.config.view", "billing.invoice.view"],
  "read:exambank": ["exambank.archive.view", "exambank.file.view"],
  "read:functionaries": ["functionaries.role.view", "functionaries.assignment.view"],
  "write:functionaries": [
    "functionaries.role.add",
    "functionaries.role.change",
    "functionaries.assignment.add",
  ],
  "read:instagram": ["instagram.embed.view"],
  "write:instagram": ["instagram.embed.change"],
  "delete:instagram": ["instagram.embed.change"],
  "read:lucia": ["lucia.candidate.view"],
  "write:lucia": ["lucia.candidate.change"],
};

export function canActorUseAgentAccess(actor: AuthActor | null): boolean {
  if (!actor?.isActive) return false;
  if (!canAccessAdmin(actor)) return false;
  if (actor.twoFactorEnabled && !actor.twoFactorVerified) return false;
  return true;
}

export function getGrantableScopeDescriptionsForActor(
  actor: AuthActor | null,
  association: AssociationConfig,
): Record<string, string> {
  if (!canActorUseAgentAccess(actor)) {
    return {};
  }
  const all = getAllScopeDescriptions(association);
  const out: Record<string, string> = {};
  for (const [scope, description] of Object.entries(all)) {
    const required = SCOPE_REQUIRED_PERMISSIONS[scope];
    if (!required || hasAnyPermission(actor, required)) {
      out[scope] = description;
    }
  }
  return out;
}

export function filterGrantableScopesForActor(
  scopes: readonly string[],
  actor: AuthActor | null,
  association: AssociationConfig,
): string[] {
  const grantable = getGrantableScopeDescriptionsForActor(actor, association);
  return Array.from(new Set(scopes.filter((scope) => scope in grantable)));
}

export function hasScopePermissionForActor(actor: AuthActor | null, scope: string): boolean {
  if (!canActorUseAgentAccess(actor)) return false;
  const required = SCOPE_REQUIRED_PERMISSIONS[scope];
  if (!required) return false;
  return hasAnyPermission(actor, required);
}

export function parseAgentScope(
  rawScope: string,
  association: AssociationConfig,
): { action: ScopeAction; app: string } | null {
  const parts = rawScope.trim().split(":");
  if (parts.length !== 2) return null;
  const [action, app] = parts;
  if (!action || !app) return null;
  if (action !== "read" && action !== "write" && action !== "delete") return null;
  if (FORBIDDEN_MCP_APPS.has(app)) return null;

  const def = EXPOSED_APP_DEFINITIONS.find((d) => d.app === app);
  if (!def) return null;
  if (def.featureFlag && !association.features[def.featureFlag]) return null;
  if (!def.actions.includes(action)) return null;
  return { action, app };
}

/**
 * Derives an opaque, per-token HMAC-SHA256 handle (`m_<12 hex>` for members,
 * `h_<12 hex>` for other objects) so PKs never leak and handles cannot be linked
 * across different tokens (`test_handle_stability_non_linkability_and_no_pk_leak`).
 */
export async function deriveOpaqueHandle(
  tokenHandleKey: string,
  namespace: string,
  targetId: string,
): Promise<string> {
  const sig = await hmacSha256(tokenHandleKey, `${namespace}:${targetId}`);
  const hex = toHex(sig).slice(0, 12);
  const prefix = namespace === "members.member" ? "m_" : "h_";
  return `${prefix}${hex}`;
}

/**
 * Audit-argument sanitizer (`agentaccess/privacy.py::sanitize_arguments_for_audit`):
 * strips all free-text, PII, slugs, credentials, and secrets so audit records never store PII.
 */
export function sanitizeArgumentsForAudit(args: Record<string, unknown>): string {
  const safeAllowlist = new Set(["limit", "offset", "page"]);
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(args)) {
    if (safeAllowlist.has(key) && typeof val === "number" && Number.isFinite(val)) {
      cleaned[key] = val;
    }
  }
  return JSON.stringify(cleaned);
}

const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

/**
 * Verifies OAuth 2.1 PKCE S256 (`BASE64URL(SHA256(code_verifier)) === code_challenge`).
 */
export async function verifyPkceS256(
  codeVerifier: string,
  codeChallenge: string,
): Promise<boolean> {
  if (!codeVerifier || !codeChallenge) return false;
  if (!PKCE_VERIFIER_RE.test(codeVerifier)) return false;
  return constantTimeEqual(await sha256Base64Url(codeVerifier), codeChallenge);
}

/**
 * Secret-stripped serializers enforcing `agentaccess/tests/test_bridge_policy.py`:
 * - Events never expose `passcode`
 * - CTF flags never expose `flag` or `solution`
 * - Polls never expose voter lists
 * - Bookings never expose submitter title/purpose/email/name (only opaque `author_handle`)
 */
export function serializeEventForAgent(event: {
  id: string;
  slug: string;
  titleSv: string;
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpEnabled: boolean;
  signUpMaxParticipants: number;
}) {
  return {
    id: event.id,
    slug: event.slug,
    title: event.titleSv,
    event_date_start: event.eventDateStart.toISOString(),
    event_date_end: event.eventDateEnd.toISOString(),
    sign_up_enabled: event.signUpEnabled,
    max_participants: event.signUpMaxParticipants,
  };
}

export function serializeCtfFlagForAgent(flag: {
  id: string;
  ctfId: string;
  slug: string;
  title: string;
  solvedAt: Date | null;
}) {
  return {
    id: flag.id,
    ctf_id: flag.ctfId,
    slug: flag.slug,
    title: flag.title,
    solved: flag.solvedAt !== null,
  };
}

export async function serializeBookingForAgent(
  booking: {
    id: string;
    roomId: string;
    authorId: string | null;
    startsAt: Date;
    endsAt: Date;
    status: string;
  },
  tokenHandleKey: string,
) {
  return {
    handle: await deriveOpaqueHandle(tokenHandleKey, "booking.booking", booking.id),
    room_id: booking.roomId,
    author_handle: booking.authorId
      ? await deriveOpaqueHandle(tokenHandleKey, "members.member", booking.authorId)
      : null,
    starts_at: booking.startsAt.toISOString(),
    ends_at: booking.endsAt.toISOString(),
    status: booking.status,
  };
}

export function serializeBookableRoomForAgent(room: {
  id: string;
  slug: string;
  nameSv: string;
  nameEn: string | null;
  bookableFromMinutes: number | null;
  bookableUntilMinutes: number | null;
  isActive: boolean;
}) {
  return {
    id: room.id,
    slug: room.slug,
    name_sv: room.nameSv,
    name_en: room.nameEn,
    bookable_from_minutes: room.bookableFromMinutes,
    bookable_until_minutes: room.bookableUntilMinutes,
    is_active: room.isActive,
  };
}

export async function serializeExpenseClaimForAgent(
  claim: {
    id: string;
    submittedById: string | null;
    amountCents: number;
    paymentMethod: string;
    status: string;
    signedAt: Date | null;
    paidAt: Date | null;
    createdAt: Date;
  },
  tokenHandleKey: string,
) {
  return {
    handle: await deriveOpaqueHandle(tokenHandleKey, "expenses.claim", claim.id),
    submitter_handle: claim.submittedById
      ? await deriveOpaqueHandle(tokenHandleKey, "members.member", claim.submittedById)
      : null,
    amount_cents: claim.amountCents,
    payment_method: claim.paymentMethod,
    status: claim.status,
    is_signed: claim.signedAt !== null,
    is_paid: claim.paidAt !== null,
    created_at: claim.createdAt.toISOString(),
  };
}

export function serializeAttendanceEventForAgent(event: {
  id: string;
  slug: string;
  title: string;
  startAt: Date;
  endAt: Date | null;
  allowNonMembers: boolean;
}) {
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    start_at: event.startAt.toISOString(),
    end_at: event.endAt ? event.endAt.toISOString() : null,
    allow_non_members: event.allowNonMembers,
  };
}

export function serializePublicationCollectionForAgent(collection: {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  accessMode: string;
  isActive: boolean;
}) {
  return {
    id: collection.id,
    slug: collection.slug,
    title_sv: collection.titleSv,
    title_en: collection.titleEn,
    access_mode: collection.accessMode,
    is_active: collection.isActive,
  };
}

export async function serializeMemberForAgent(
  member: {
    id: string;
    isActive: boolean;
    membershipTypeName: string | null;
    yearOfAdmission: number | null;
    archiveAccessEligible: boolean;
  },
  tokenHandleKey: string,
) {
  return {
    handle: await deriveOpaqueHandle(tokenHandleKey, "members.member", member.id),
    is_active: member.isActive,
    membership_type: member.membershipTypeName,
    year_of_admission: member.yearOfAdmission,
    archive_access_eligible: member.archiveAccessEligible,
  };
}

export async function serializeBillingInvoiceForAgent(
  invoice: {
    id: string;
    eventId: string;
    attendeeId: string;
    invoiceNumber: string;
    referenceNumber: string;
    amountCents: number;
    currency: string;
    invoiceDate: Date;
    dueDate: Date;
    createdAt: Date;
  },
  tokenHandleKey: string,
) {
  return {
    id: invoice.id,
    event_id: invoice.eventId,
    attendee_handle: await deriveOpaqueHandle(
      tokenHandleKey,
      "events.attendee",
      invoice.attendeeId,
    ),
    invoice_number: invoice.invoiceNumber,
    reference_number: invoice.referenceNumber,
    amount_cents: invoice.amountCents,
    currency: invoice.currency,
    invoice_date: invoice.invoiceDate.toISOString(),
    due_date: invoice.dueDate.toISOString(),
    created_at: invoice.createdAt.toISOString(),
  };
}

export function encodeMcpCursor(offset: number): string {
  const safeOffset = Math.max(0, Math.floor(offset));
  return toBase64Url(new TextEncoder().encode(JSON.stringify({ o: safeOffset })));
}

export function decodeMcpCursor(cursor: unknown): number | null {
  if (cursor === undefined || cursor === null || cursor === "") return 0;
  if (typeof cursor !== "string" || cursor.length > 256) return null;
  const decoded = fromBase64UrlSafe(cursor.trim());
  if (!decoded) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(decoded));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const offset = (parsed as { o?: unknown }).o;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 100_000) {
      return null;
    }
    return offset;
  } catch {
    return null;
  }
}

export function getCanonicalMcpResourceUrl(originOrSiteUrl: string): string {
  const parsed = new URL(originOrSiteUrl);
  return `${parsed.origin}/mcp`;
}

function normalizeResourceIndicator(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("#") || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || parsed.search || parsed.hash) return null;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

/**
 * Validates RFC 8707 `resource` indicator(s) against the canonical MCP resource URL.
 * When `rawResource` is `undefined`, the indicator is omitted and treated as valid.
 * When supplied (including empty string or array), every value must match `canonicalResourceUrl`.
 */
export function isValidMcpResourceIndicator(
  rawResource: string | readonly string[] | undefined,
  canonicalResourceUrl: string,
): boolean {
  if (rawResource === undefined) return true;
  const canonical = normalizeResourceIndicator(canonicalResourceUrl);
  if (!canonical) return false;
  const values = typeof rawResource === "string" ? [rawResource] : rawResource;
  if (values.length === 0) return false;
  return values.every((value) => normalizeResourceIndicator(value) === canonical);
}

export interface ScopeGroup {
  app: string;
  scopes: string[];
}

export function groupScopesByApp(scopes: readonly string[]): ScopeGroup[] {
  const groups = new Map<string, string[]>();
  for (const scope of scopes) {
    const parts = scope.split(":");
    const app = parts.length === 2 && parts[1] ? parts[1] : "other";
    const list = groups.get(app);
    if (list) {
      if (!list.includes(scope)) list.push(scope);
    } else {
      groups.set(app, [scope]);
    }
  }
  const actionRank = (scope: string): number => {
    if (scope.startsWith("read:")) return 0;
    if (scope.startsWith("write:")) return 1;
    if (scope.startsWith("delete:")) return 2;
    return 3;
  };
  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([app, appScopes]) => ({
      app,
      scopes: [...appScopes].sort((a, b) => actionRank(a) - actionRank(b) || a.localeCompare(b)),
    }));
}

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
}

const READ_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
};

const CREATE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
};

const UPDATE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
};

const DELETE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
};

function listInputSchema(extraProperties: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      search: { type: "string" },
      cursor: { type: "string" },
      limit: { type: "integer" },
      ...extraProperties,
    },
  };
}

export interface McpToolDescriptor {
  name: string;
  requiredScope: string;
  requiredPermission: PermissionKey;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}

export const MCP_TOOL_CATALOG: readonly McpToolDescriptor[] = [
  // Events
  {
    name: "events_event_list",
    requiredScope: "read:events",
    requiredPermission: "events.event.view",
    description: "List upcoming and published events (secrets stripped).",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "events_event_get",
    requiredScope: "read:events",
    requiredPermission: "events.event.view",
    description: "Get a single event by id or slug (secrets stripped).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  // News
  {
    name: "news_post_list",
    requiredScope: "read:news",
    requiredPermission: "news.post.view",
    description: "List news posts.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "news_post_get",
    requiredScope: "read:news",
    requiredPermission: "news.post.view",
    description: "Get a single news post by id or slug.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "news_post_create",
    requiredScope: "write:news",
    requiredPermission: "news.post.add",
    description: "Create a news post draft (setting publish=true also requires news.post.publish).",
    inputSchema: {
      type: "object",
      required: ["slug", "title_sv", "body_sv"],
      properties: {
        slug: { type: "string" },
        title_sv: { type: "string" },
        title_en: { type: "string" },
        title_fi: { type: "string" },
        body_sv: { type: "string" },
        body_en: { type: "string" },
        body_fi: { type: "string" },
        publish: { type: "boolean" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "news_post_update",
    requiredScope: "write:news",
    requiredPermission: "news.post.change",
    description:
      "Update an existing news post by id (changing publish status requires news.post.publish).",
    inputSchema: {
      type: "object",
      required: ["id", "slug", "title_sv", "body_sv"],
      properties: {
        id: { type: "string" },
        slug: { type: "string" },
        title_sv: { type: "string" },
        title_en: { type: "string" },
        title_fi: { type: "string" },
        body_sv: { type: "string" },
        body_en: { type: "string" },
        body_fi: { type: "string" },
        publish: { type: "boolean" },
      },
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: "news_post_delete",
    requiredScope: "delete:news",
    requiredPermission: "news.post.delete",
    description: "Delete a news post by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: DELETE_ANNOTATIONS,
  },
  // Static pages & navigation
  {
    name: "staticpages_staticpage_list",
    requiredScope: "read:staticpages",
    requiredPermission: "pages.page.view",
    description: "List static pages.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "staticpages_page_get",
    requiredScope: "read:staticpages",
    requiredPermission: "pages.page.view",
    description: "Get a single static page by id or slug.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "staticpages_navigation_list",
    requiredScope: "read:staticpages",
    requiredPermission: "pages.navigation.view",
    description: "List site navigation items.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "staticpages_staticpage_create",
    requiredScope: "write:staticpages",
    requiredPermission: "pages.page.add",
    description: "Create a static page.",
    inputSchema: {
      type: "object",
      required: ["slug", "title_sv", "body_sv"],
      properties: {
        slug: { type: "string" },
        title_sv: { type: "string" },
        title_en: { type: "string" },
        title_fi: { type: "string" },
        body_sv: { type: "string" },
        body_en: { type: "string" },
        body_fi: { type: "string" },
        members_only: { type: "boolean" },
        published: { type: "boolean" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "staticpages_staticpage_update",
    requiredScope: "write:staticpages",
    requiredPermission: "pages.page.change",
    description: "Update an existing static page by id.",
    inputSchema: {
      type: "object",
      required: ["id", "slug", "title_sv", "body_sv"],
      properties: {
        id: { type: "string" },
        slug: { type: "string" },
        title_sv: { type: "string" },
        title_en: { type: "string" },
        title_fi: { type: "string" },
        body_sv: { type: "string" },
        body_en: { type: "string" },
        body_fi: { type: "string" },
        members_only: { type: "boolean" },
        published: { type: "boolean" },
      },
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: "staticpages_staticpage_delete",
    requiredScope: "delete:staticpages",
    requiredPermission: "pages.page.delete",
    description: "Delete a static page by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: DELETE_ANNOTATIONS,
  },
  // Polls
  {
    name: "polls_question_list",
    requiredScope: "read:polls",
    requiredPermission: "polls.poll.view",
    description: "List poll questions (without voter lists).",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "polls_poll_get",
    requiredScope: "read:polls",
    requiredPermission: "polls.poll.view",
    description: "Get a single poll and its choices by id (without voter lists).",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  // Booking
  {
    name: "booking_booking_list",
    requiredScope: "read:booking",
    requiredPermission: "booking.booking.view",
    description: "List room bookings with opaque member handles and no submitter PII.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "booking_booking_get",
    requiredScope: "read:booking",
    requiredPermission: "booking.booking.view",
    description: "Get a single room booking by opaque handle (no submitter PII).",
    inputSchema: {
      type: "object",
      required: ["handle"],
      properties: { handle: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "booking_room_list",
    requiredScope: "read:booking",
    requiredPermission: "booking.room.view",
    description: "List bookable rooms (access codes stripped).",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "booking_room_get",
    requiredScope: "read:booking",
    requiredPermission: "booking.room.view",
    description: "Get a bookable room by id or slug (access codes stripped).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  // Expenses (pseudonymous read-only)
  {
    name: "expenses_claim_list",
    requiredScope: "read:expenses",
    requiredPermission: "expenses.claim.view",
    description:
      "List expense claims with opaque handles and no IBAN, recipient name, or free-text PII.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "expenses_claim_get",
    requiredScope: "read:expenses",
    requiredPermission: "expenses.claim.view",
    description:
      "Get an expense claim by opaque handle with no IBAN, recipient name, or free-text PII.",
    inputSchema: {
      type: "object",
      required: ["handle"],
      properties: { handle: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  // Attendance
  {
    name: "attendance_event_list",
    requiredScope: "read:attendance",
    requiredPermission: "attendance.event.view",
    description: "List attendance events (check-in secrets stripped).",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "attendance_event_get",
    requiredScope: "read:attendance",
    requiredPermission: "attendance.event.view",
    description: "Get an attendance event by id or slug (check-in secrets stripped).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  // CTF
  {
    name: "ctf_event_list",
    requiredScope: "read:ctf",
    requiredPermission: "ctf.event.view",
    description: "List CTF events.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "ctf_event_get",
    requiredScope: "read:ctf",
    requiredPermission: "ctf.event.view",
    description: "Get a CTF event and non-secret flag summaries by id or slug.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "ctf_flag_list",
    requiredScope: "read:ctf",
    requiredPermission: "ctf.flag.view",
    description: "List CTF flags without secret flag strings or solutions.",
    inputSchema: listInputSchema({ ctf_id: { type: "string" } }),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "ctf_event_create",
    requiredScope: "write:ctf",
    requiredPermission: "ctf.event.add",
    description: "Create a CTF event.",
    inputSchema: {
      type: "object",
      required: ["slug", "title_sv", "start_date", "end_date"],
      properties: {
        slug: { type: "string" },
        title_sv: { type: "string" },
        content_sv: { type: "string" },
        start_date: { type: "string" },
        end_date: { type: "string" },
        publish: { type: "boolean" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "ctf_event_update",
    requiredScope: "write:ctf",
    requiredPermission: "ctf.event.change",
    description: "Update an existing CTF event by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        title_sv: { type: "string" },
        content_sv: { type: "string" },
        start_date: { type: "string" },
        end_date: { type: "string" },
        published: { type: "boolean" },
      },
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: "ctf_flag_create",
    requiredScope: "write:ctf",
    requiredPermission: "ctf.flag.add",
    description: "Create a CTF flag on a CTF event.",
    inputSchema: {
      type: "object",
      required: ["ctf_id", "slug", "title", "flag_value"],
      properties: {
        ctf_id: { type: "string" },
        slug: { type: "string" },
        title: { type: "string" },
        flag_value: { type: "string" },
        clues: { type: "string" },
        solution: { type: "string" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "ctf_flag_delete",
    requiredScope: "delete:ctf",
    requiredPermission: "ctf.flag.delete",
    description: "Delete a CTF flag by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: DELETE_ANNOTATIONS,
  },
  // Gallery
  {
    name: "gallery_album_list",
    requiredScope: "read:gallery",
    requiredPermission: "gallery.album.view",
    description: "List gallery albums.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "gallery_album_get",
    requiredScope: "read:gallery",
    requiredPermission: "gallery.album.view",
    description: "Get a gallery album by id or slug.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  // Publications
  {
    name: "publications_collection_list",
    requiredScope: "read:publications",
    requiredPermission: "publications.collection.view",
    description: "List publication collections (passwords stripped).",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "publications_collection_get",
    requiredScope: "read:publications",
    requiredPermission: "publications.collection.view",
    description: "Get a publication collection by id or slug (passwords stripped).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "publications_issue_list",
    requiredScope: "read:publications",
    requiredPermission: "publications.file.view",
    description: "List publication issues.",
    inputSchema: listInputSchema({ collection_id: { type: "string" } }),
    annotations: READ_ANNOTATIONS,
  },
  // Members (pseudonymous, object-scoped)
  {
    name: "members_member_list",
    requiredScope: "read:members",
    requiredPermission: "members.member.view",
    description:
      "List members using opaque per-token handles and no personal identity fields, respecting object scope.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "members_member_get",
    requiredScope: "read:members",
    requiredPermission: "members.member.view",
    description:
      "Get a member by opaque per-token handle (m_...) without personal identity fields, respecting object scope.",
    inputSchema: {
      type: "object",
      required: ["handle"],
      properties: { handle: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "members_member_activate",
    requiredScope: "write:members",
    requiredPermission: "members.member.change",
    description: "Activate a member account by opaque handle (m_...).",
    inputSchema: {
      type: "object",
      required: ["handle"],
      properties: { handle: { type: "string" } },
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: "members_member_deactivate",
    requiredScope: "write:members",
    requiredPermission: "members.member.change",
    description:
      "Deactivate a member account by opaque handle (m_...), never allowing self-deactivation.",
    inputSchema: {
      type: "object",
      required: ["handle"],
      properties: { handle: { type: "string" } },
    },
    annotations: DELETE_ANNOTATIONS,
  },
  // Ads
  {
    name: "ads_banner_list",
    requiredScope: "read:ads",
    requiredPermission: "ads.banner.view",
    description: "List sponsor ad banners.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "ads_banner_get",
    requiredScope: "read:ads",
    requiredPermission: "ads.banner.view",
    description: "Get a sponsor ad banner by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "ads_adurl_create",
    requiredScope: "write:ads",
    requiredPermission: "ads.banner.change",
    description: "Create a sponsor ad banner URL.",
    inputSchema: {
      type: "object",
      required: ["ad_url"],
      properties: {
        ad_url: { type: "string" },
        target_url: { type: "string" },
        title: { type: "string" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "ads_banner_update",
    requiredScope: "write:ads",
    requiredPermission: "ads.banner.change",
    description: "Update an existing sponsor ad banner by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        target_url: { type: "string" },
        image_url: { type: "string" },
        is_active: { type: "boolean" },
        sort_order: { type: "integer" },
      },
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: "ads_banner_delete",
    requiredScope: "delete:ads",
    requiredPermission: "ads.banner.change",
    description: "Delete a sponsor ad banner by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: DELETE_ANNOTATIONS,
  },
  // Archive
  {
    name: "archive_collection_list",
    requiredScope: "read:archive",
    requiredPermission: "archive.collection.view",
    description: "List archive collections.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "archive_collection_get",
    requiredScope: "read:archive",
    requiredPermission: "archive.collection.view",
    description: "Get an archive collection by id or slug.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "archive_document_list",
    requiredScope: "read:archive",
    requiredPermission: "archive.document.view",
    description: "List archive documents.",
    inputSchema: listInputSchema({ collection_id: { type: "string" } }),
    annotations: READ_ANNOTATIONS,
  },
  // Billing
  {
    name: "billing_config_list",
    requiredScope: "read:billing",
    requiredPermission: "billing.config.view",
    description: "List event billing configurations.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "billing_config_get",
    requiredScope: "read:billing",
    requiredPermission: "billing.config.view",
    description: "Get an event billing configuration by id or event_id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, event_id: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "billing_invoice_list",
    requiredScope: "read:billing",
    requiredPermission: "billing.invoice.view",
    description: "List event invoices with opaque attendee handles and no attendee PII.",
    inputSchema: listInputSchema({ event_id: { type: "string" } }),
    annotations: READ_ANNOTATIONS,
  },
  // Exambank
  {
    name: "exambank_archive_list",
    requiredScope: "read:exambank",
    requiredPermission: "exambank.archive.view",
    description: "List exam bank course archives (passwords stripped).",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "exambank_archive_get",
    requiredScope: "read:exambank",
    requiredPermission: "exambank.archive.view",
    description: "Get an exam bank archive by id or slug.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "exambank_file_list",
    requiredScope: "read:exambank",
    requiredPermission: "exambank.file.view",
    description: "List exam bank files.",
    inputSchema: listInputSchema({ archive_id: { type: "string" } }),
    annotations: READ_ANNOTATIONS,
  },
  // Functionaries
  {
    name: "functionaries_role_list",
    requiredScope: "read:functionaries",
    requiredPermission: "functionaries.role.view",
    description: "List functionary roles.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "functionaries_role_get",
    requiredScope: "read:functionaries",
    requiredPermission: "functionaries.role.view",
    description: "Get a functionary role by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "functionaries_assignment_list",
    requiredScope: "read:functionaries",
    requiredPermission: "functionaries.assignment.view",
    description: "List functionary assignments with opaque member handles.",
    inputSchema: listInputSchema({ year: { type: "integer" }, role_id: { type: "string" } }),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "functionaries_role_create",
    requiredScope: "write:functionaries",
    requiredPermission: "functionaries.role.add",
    description: "Create a functionary role.",
    inputSchema: {
      type: "object",
      required: ["title_sv"],
      properties: {
        title_sv: { type: "string" },
        title_en: { type: "string" },
        title_fi: { type: "string" },
        is_board: { type: "boolean" },
        is_tutor: { type: "boolean" },
        sort_order: { type: "integer" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "functionaries_role_update",
    requiredScope: "write:functionaries",
    requiredPermission: "functionaries.role.change",
    description: "Update a functionary role by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        title_sv: { type: "string" },
        title_en: { type: "string" },
        title_fi: { type: "string" },
        is_board: { type: "boolean" },
        is_tutor: { type: "boolean" },
        sort_order: { type: "integer" },
      },
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: "functionaries_assignment_create",
    requiredScope: "write:functionaries",
    requiredPermission: "functionaries.assignment.add",
    description: "Create a functionary assignment for a role and year.",
    inputSchema: {
      type: "object",
      required: ["role_id", "display_name", "year"],
      properties: {
        role_id: { type: "string" },
        display_name: { type: "string" },
        year: { type: "integer" },
        member_handle: { type: "string" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  // Instagram
  {
    name: "instagram_embed_list",
    requiredScope: "read:instagram",
    requiredPermission: "instagram.embed.view",
    description: "List Instagram post embeds.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "instagram_embed_get",
    requiredScope: "read:instagram",
    requiredPermission: "instagram.embed.view",
    description: "Get an Instagram post embed by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "instagram_embed_create",
    requiredScope: "write:instagram",
    requiredPermission: "instagram.embed.change",
    description: "Create an Instagram post embed.",
    inputSchema: {
      type: "object",
      required: ["embed_url"],
      properties: {
        embed_url: { type: "string" },
        image_url: { type: "string" },
        caption: { type: "string" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "instagram_embed_delete",
    requiredScope: "delete:instagram",
    requiredPermission: "instagram.embed.change",
    description: "Delete an Instagram post embed by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    annotations: DELETE_ANNOTATIONS,
  },
  // Lucia
  {
    name: "lucia_candidate_list",
    requiredScope: "read:lucia",
    requiredPermission: "lucia.candidate.view",
    description: "List Lucia candidates.",
    inputSchema: listInputSchema(),
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "lucia_candidate_get",
    requiredScope: "read:lucia",
    requiredPermission: "lucia.candidate.view",
    description: "Get a Lucia candidate by id or slug.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, slug: { type: "string" } },
    },
    annotations: READ_ANNOTATIONS,
  },
  {
    name: "lucia_candidate_create",
    requiredScope: "write:lucia",
    requiredPermission: "lucia.candidate.change",
    description: "Create a Lucia candidate.",
    inputSchema: {
      type: "object",
      required: ["slug", "title"],
      properties: {
        slug: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        img_url: { type: "string" },
        poll_url: { type: "string" },
        published: { type: "boolean" },
      },
    },
    annotations: CREATE_ANNOTATIONS,
  },
  {
    name: "lucia_candidate_update",
    requiredScope: "write:lucia",
    requiredPermission: "lucia.candidate.change",
    description: "Update an existing Lucia candidate by id.",
    inputSchema: {
      type: "object",
      required: ["id", "slug", "title"],
      properties: {
        id: { type: "string" },
        slug: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        img_url: { type: "string" },
        poll_url: { type: "string" },
        published: { type: "boolean" },
      },
    },
    annotations: UPDATE_ANNOTATIONS,
  },
];

export function listAvailableMcpToolsForAssociation(
  association: AssociationConfig,
  grantedScopes: ReadonlySet<string>,
): McpToolDescriptor[] {
  return MCP_TOOL_CATALOG.filter(
    (tool) =>
      parseAgentScope(tool.requiredScope, association) !== null &&
      grantedScopes.has(tool.requiredScope),
  );
}

export function isSafeOauthRedirectUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("#")) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return Boolean(parsed.hostname);
    if (parsed.protocol === "http:") {
      return isLocalHostname(parsed.hostname, { allowSubdomains: false });
    }
    return false;
  } catch {
    return false;
  }
}
