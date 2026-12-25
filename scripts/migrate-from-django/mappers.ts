import { createHash, randomBytes } from "node:crypto";
import {
  type AssociationId,
  defaultAssociationConfig,
  isRegisteredAssociationId,
  resolveAssociationConfig,
} from "@associations/index";
import type { PermissionProfile } from "@associations/schema";
import { PERMISSION_CATALOGUE, type PermissionKey } from "../../src/platform/permissions/catalogue";
import {
  bytesToBase64,
  bytesToBase64UrlNoPad,
  decodeLegacyBinaryField,
  type EncryptedTwoFactorEntry,
  encryptTwoFactorPayloadsForDump,
  normalizeWebAuthnTransports,
} from "./auth-factors";
import { resolveLegacyCodename } from "./legacy-permissions";
import type { DjangoDumpObject, MappedSqlStatement, MigrationReport } from "./types";

function sqlLiteral(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) {
    return "NULL";
  }
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  return `'${value.replace(/'/g, "''")}'`;
}

function sha256HexForImport(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

type SqlValue = string | number | boolean | null;

const D1_STATEMENT_BYTE_BUDGET = 70_000;
const D1_LONG_LITERAL_THRESHOLD = 20_000;
const D1_CHUNK_SQL_LITERAL_BUDGET = 50_000;

const UTF8_ENCODER = new TextEncoder();

function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).length;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Allows `http://`, `https://`, or safe root-relative `/` URLs (rejecting
 * protocol-relative `//`, `/\`, backslashes, control characters, and unsafe
 * schemes like `javascript:` or `data:`).
 */
function sanitizeImportedUrl(
  raw: string | null | undefined,
  options?: { allowFragment?: boolean },
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || hasControlChar(trimmed)) return null;
  if (options?.allowFragment && trimmed.startsWith("#")) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.includes("\\")) {
      return null;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function chunkTextForSql(value: string, maxLiteralBytes = D1_CHUNK_SQL_LITERAL_BUDGET): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = start;
    // Include the two surrounding quotes in the literal budget.
    let literalBytes = 2;
    while (end < value.length) {
      const codePoint = value.codePointAt(end) ?? 0;
      const width = codePoint > 0xffff ? 2 : 1;
      const bytes =
        codePoint === 0x27
          ? 2
          : codePoint <= 0x7f
            ? 1
            : codePoint <= 0x7ff
              ? 2
              : codePoint <= 0xffff
                ? 3
                : 4;
      if (literalBytes + bytes > maxLiteralBytes && end > start) break;
      literalBytes += bytes;
      end += width;
    }
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks.length > 0 ? chunks : [""];
}

interface UpsertSpec {
  table: string;
  columns: string[];
  values: SqlValue[];
  /** Text columns that may be split into multiple UPDATE statements. */
  chunkColumns?: ReadonlySet<string>;
  primaryKeyColumn?: string;
}

/**
 * Emits an idempotent INSERT ... ON CONFLICT DO UPDATE row while keeping every
 * SQL statement under D1's per-statement size limit. Large text values (inline
 * base64 editor images are the common case) are inserted empty and appended
 * with chunked UPDATE statements, so the stored value is byte-for-byte intact.
 */
function pushChunkedUpsert(statements: MappedSqlStatement[], spec: UpsertSpec): void {
  const primaryKeyColumn = spec.primaryKeyColumn ?? "id";
  const primaryKeyIndex = spec.columns.indexOf(primaryKeyColumn);
  if (primaryKeyIndex < 0) {
    throw new Error(`Missing primary key ${primaryKeyColumn} on ${spec.table} upsert`);
  }
  const chunkColumns = spec.chunkColumns ?? new Set<string>();
  const chunkedIndexes = new Set<number>();
  for (let i = 0; i < spec.columns.length; i++) {
    const column = spec.columns[i];
    const value = spec.values[i];
    if (!column || !chunkColumns.has(column) || typeof value !== "string") continue;
    if (utf8ByteLength(sqlLiteral(value)) > D1_LONG_LITERAL_THRESHOLD) {
      chunkedIndexes.add(i);
    }
  }

  const buildInsertSql = (chunked: ReadonlySet<number>): string => {
    const values = spec.values.map((value, index) => (chunked.has(index) ? "" : value));
    const assignments = spec.columns
      .filter((_, index) => index !== primaryKeyIndex)
      .map((column) => `${column} = excluded.${column}`)
      .join(", ");
    return `INSERT INTO ${spec.table} (${spec.columns.join(", ")}) VALUES (${values.map(sqlLiteral).join(", ")}) ON CONFLICT(${primaryKeyColumn}) DO UPDATE SET ${assignments};`;
  };

  let insertSql = buildInsertSql(chunkedIndexes);
  if (utf8ByteLength(insertSql) > D1_STATEMENT_BYTE_BUDGET) {
    const candidates = spec.columns
      .map((column, index) => ({ column, index, value: spec.values[index] }))
      .filter(
        (entry): entry is { column: string; index: number; value: string } =>
          chunkColumns.has(entry.column) &&
          typeof entry.value === "string" &&
          !chunkedIndexes.has(entry.index) &&
          utf8ByteLength(sqlLiteral(entry.value)) > 1_000,
      )
      .sort((a, b) => utf8ByteLength(sqlLiteral(b.value)) - utf8ByteLength(sqlLiteral(a.value)));
    for (const candidate of candidates) {
      chunkedIndexes.add(candidate.index);
      insertSql = buildInsertSql(chunkedIndexes);
      if (utf8ByteLength(insertSql) <= D1_STATEMENT_BYTE_BUDGET) break;
    }
  }

  statements.push({ table: spec.table, sql: insertSql });

  const primaryKeyLiteral = sqlLiteral(spec.values[primaryKeyIndex]);
  for (const index of chunkedIndexes) {
    const value = spec.values[index];
    const column = spec.columns[index];
    if (typeof value !== "string" || !column) continue;
    const chunks = chunkTextForSql(value);
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunkLiteral = sqlLiteral(chunks[chunkIndex]);
      const sql =
        chunkIndex === 0
          ? `UPDATE ${spec.table} SET ${column} = ${chunkLiteral} WHERE ${primaryKeyColumn} = ${primaryKeyLiteral};`
          : `UPDATE ${spec.table} SET ${column} = ${column} || ${chunkLiteral} WHERE ${primaryKeyColumn} = ${primaryKeyLiteral};`;
      statements.push({ table: spec.table, sql });
    }
  }
}

function parseTimestampMs(value: unknown, fallbackMs: number): number {
  if (typeof value === "string" && value.length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return fallbackMs;
}

function parseNullableTimestampMs(value: unknown): number | null {
  if (typeof value === "string" && value.length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asInt(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function asBool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function parseTimeToMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hours = Number.parseInt(match[1] ?? "", 10);
  const minutes = Number.parseInt(match[2] ?? "", 10);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

function toCents(value: unknown): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) : 0;
}

function toNullableCents(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) : null;
}

const LEGACY_INTEGER_PROFILES: Record<number, PermissionProfile> = {
  1: "freshman",
  2: "ordinary",
  3: "supporting",
  4: "senior",
  5: "non_voting",
};

function mapDjangoPermissionProfile(raw: unknown): PermissionProfile | null {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return LEGACY_INTEGER_PROFILES[raw] ?? null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      return LEGACY_INTEGER_PROFILES[Number.parseInt(trimmed, 10)] ?? null;
    }
    const lower = trimmed.toLowerCase();
    if (lower === "freshman" || lower === "gulnabb") return "freshman";
    if (lower === "ordinary" || lower === "ordinary_member") return "ordinary";
    if (lower === "supporting" || lower === "supporting_member") return "supporting";
    if (lower === "senior" || lower === "senior_member") return "senior";
    if (lower === "non_voting" || lower === "non_voting_member") return "non_voting";
  }
  return null;
}

function mapDjangoPollRestriction(raw: unknown): string {
  const legacyOption = typeof raw === "string" ? raw.trim().toUpperCase() : raw;
  if (legacyOption === 1 || legacyOption === "1" || legacyOption === "ANYONE") {
    return "anyone";
  }
  if (legacyOption === 3 || legacyOption === "3" || legacyOption === "ORDINARY_MEMBERS_ONLY") {
    return "ordinary_members";
  }
  if (legacyOption === 4 || legacyOption === "4" || legacyOption === "VOTE_MEMBERS_ONLY") {
    return "voting_members";
  }
  if (legacyOption === 2 || legacyOption === "2" || legacyOption === "MEMBERS_ONLY") {
    return "members";
  }
  // Django's Question.voting_options defaults to ANYONE (1).
  return "anyone";
}

function resolvePermissionRefToLegacyCodename(
  ref: unknown,
  permissionCodenameById: Map<number | string, string>,
): string | null {
  if (typeof ref === "number" || typeof ref === "string") {
    return permissionCodenameById.get(ref) ?? permissionCodenameById.get(String(ref)) ?? null;
  }
  // Django natural key format for auth.Permission: [codename, app_label, model]
  if (Array.isArray(ref) && typeof ref[0] === "string" && typeof ref[1] === "string") {
    return `${ref[1]}.${ref[0]}`;
  }
  return null;
}

function resolveDjangoGroupRef(
  ref: unknown,
  groupById: Map<number | string, string>,
  groupByName: Map<string, string>,
): string | null {
  if (typeof ref === "number" || typeof ref === "string") {
    return groupById.get(ref) ?? groupById.get(String(ref)) ?? groupByName.get(String(ref)) ?? null;
  }
  if (Array.isArray(ref) && typeof ref[0] === "string") {
    return groupByName.get(ref[0]) ?? null;
  }
  return null;
}

/**
 * Deterministic ID generator so repeated migration dry-runs or incremental
 * re-imports against D1 produce identical primary keys (`ON CONFLICT DO UPDATE`).
 */
export function deterministicLegacyId(prefix: string, legacyPk: number | string): string {
  return `legacy_${prefix}_${String(legacyPk)}`;
}

export interface MapDjangoDumpOptions {
  encryptedTwoFactorByUserPk?: ReadonlyMap<string, EncryptedTwoFactorEntry>;
  extraWarnings?: readonly string[];
}

/**
 * Transforms a Django `manage.py dumpdata` array into ordered, idempotent D1 SQL statements.
 * Preserves Django `pbkdf2_sha256` password hashes so members never need forced password resets,
 * imports WebAuthn passkeys (`django_otp_webauthn.webauthncredential`), and (when encrypted via
 * `mapDjangoDumpToD1SqlAsync`) imports TOTP 2FA devices and static backup codes.
 */
export function mapDjangoDumpToD1Sql(
  objects: DjangoDumpObject[],
  associationId: AssociationId,
  nowMs = Date.now(),
  options?: MapDjangoDumpOptions,
): MigrationReport {
  const association = isRegisteredAssociationId(associationId)
    ? resolveAssociationConfig(associationId)
    : { ...defaultAssociationConfig, id: associationId };
  const statements: MappedSqlStatement[] = [];
  const warnings: string[] = [...(options?.extraWarnings ?? [])];
  const encryptedTwoFactorByUserPk = options?.encryptedTwoFactorByUserPk;
  const counts: MigrationReport["counts"] = {
    staffGroups: 0,
    staffGroupPermissions: 0,
    staffGroupMembers: 0,
    memberPermissions: 0,
    membershipTypes: 0,
    subscriptions: 0,
    users: 0,
    subscriptionPayments: 0,
    pollVotes: 0,
    events: 0,
    eventRegistrationFields: 0,
    attendees: 0,
    billingConfigurations: 0,
    invoices: 0,
    staticPages: 0,
    newsCategories: 0,
    newsPosts: 0,
    navigationItems: 0,
    adBanners: 0,
    instagramEmbeds: 0,
    functionaryRoles: 0,
    functionaryAssignments: 0,
    feedbackRecipients: 0,
    feedbackSubmissions: 0,
    feedbackSettings: 0,
    harassmentRecipients: 0,
    harassmentReports: 0,
    galleryAlbums: 0,
    galleryPhotos: 0,
    archiveCollections: 0,
    archiveDocuments: 0,
    examArchives: 0,
    examFiles: 0,
    publicationCollections: 0,
    publicationCollectionAllowedTypes: 0,
    publications: 0,
    pollQuestions: 0,
    pollChoices: 0,
    bookingRooms: 0,
    roomClosures: 0,
    roomBookings: 0,
    bookingSettings: 0,
    expenseClaims: 0,
    expenseReceipts: 0,
    alumniRecipients: 0,
    alumniUpdateTokens: 0,
    attendanceEvents: 0,
    attendanceNonMembers: 0,
    attendanceChanges: 0,
    attendancePolls: 0,
    examBankSettings: 0,
    ctfEvents: 0,
    ctfFlags: 0,
    ctfPostMortems: 0,
    ctfGuesses: 0,
    klotterPosts: 0,
    luciaCandidates: 0,
    twoFactorDevices: 0,
    backupCodes: 0,
    passkeys: 0,
    skipped: 0,
  };

  // 0. Resolve Django contenttypes.ContentType + auth.Permission + auth.Group
  const contentTypeAppById = new Map<number | string, string>();
  for (const obj of objects) {
    if (obj.model === "contenttypes.contenttype") {
      const appLabel = asString(obj.fields.app_label);
      if (appLabel) {
        contentTypeAppById.set(obj.pk, appLabel);
        contentTypeAppById.set(String(obj.pk), appLabel);
      }
    }
  }

  const permissionCodenameById = new Map<number | string, string>();
  for (const obj of objects) {
    if (obj.model !== "auth.permission") continue;
    const codename = asString(obj.fields.codename);
    if (!codename) continue;

    let appLabel = asString(obj.fields.app_label);
    const ct = obj.fields.content_type;
    if (!appLabel && Array.isArray(ct) && typeof ct[0] === "string") {
      appLabel = ct[0];
    } else if (!appLabel && (typeof ct === "number" || typeof ct === "string")) {
      appLabel = contentTypeAppById.get(ct) ?? contentTypeAppById.get(String(ct)) ?? "";
    }

    const fullCodename = appLabel ? `${appLabel}.${codename}` : codename;
    permissionCodenameById.set(obj.pk, fullCodename);
    permissionCodenameById.set(String(obj.pk), fullCodename);
  }

  const hasAuthGroupsOrDirectPerms = objects.some(
    (obj) =>
      obj.model === "auth.group" ||
      (obj.model === "members.member" &&
        Array.isArray(obj.fields.user_permissions) &&
        obj.fields.user_permissions.length > 0),
  );

  if (hasAuthGroupsOrDirectPerms) {
    for (const entry of PERMISSION_CATALOGUE) {
      statements.push({
        table: "permissions",
        sql: `INSERT INTO permissions (key, area, resource, action, label, description, kind, created_at, updated_at) VALUES (${sqlLiteral(entry.key)}, ${sqlLiteral(entry.area)}, ${sqlLiteral(entry.resource)}, ${sqlLiteral(entry.action)}, ${sqlLiteral(entry.label)}, ${sqlLiteral(entry.description)}, ${sqlLiteral(entry.kind)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)}) ON CONFLICT(key) DO UPDATE SET area = excluded.area, resource = excluded.resource, action = excluded.action, label = excluded.label, description = excluded.description, kind = excluded.kind, updated_at = excluded.updated_at;`,
      });
    }
  }

  const groupNames = new Map<number | string, string>();
  const groupIds = new Map<number | string, string>();
  const groupNamesByName = new Map<string, string>();
  const groupIdsByName = new Map<string, string>();
  for (const obj of objects) {
    if (obj.model !== "auth.group") continue;
    const name = asString(obj.fields.name).trim();
    if (!name) continue;
    const groupId = deterministicLegacyId("group", obj.pk);
    const isStaffGroup = association.staffGroups.includes(name);
    groupNames.set(obj.pk, name);
    groupNames.set(String(obj.pk), name);
    groupIds.set(obj.pk, groupId);
    groupIds.set(String(obj.pk), groupId);
    groupNamesByName.set(name, name);
    groupIdsByName.set(name, groupId);

    statements.push({
      table: "staff_groups",
      sql: `INSERT INTO staff_groups (id, legacy_id, name, description, is_system, created_at, updated_at) VALUES (${sqlLiteral(groupId)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(name)}, '', ${sqlLiteral(isStaffGroup)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)}) ON CONFLICT(name) DO UPDATE SET legacy_id = excluded.legacy_id, is_system = excluded.is_system, updated_at = excluded.updated_at;`,
    });
    counts.staffGroups++;

    const rawPerms = Array.isArray(obj.fields.permissions) ? obj.fields.permissions : [];
    const mappedKeys = new Set<PermissionKey>();
    for (const ref of rawPerms) {
      const legacyCodename = resolvePermissionRefToLegacyCodename(ref, permissionCodenameById);
      if (!legacyCodename) {
        warnings.push(
          `Unknown permission reference ${JSON.stringify(ref)} on auth.group "${name}" (pk=${obj.pk}).`,
        );
        continue;
      }
      const platformKey = resolveLegacyCodename(legacyCodename);
      if (!platformKey) {
        warnings.push(
          `Unmapped Django permission codename "${legacyCodename}" on auth.group "${name}" (pk=${obj.pk}).`,
        );
        continue;
      }
      mappedKeys.add(platformKey);
    }

    for (const permissionKey of mappedKeys) {
      statements.push({
        table: "staff_group_permissions",
        sql: `INSERT INTO staff_group_permissions (group_id, permission_key) SELECT id, ${sqlLiteral(permissionKey)} FROM staff_groups WHERE name = ${sqlLiteral(name)} ON CONFLICT DO NOTHING;`,
      });
      counts.staffGroupPermissions++;
    }
  }

  // 1. Membership types (Django stores permission_profile as integer 1..5)
  const membershipTypeIdByName = new Map<string, string>();
  const importedMembershipTypeIds = new Set<string>();
  for (const obj of objects) {
    if (obj.model !== "members.membershiptype") continue;
    const id = deterministicLegacyId("mt", obj.pk);
    const name = asString(obj.fields.name, `Type ${obj.pk}`);
    const profile = mapDjangoPermissionProfile(obj.fields.permission_profile);
    if (!profile) {
      warnings.push(
        `Skipped members.membershiptype pk=${obj.pk} ("${name}") because permission_profile=${JSON.stringify(obj.fields.permission_profile)} is unknown.`,
      );
      counts.skipped++;
      continue;
    }
    membershipTypeIdByName.set(name.toLowerCase(), id);
    importedMembershipTypeIds.add(id);

    statements.push({
      table: "membership_types",
      sql: `INSERT INTO membership_types (id, legacy_id, name, permission_profile, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(name)}, ${sqlLiteral(profile)}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, permission_profile = excluded.permission_profile;`,
    });
    counts.membershipTypes++;
  }

  // 2. Subscriptions (independent of membership_type in Django)
  for (const obj of objects) {
    if (obj.model !== "members.subscription") continue;
    const id = deterministicLegacyId("sub", obj.pk);
    const name = asString(obj.fields.name, `Subscription ${obj.pk}`);
    const priceCents = toCents(obj.fields.price);
    const doesExpire = asBool(obj.fields.does_expire, true);
    const renewalScale = asNullableString(obj.fields.renewal_scale);
    const renewalPeriod =
      obj.fields.renewal_period !== null && obj.fields.renewal_period !== undefined
        ? asInt(obj.fields.renewal_period)
        : null;

    statements.push({
      table: "subscriptions",
      sql: `INSERT INTO subscriptions (id, legacy_id, name, price_cents, does_expire, renewal_scale, renewal_period) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(name)}, ${sqlLiteral(priceCents)}, ${sqlLiteral(doesExpire)}, ${sqlLiteral(renewalScale)}, ${sqlLiteral(renewalPeriod)}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, price_cents = excluded.price_cents, does_expire = excluded.does_expire, renewal_scale = excluded.renewal_scale, renewal_period = excluded.renewal_period;`,
    });
    counts.subscriptions++;
  }

  // 3. Members -> user + account (credential hash) + member_profiles
  for (const obj of objects) {
    if (obj.model !== "members.member") continue;
    const userId = deterministicLegacyId("user", obj.pk);
    const accountId = deterministicLegacyId("acct", obj.pk);
    const username = asString(obj.fields.username);
    const rawEmail = asString(obj.fields.email).trim().toLowerCase();
    const hasRealEmail = rawEmail.length > 0;
    const email = hasRealEmail ? rawEmail : `missing-email-${obj.pk}@legacy.invalid`;
    const firstName = asString(obj.fields.first_name);
    const lastName = asString(obj.fields.last_name);
    const fullName = `${firstName} ${lastName}`.trim() || username || email;
    const passwordHash = asString(obj.fields.password);
    const isActive = asBool(obj.fields.is_active, false);
    const isSuperuser = asBool(obj.fields.is_superuser, false);
    const dateJoined = parseTimestampMs(obj.fields.date_joined, nowMs);

    const rawGroups = Array.isArray(obj.fields.groups) ? obj.fields.groups : [];

    if (!hasRealEmail) {
      warnings.push(
        `members.member pk=${obj.pk} (${username || "unnamed"}) has an empty email; imported with placeholder "${email}" so account authority and foreign keys are preserved.`,
      );
    }

    const twoFactorEntry = encryptedTwoFactorByUserPk?.get(String(obj.pk)) ?? null;
    const twoFactorEnabled = twoFactorEntry !== null;

    statements.push({
      table: "user",
      sql: `INSERT INTO user (id, legacy_id, name, email, email_verified, username, display_username, two_factor_enabled, is_active, is_superuser, created_at, updated_at) VALUES (${sqlLiteral(userId)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(fullName)}, ${sqlLiteral(email)}, ${sqlLiteral(hasRealEmail && isActive)}, ${sqlLiteral(username || null)}, ${sqlLiteral(username || null)}, ${sqlLiteral(twoFactorEnabled)}, ${sqlLiteral(isActive)}, ${sqlLiteral(isSuperuser)}, ${sqlLiteral(dateJoined)}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, email_verified = excluded.email_verified, username = excluded.username, display_username = excluded.display_username, two_factor_enabled = CASE WHEN excluded.two_factor_enabled = 1 THEN 1 ELSE user.two_factor_enabled END, is_active = excluded.is_active, is_superuser = excluded.is_superuser, updated_at = excluded.updated_at;`,
    });

    if (twoFactorEntry) {
      const twoFactorId = deterministicLegacyId("twofactor", twoFactorEntry.devicePk);
      statements.push({
        table: "two_factor",
        sql: `DELETE FROM two_factor WHERE user_id = ${sqlLiteral(userId)};`,
      });
      statements.push({
        table: "two_factor",
        sql: `INSERT INTO two_factor (id, secret, backup_codes, verified, failed_verification_count, locked_until, user_id) VALUES (${sqlLiteral(twoFactorId)}, ${sqlLiteral(twoFactorEntry.encryptedSecret)}, ${sqlLiteral(twoFactorEntry.encryptedBackupCodes)}, 1, 0, NULL, ${sqlLiteral(userId)}) ON CONFLICT(id) DO UPDATE SET secret = excluded.secret, backup_codes = excluded.backup_codes, verified = 1;`,
      });
      counts.twoFactorDevices++;
      counts.backupCodes += twoFactorEntry.backupCodeCount;
    }

    if (passwordHash) {
      statements.push({
        table: "account",
        sql: `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (${sqlLiteral(accountId)}, ${sqlLiteral(userId)}, 'credential', ${sqlLiteral(userId)}, ${sqlLiteral(passwordHash)}, ${sqlLiteral(dateJoined)}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET password = excluded.password, updated_at = excluded.updated_at;`,
      });
    }

    let membershipTypeId: string | null = null;
    if (obj.fields.membership_type !== null && obj.fields.membership_type !== undefined) {
      const candidateMembershipTypeId = deterministicLegacyId(
        "mt",
        obj.fields.membership_type as number | string,
      );
      if (importedMembershipTypeIds.has(candidateMembershipTypeId)) {
        membershipTypeId = candidateMembershipTypeId;
      } else {
        warnings.push(
          `members.member pk=${obj.pk} (${username || "unnamed"}) references membership_type ${JSON.stringify(obj.fields.membership_type)} that was not imported; imported without a membership type.`,
        );
      }
    }

    statements.push({
      table: "member_profiles",
      sql: `INSERT INTO member_profiles (user_id, first_name, last_name, phone, address, postal_code, city, country, year_of_admission, membership_type_id, archive_access_eligible, updated_at) VALUES (${sqlLiteral(userId)}, ${sqlLiteral(firstName)}, ${sqlLiteral(lastName)}, ${sqlLiteral(asString(obj.fields.phone))}, ${sqlLiteral(asString(obj.fields.address))}, ${sqlLiteral(asString(obj.fields.zip_code))}, ${sqlLiteral(asString(obj.fields.city))}, ${sqlLiteral(asString(obj.fields.country, "Finland"))}, ${sqlLiteral(obj.fields.year_of_admission ? asInt(obj.fields.year_of_admission) : null)}, ${sqlLiteral(membershipTypeId)}, ${sqlLiteral(asBool(obj.fields.archive_access_eligible, false))}, ${sqlLiteral(nowMs)}) ON CONFLICT(user_id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, phone = excluded.phone, address = excluded.address, postal_code = excluded.postal_code, city = excluded.city, country = excluded.country, year_of_admission = excluded.year_of_admission, membership_type_id = excluded.membership_type_id, archive_access_eligible = excluded.archive_access_eligible, updated_at = excluded.updated_at;`,
    });

    // Map Member.groups -> staff_group_members
    for (const groupRef of rawGroups) {
      const targetGroupName = resolveDjangoGroupRef(groupRef, groupNames, groupNamesByName);
      if (!targetGroupName) {
        warnings.push(
          `Member pk=${obj.pk} (${username}) references unknown auth.group ${JSON.stringify(groupRef)}.`,
        );
        continue;
      }
      statements.push({
        table: "staff_group_members",
        sql: `INSERT INTO staff_group_members (user_id, group_id, assigned_by, assigned_at) SELECT ${sqlLiteral(userId)}, id, NULL, ${sqlLiteral(nowMs)} FROM staff_groups WHERE name = ${sqlLiteral(targetGroupName)} ON CONFLICT DO NOTHING;`,
      });
      counts.staffGroupMembers++;
    }

    // Map Member.user_permissions -> member_permissions
    const rawUserPerms = Array.isArray(obj.fields.user_permissions)
      ? obj.fields.user_permissions
      : [];
    const directKeys = new Set<PermissionKey>();
    for (const ref of rawUserPerms) {
      const legacyCodename = resolvePermissionRefToLegacyCodename(ref, permissionCodenameById);
      if (!legacyCodename) {
        warnings.push(
          `Unknown user_permission reference ${JSON.stringify(ref)} on members.member pk=${obj.pk} (${username}).`,
        );
        continue;
      }
      const platformKey = resolveLegacyCodename(legacyCodename);
      if (!platformKey) {
        warnings.push(
          `Unmapped Django user_permission "${legacyCodename}" on members.member pk=${obj.pk} (${username}).`,
        );
        continue;
      }
      directKeys.add(platformKey);
    }

    for (const permissionKey of directKeys) {
      statements.push({
        table: "member_permissions",
        sql: `INSERT INTO member_permissions (user_id, permission_key, granted_by, granted_at) VALUES (${sqlLiteral(userId)}, ${sqlLiteral(permissionKey)}, NULL, ${sqlLiteral(nowMs)}) ON CONFLICT DO NOTHING;`,
      });
      counts.memberPermissions++;
    }

    counts.users++;
  }

  // 4. Subscription payments
  for (const obj of objects) {
    if (obj.model !== "members.subscriptionpayment") continue;
    const id = deterministicLegacyId("pay", obj.pk);
    const userId = deterministicLegacyId("user", obj.fields.member as number | string);
    const subscriptionId = deterministicLegacyId("sub", obj.fields.subscription as number | string);
    const datePaid = parseTimestampMs(obj.fields.date_paid, nowMs);
    const dateExpires = parseNullableTimestampMs(obj.fields.date_expires);

    statements.push({
      table: "subscription_payments",
      sql: `INSERT INTO subscription_payments (id, legacy_id, user_id, subscription_id, date_paid, date_expires, amount_paid_cents, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(userId)}, ${sqlLiteral(subscriptionId)}, ${sqlLiteral(datePaid)}, ${sqlLiteral(dateExpires)}, ${sqlLiteral(toNullableCents(obj.fields.amount_paid))}, ${sqlLiteral(datePaid)}) ON CONFLICT(id) DO UPDATE SET date_paid = excluded.date_paid, date_expires = excluded.date_expires, amount_paid_cents = excluded.amount_paid_cents;`,
    });
    counts.subscriptionPayments++;
  }

  // 5. Events (parents before children so FK resolves cleanly)
  const eventObjects = objects
    .filter((obj) => obj.model === "events.event")
    .sort(
      (a, b) =>
        Number(Boolean(a.fields.parent ?? a.fields.parent_event)) -
        Number(Boolean(b.fields.parent ?? b.fields.parent_event)),
    );

  for (const obj of eventObjects) {
    const id = deterministicLegacyId("event", obj.pk);
    const slug = asString(obj.fields.slug, `event-${obj.pk}`);
    const titleSv = asString(obj.fields.title_sv ?? obj.fields.title, slug);
    const titleEn = asNullableString(obj.fields.title_en);
    const titleFi = asNullableString(obj.fields.title_fi);
    const contentSv = asString(obj.fields.content_sv ?? obj.fields.content);
    const contentEn = asNullableString(obj.fields.content_en);
    const contentFi = asNullableString(obj.fields.content_fi);
    const startMs = parseTimestampMs(obj.fields.event_date_start, nowMs);
    const endMs = parseTimestampMs(obj.fields.event_date_end, startMs + 3_600_000);
    const publishedAt = parseNullableTimestampMs(obj.fields.published_time);
    const rawParent = obj.fields.parent ?? obj.fields.parent_event;
    const parentEventId =
      rawParent !== null && rawParent !== undefined
        ? deterministicLegacyId("event", rawParent as number | string)
        : null;
    const authorId =
      obj.fields.author !== null && obj.fields.author !== undefined
        ? deterministicLegacyId("user", obj.fields.author as number | string)
        : null;
    const backgroundImageKey =
      asNullableString(obj.fields.s3_image) ?? asNullableString(obj.fields.image);
    const rawBgLayout = asString(obj.fields.background_image_layout, "full").toLowerCase();
    const backgroundImageLayout = rawBgLayout === "sides" ? "sides" : "full";
    const rawBgColor = asNullableString(obj.fields.background_image_color)?.trim() ?? null;
    const backgroundImageColor =
      rawBgColor && /^#[0-9a-f]{6}$/i.test(rawBgColor) ? rawBgColor.toLowerCase() : null;
    const avecAllowed = asBool(obj.fields.sign_up_avec ?? obj.fields.avec, false);
    const template = asNullableString(obj.fields.template)?.trim() || null;
    const rawRedirectLink = asNullableString(obj.fields.redirect_link)?.trim() || null;
    const redirectLink = rawRedirectLink ? sanitizeImportedUrl(rawRedirectLink) : null;
    if (rawRedirectLink && !redirectLink) {
      warnings.push(`events.event pk=${obj.pk} has unsafe redirect_link; cleared on import.`);
    }

    pushChunkedUpsert(statements, {
      table: "events",
      columns: [
        "id",
        "legacy_id",
        "slug",
        "title_sv",
        "title_en",
        "title_fi",
        "content_sv",
        "content_en",
        "content_fi",
        "event_date_start",
        "event_date_end",
        "sign_up_enabled",
        "require_registration_terms",
        "sign_up_members_only",
        "sign_up_open_members",
        "sign_up_open_others",
        "sign_up_deadline",
        "sign_up_cancelling",
        "sign_up_cancelling_deadline",
        "sign_up_max_participants",
        "attendee_nr_counter",
        "avec_allowed",
        "passcode",
        "captcha_required",
        "title_shine",
        "template",
        "redirect_link",
        "background_image_key",
        "background_image_layout",
        "background_image_color",
        "parent_event_id",
        "author_id",
        "published_at",
        "created_at",
        "updated_at",
      ],
      values: [
        id,
        asInt(obj.pk),
        slug,
        titleSv,
        titleEn,
        titleFi,
        contentSv,
        contentEn,
        contentFi,
        startMs,
        endMs,
        asBool(obj.fields.sign_up, false),
        asBool(obj.fields.require_registration_terms, true),
        asBool(obj.fields.members_only, false),
        parseNullableTimestampMs(obj.fields.sign_up_members),
        parseNullableTimestampMs(obj.fields.sign_up_others),
        parseNullableTimestampMs(obj.fields.sign_up_deadline),
        asBool(obj.fields.sign_up_cancelling, false),
        parseNullableTimestampMs(obj.fields.sign_up_cancelling_deadline),
        asInt(obj.fields.sign_up_max_participants, 0),
        asInt(obj.fields.attendee_nr_counter, 0),
        avecAllowed,
        asNullableString(obj.fields.passcode),
        asBool(obj.fields.captcha, false),
        asBool(obj.fields.title_shine, false),
        template,
        redirectLink,
        backgroundImageKey,
        backgroundImageLayout,
        backgroundImageColor,
        parentEventId,
        authorId,
        publishedAt,
        parseTimestampMs(obj.fields.created_time ?? obj.fields.created_date, nowMs),
        parseTimestampMs(obj.fields.modified_time, nowMs),
      ],
      chunkColumns: new Set(["content_sv", "content_en", "content_fi"]),
    });
    counts.events++;
  }

  // 6. Event registration fields
  for (const obj of objects) {
    if (obj.model !== "events.eventregistrationform") continue;
    const id = deterministicLegacyId("regfield", obj.pk);
    const eventId = deterministicLegacyId("event", obj.fields.event as number | string);
    const name = asString(obj.fields.name, `field_${obj.pk}`);
    const labelSv = asString(obj.fields.name_sv ?? obj.fields.name, name);
    const labelEn = asNullableString(obj.fields.name_en);
    const labelFi = asNullableString(obj.fields.name_fi);
    const rawType = asString(obj.fields.type, "text").toLowerCase();
    const fieldType =
      rawType === "select" || rawType === "choice"
        ? "choice"
        : rawType === "checkbox" || rawType === "boolean"
          ? "checkbox"
          : rawType === "number" || rawType === "integer"
            ? "number"
            : "text";

    statements.push({
      table: "event_registration_fields",
      sql: `INSERT INTO event_registration_fields (id, legacy_id, event_id, name, label_sv, label_en, label_fi, field_type, required, public_info, hide_for_avec, choice_list, choice_number) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(eventId)}, ${sqlLiteral(name)}, ${sqlLiteral(labelSv)}, ${sqlLiteral(labelEn)}, ${sqlLiteral(labelFi)}, ${sqlLiteral(fieldType)}, ${sqlLiteral(asBool(obj.fields.required, false))}, ${sqlLiteral(asBool(obj.fields.public_info, false))}, ${sqlLiteral(asBool(obj.fields.hide_for_avec, false))}, ${sqlLiteral(asNullableString(obj.fields.choice_list))}, ${sqlLiteral(asInt(obj.fields.choice_number, 10))}) ON CONFLICT(id) DO UPDATE SET label_sv = excluded.label_sv, label_en = excluded.label_en, label_fi = excluded.label_fi, field_type = excluded.field_type, required = excluded.required, public_info = excluded.public_info, hide_for_avec = excluded.hide_for_avec, choice_list = excluded.choice_list, choice_number = excluded.choice_number;`,
    });
    counts.eventRegistrationFields++;
  }

  // 7. Event attendees (primary attendees before avec rows)
  const attendeeObjects = objects
    .filter((obj) => obj.model === "events.eventattendees")
    .sort((a, b) => Number(Boolean(a.fields.avec_for)) - Number(Boolean(b.fields.avec_for)));

  for (const obj of attendeeObjects) {
    const id = deterministicLegacyId("attendee", obj.pk);
    const eventId = deterministicLegacyId("event", obj.fields.event as number | string);
    const originalEventId =
      obj.fields.original_event !== null && obj.fields.original_event !== undefined
        ? deterministicLegacyId("event", obj.fields.original_event as number | string)
        : null;
    const avecForId =
      obj.fields.avec_for !== null && obj.fields.avec_for !== undefined
        ? deterministicLegacyId("attendee", obj.fields.avec_for as number | string)
        : null;
    const email = asString(obj.fields.email).trim().toLowerCase();
    const lastName = asString(obj.fields.last_name);
    // Django stores the attendee's entire display name in `user`.
    const firstName =
      asNullableString(obj.fields.first_name) ?? (lastName ? "" : asString(obj.fields.user));
    const attendeeNr = asInt(obj.fields.attendee_nr, 10);
    const preferencesJson =
      typeof obj.fields.preferences === "string"
        ? obj.fields.preferences
        : JSON.stringify(obj.fields.preferences ?? {});
    const createdMs = parseTimestampMs(obj.fields.time_registered, nowMs);

    statements.push({
      table: "event_attendees",
      sql: `INSERT INTO event_attendees (id, legacy_id, event_id, original_event_id, email, first_name, last_name, anonymous, attendee_nr, avec_for_id, preferences_json, created_at, updated_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(eventId)}, ${sqlLiteral(originalEventId)}, ${sqlLiteral(email)}, ${sqlLiteral(firstName)}, ${sqlLiteral(lastName)}, ${sqlLiteral(asBool(obj.fields.anonymous, false))}, ${sqlLiteral(attendeeNr)}, ${sqlLiteral(avecForId)}, ${sqlLiteral(preferencesJson)}, ${sqlLiteral(createdMs)}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, attendee_nr = excluded.attendee_nr, preferences_json = excluded.preferences_json, updated_at = excluded.updated_at;`,
    });
    counts.attendees++;
  }

  // 8. Event billing configurations
  for (const obj of objects) {
    if (obj.model !== "billing.eventbillingconfiguration") continue;
    const id = deterministicLegacyId("billcfg", obj.pk);
    const eventId = deterministicLegacyId("event", obj.fields.event as number | string);
    const dueDate = parseTimestampMs(obj.fields.due_date, nowMs + 14 * 86_400_000);
    const integrationType = asString(obj.fields.integration_type, "invoice").toLowerCase();
    const basePriceCents = toCents(obj.fields.price);
    const priceSelector = asNullableString(obj.fields.price_selector);
    const selectionPricesJson =
      typeof obj.fields.selection_prices === "string"
        ? obj.fields.selection_prices
        : JSON.stringify(obj.fields.selection_prices ?? {});

    statements.push({
      table: "event_billing_configurations",
      sql: `INSERT INTO event_billing_configurations (id, legacy_id, event_id, integration_type, due_date, base_price_cents, price_selector, selection_prices_json, currency, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(eventId)}, ${sqlLiteral(integrationType)}, ${sqlLiteral(dueDate)}, ${sqlLiteral(basePriceCents)}, ${sqlLiteral(priceSelector)}, ${sqlLiteral(selectionPricesJson)}, ${sqlLiteral(asString(obj.fields.currency, "EUR"))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET due_date = excluded.due_date, base_price_cents = excluded.base_price_cents, price_selector = excluded.price_selector, selection_prices_json = excluded.selection_prices_json;`,
    });
    counts.billingConfigurations++;
  }

  // 9. Event invoices
  for (const obj of objects) {
    if (obj.model !== "billing.eventinvoice") continue;
    const id = deterministicLegacyId("invoice", obj.pk);
    const attendeeId = deterministicLegacyId("attendee", obj.fields.participant as number | string);
    const eventId = deterministicLegacyId("event", obj.fields.event as number | string);
    const invoiceNumber = asString(obj.fields.invoice_number);
    const referenceNumber = asString(obj.fields.reference_number);
    const amountCents = toCents(obj.fields.amount);
    const currency = asString(obj.fields.currency, "EUR");
    const invoiceDate = parseTimestampMs(obj.fields.invoice_date, nowMs);
    const dueDate = parseTimestampMs(obj.fields.due_date, invoiceDate + 14 * 86_400_000);

    statements.push({
      table: "event_invoices",
      sql: `INSERT INTO event_invoices (id, legacy_id, event_id, attendee_id, invoice_number, reference_number, amount_cents, currency, invoice_date, due_date, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(eventId)}, ${sqlLiteral(attendeeId)}, ${sqlLiteral(invoiceNumber)}, ${sqlLiteral(referenceNumber)}, ${sqlLiteral(amountCents)}, ${sqlLiteral(currency)}, ${sqlLiteral(invoiceDate)}, ${sqlLiteral(dueDate)}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO NOTHING;`,
    });
    counts.invoices++;
  }

  // 10. Static pages
  for (const obj of objects) {
    if (obj.model !== "staticpages.staticpage") continue;
    const id = deterministicLegacyId("page", obj.pk);
    const slug = asString(obj.fields.slug, `page-${obj.pk}`);
    const titleSv = asString(obj.fields.title_sv ?? obj.fields.title, slug);
    const backgroundImageKey =
      asNullableString(obj.fields.s3_image) ?? asNullableString(obj.fields.image);

    pushChunkedUpsert(statements, {
      table: "static_pages",
      columns: [
        "id",
        "legacy_id",
        "slug",
        "title_sv",
        "title_en",
        "title_fi",
        "body_sv",
        "body_en",
        "body_fi",
        "members_only",
        "published",
        "background_image_key",
        "updated_at",
      ],
      values: [
        id,
        asInt(obj.pk),
        slug,
        titleSv,
        asNullableString(obj.fields.title_en),
        asNullableString(obj.fields.title_fi),
        asString(obj.fields.content_sv ?? obj.fields.content),
        asNullableString(obj.fields.content_en),
        asNullableString(obj.fields.content_fi),
        asBool(obj.fields.members_only, false),
        asBool(obj.fields.published, true),
        backgroundImageKey,
        parseTimestampMs(obj.fields.modified_time, nowMs),
      ],
      chunkColumns: new Set(["body_sv", "body_en", "body_fi"]),
    });
    counts.staticPages++;
  }

  // 11. News categories
  for (const obj of objects) {
    if (obj.model !== "news.category") continue;
    const id = deterministicLegacyId("newscat", obj.pk);
    const slug = asString(obj.fields.slug, `cat-${obj.pk}`);
    const nameSv = asString(obj.fields.name_sv ?? obj.fields.name, slug);
    statements.push({
      table: "news_categories",
      sql: `INSERT INTO news_categories (id, legacy_id, slug, name_sv, name_en, name_fi) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(slug)}, ${sqlLiteral(nameSv)}, ${sqlLiteral(asNullableString(obj.fields.name_en))}, ${sqlLiteral(asNullableString(obj.fields.name_fi))}) ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, name_sv = excluded.name_sv, name_en = excluded.name_en, name_fi = excluded.name_fi;`,
    });
    counts.newsCategories++;
  }

  // 12. News posts
  for (const obj of objects) {
    if (obj.model !== "news.post") continue;
    const id = deterministicLegacyId("post", obj.pk);
    const slug = asString(obj.fields.slug, `post-${obj.pk}`);
    const titleSv = asString(obj.fields.title_sv ?? obj.fields.title, slug);
    const categoryId =
      obj.fields.category !== null && obj.fields.category !== undefined
        ? deterministicLegacyId("newscat", obj.fields.category as number | string)
        : null;
    const authorId =
      obj.fields.author !== null && obj.fields.author !== undefined
        ? deterministicLegacyId("user", obj.fields.author as number | string)
        : null;
    const publishedAt = parseNullableTimestampMs(obj.fields.published_time);
    const createdMs = parseTimestampMs(obj.fields.created_time ?? obj.fields.created_date, nowMs);

    pushChunkedUpsert(statements, {
      table: "news_posts",
      columns: [
        "id",
        "legacy_id",
        "slug",
        "category_id",
        "title_sv",
        "title_en",
        "title_fi",
        "body_sv",
        "body_en",
        "body_fi",
        "title_shine",
        "author_id",
        "published_at",
        "created_at",
        "updated_at",
      ],
      values: [
        id,
        asInt(obj.pk),
        slug,
        categoryId,
        titleSv,
        asNullableString(obj.fields.title_en),
        asNullableString(obj.fields.title_fi),
        asString(obj.fields.content_sv ?? obj.fields.content),
        asNullableString(obj.fields.content_en),
        asNullableString(obj.fields.content_fi),
        asBool(obj.fields.title_shine, false),
        authorId,
        publishedAt,
        createdMs,
        parseTimestampMs(obj.fields.modified_time, nowMs),
      ],
      chunkColumns: new Set(["body_sv", "body_en", "body_fi"]),
    });
    counts.newsPosts++;
  }

  // 13. Navigation items (StaticPageNav + StaticUrl)
  const directCategories = new Set<string>();
  function insertNavigationItem(values: (string | number | boolean | null)[]) {
    statements.push({
      table: "navigation_items",
      sql: `INSERT INTO navigation_items (id, legacy_id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only) VALUES (${values.map(sqlLiteral).join(", ")}) ON CONFLICT(id) DO UPDATE SET parent_key = excluded.parent_key, label_sv = excluded.label_sv, label_en = excluded.label_en, label_fi = excluded.label_fi, href = excluded.href, sort_order = excluded.sort_order, members_only = excluded.members_only;`,
    });
    counts.navigationItems++;
  }
  for (const obj of objects) {
    if (obj.model !== "staticpages.staticpagenav") continue;
    const direct = asBool(obj.fields.use_category_url);
    if (direct) directCategories.add(String(obj.pk));
    const rawNavUrl = direct ? asString(obj.fields.url).trim() : "";
    const safeNavHref = rawNavUrl
      ? (sanitizeImportedUrl(rawNavUrl, { allowFragment: true }) ?? "")
      : "";
    if (rawNavUrl && !safeNavHref) {
      warnings.push(`staticpages.staticpagenav pk=${obj.pk} has unsafe url; cleared on import.`);
    }
    insertNavigationItem([
      deterministicLegacyId("nav_group", obj.pk),
      // Category and link PKs can collide, so the category ID carries its legacy PK.
      null,
      null,
      asString(obj.fields.category_name_sv ?? obj.fields.category_name, `Group ${obj.pk}`),
      asNullableString(obj.fields.category_name_en),
      asNullableString(obj.fields.category_name_fi),
      safeNavHref,
      asInt(obj.fields.nav_element),
      false,
    ]);
  }
  for (const obj of objects) {
    if (obj.model !== "staticpages.staticurl") continue;
    const category = obj.fields.category == null ? null : String(obj.fields.category);
    const parentKey =
      obj.fields.parent != null
        ? deterministicLegacyId("nav", String(obj.fields.parent))
        : category !== null
          ? deterministicLegacyId(
              directCategories.has(category) ? "nav_inactive_group" : "nav_group",
              category,
            )
          : null;
    const rawNavUrl = asString(obj.fields.url).trim();
    const safeNavHref = rawNavUrl
      ? (sanitizeImportedUrl(rawNavUrl, { allowFragment: true }) ?? "")
      : "";
    if (rawNavUrl && !safeNavHref) {
      warnings.push(`staticpages.staticurl pk=${obj.pk} has unsafe url; cleared on import.`);
    }
    insertNavigationItem([
      deterministicLegacyId("nav", obj.pk),
      asInt(obj.pk),
      parentKey,
      asString(obj.fields.title_sv ?? obj.fields.title, `Link ${obj.pk}`),
      asNullableString(obj.fields.title_en),
      asNullableString(obj.fields.title_fi),
      safeNavHref,
      asInt(obj.fields.dropdown_element),
      asBool(obj.fields.logged_in_only),
    ]);
  }

  // 14. Sponsor ad banners & Instagram embeds
  for (const obj of objects) {
    if (obj.model === "ads.adurl" || obj.model === "ads.ad") {
      const id = deterministicLegacyId("ad", obj.pk);
      const rawTargetUrl = asString(obj.fields.company_url ?? obj.fields.url).trim();
      const targetUrl = (rawTargetUrl ? sanitizeImportedUrl(rawTargetUrl) : null) ?? "#";
      if (rawTargetUrl && targetUrl === "#") {
        warnings.push(`${obj.model} pk=${obj.pk} has unsafe target_url; replaced with "#".`);
      }
      const imageUrl = asString(obj.fields.ad_url ?? obj.fields.image_url ?? obj.fields.image);
      const sortOrder = asInt(obj.fields.order, asInt(obj.pk));
      statements.push({
        table: "ad_banners",
        sql: `INSERT INTO ad_banners (id, legacy_id, name, target_url, image_url, is_active, sort_order, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asString(obj.fields.name, `Ad ${obj.pk}`))}, ${sqlLiteral(targetUrl)}, ${sqlLiteral(imageUrl)}, ${sqlLiteral(asBool(obj.fields.active, true))}, ${sqlLiteral(sortOrder)}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET target_url = excluded.target_url, image_url = excluded.image_url, is_active = excluded.is_active, sort_order = excluded.sort_order;`,
      });
      counts.adBanners++;
    } else if (obj.model === "instagram.igurl" || obj.model === "instagram.instagrampost") {
      const id = deterministicLegacyId("ig", obj.pk);
      const rawEmbedUrl = asString(obj.fields.url ?? obj.fields.embed_url).trim();
      const rawImage = asString(obj.fields.image).trim();
      const rawShortcode = asString(obj.fields.shortcode).trim();
      const safeEmbedUrl = rawEmbedUrl ? sanitizeImportedUrl(rawEmbedUrl) : null;
      if (rawEmbedUrl && !safeEmbedUrl) {
        warnings.push(`${obj.model} pk=${obj.pk} has unsafe embed_url; using safe fallback.`);
      }
      const safeImageKey = rawImage
        ? (sanitizeImportedUrl(rawImage) ??
          (!/^[a-z][a-z0-9+.-]*:/i.test(rawImage) &&
          !rawImage.startsWith("//") &&
          !rawImage.startsWith("/\\") &&
          !rawImage.includes("\\") &&
          !hasControlChar(rawImage)
            ? rawImage
            : null))
        : null;
      if (rawImage && !safeImageKey) {
        warnings.push(`${obj.model} pk=${obj.pk} has unsafe image path; skipping image.`);
      }
      const hasValidShortcode = /^[A-Za-z0-9_-]{4,64}$/.test(rawShortcode);
      const isInstagramPostUrl = Boolean(
        safeEmbedUrl && /instagram\.com\/(?:[^/?#]+\/)?(?:p|reel|tv)\//i.test(safeEmbedUrl),
      );
      const embedUrl = isInstagramPostUrl
        ? (safeEmbedUrl as string)
        : !rawEmbedUrl && hasValidShortcode
          ? `https://www.instagram.com/p/${rawShortcode}/`
          : safeEmbedUrl && hasValidShortcode
            ? `https://www.instagram.com/p/${rawShortcode}/`
            : (safeEmbedUrl ?? safeImageKey ?? `instagram-${obj.pk}`);
      const imageUrl = safeImageKey ?? (!isInstagramPostUrl && safeEmbedUrl ? safeEmbedUrl : "");
      const caption = asString(obj.fields.caption ?? rawShortcode);
      statements.push({
        table: "instagram_embeds",
        sql: `INSERT INTO instagram_embeds (id, legacy_id, embed_url, image_url, caption, published_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(embedUrl)}, ${sqlLiteral(imageUrl)}, ${sqlLiteral(caption)}, ${sqlLiteral(parseTimestampMs(obj.fields.created_at, nowMs))}) ON CONFLICT(id) DO UPDATE SET embed_url = excluded.embed_url, image_url = excluded.image_url, caption = excluded.caption;`,
      });
      counts.instagramEmbeds++;
    }
  }

  // 15. Functionaries (roles + assignments)
  for (const obj of objects) {
    if (obj.model !== "functionaries.functionaryrole" && obj.model !== "members.functionaryrole") {
      continue;
    }
    const id = deterministicLegacyId("funcrole", obj.pk);
    statements.push({
      table: "functionary_roles",
      sql: `INSERT INTO functionary_roles (id, legacy_id, title_sv, title_en, title_fi, is_board, is_tutor, sort_order) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asString(obj.fields.title_sv ?? obj.fields.title, `Role ${obj.pk}`))}, ${sqlLiteral(asNullableString(obj.fields.title_en))}, ${sqlLiteral(asNullableString(obj.fields.title_fi))}, ${sqlLiteral(asBool(obj.fields.board, false))}, ${sqlLiteral(asBool(obj.fields.tutor, false))}, ${sqlLiteral(asInt(obj.fields.order, 0))}) ON CONFLICT(id) DO UPDATE SET title_sv = excluded.title_sv, title_en = excluded.title_en, title_fi = excluded.title_fi, is_board = excluded.is_board, is_tutor = excluded.is_tutor, sort_order = excluded.sort_order;`,
    });
    counts.functionaryRoles++;
  }

  for (const obj of objects) {
    if (obj.model !== "functionaries.functionary" && obj.model !== "members.functionary") {
      continue;
    }
    const id = deterministicLegacyId("func", obj.pk);
    const roleId = deterministicLegacyId(
      "funcrole",
      obj.fields.functionary_role as number | string,
    );
    const userId =
      obj.fields.member !== null && obj.fields.member !== undefined
        ? deterministicLegacyId("user", obj.fields.member as number | string)
        : null;
    statements.push({
      table: "functionary_assignments",
      sql: `INSERT INTO functionary_assignments (id, legacy_id, role_id, user_id, display_name, year, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(roleId)}, ${sqlLiteral(userId)}, ${sqlLiteral(asString(obj.fields.name, "Member"))}, ${sqlLiteral(asInt(obj.fields.year, new Date(nowMs).getUTCFullYear()))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, year = excluded.year;`,
    });
    counts.functionaryAssignments++;
  }

  // 16. Feedback & Harassment recipients + submissions
  for (const obj of objects) {
    if (obj.model === "feedback.feedbackemailrecipient") {
      const id = deterministicLegacyId("fbrecip", obj.pk);
      const email = asString(obj.fields.recipient_email ?? obj.fields.email)
        .trim()
        .toLowerCase();
      statements.push({
        table: "feedback_recipients",
        sql: `INSERT INTO feedback_recipients (id, legacy_id, email, is_active) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(email)}, 1) ON CONFLICT(id) DO NOTHING;`,
      });
      counts.feedbackRecipients++;
    } else if (obj.model === "feedback.feedbacksubmission") {
      const id = deterministicLegacyId("fbsub", obj.pk);
      statements.push({
        table: "feedback_submissions",
        sql: `INSERT INTO feedback_submissions (id, legacy_id, email, message, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asNullableString(obj.fields.email))}, ${sqlLiteral(asString(obj.fields.message))}, ${sqlLiteral(parseTimestampMs(obj.fields.created_at ?? obj.fields.timestamp, nowMs))}) ON CONFLICT(id) DO NOTHING;`,
      });
      counts.feedbackSubmissions++;
    } else if (
      obj.model === "harassment.harassmentemailrecipient" ||
      obj.model === "social.harassmentemailrecipient"
    ) {
      const id = deterministicLegacyId("hrrecip", obj.pk);
      const email = asString(obj.fields.recipient_email ?? obj.fields.email)
        .trim()
        .toLowerCase();
      statements.push({
        table: "harassment_recipients",
        sql: `INSERT INTO harassment_recipients (id, legacy_id, email, is_active) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(email)}, 1) ON CONFLICT(id) DO NOTHING;`,
      });
      counts.harassmentRecipients++;
    } else if (obj.model === "harassment.harassment" || obj.model === "social.harassment") {
      const id = deterministicLegacyId("hrrep", obj.pk);
      statements.push({
        table: "harassment_reports",
        sql: `INSERT INTO harassment_reports (id, legacy_id, email, message, is_reviewed, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asNullableString(obj.fields.email))}, ${sqlLiteral(asString(obj.fields.message))}, 0, ${sqlLiteral(parseTimestampMs(obj.fields.created_at ?? obj.fields.timestamp, nowMs))}) ON CONFLICT(id) DO NOTHING;`,
      });
      counts.harassmentReports++;
    }
  }

  for (const obj of objects) {
    if (obj.model !== "feedback.feedbackformsettings") continue;
    const id = deterministicLegacyId("feedbacksettings", obj.pk);
    statements.push({
      table: "feedback_settings",
      sql: `INSERT INTO feedback_settings (id, intro_text_sv, intro_text_en, intro_text_fi, updated_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asString(obj.fields.intro_text_sv ?? obj.fields.intro_text))}, ${sqlLiteral(asString(obj.fields.intro_text_en))}, ${sqlLiteral(asString(obj.fields.intro_text_fi))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET intro_text_sv = excluded.intro_text_sv, intro_text_en = excluded.intro_text_en, intro_text_fi = excluded.intro_text_fi, updated_at = excluded.updated_at;`,
    });
    counts.feedbackSettings++;
  }

  // 17. Gallery albums & photos
  for (const obj of objects) {
    if (obj.model === "gallery.album") {
      const id = deterministicLegacyId("album", obj.pk);
      const pubMs = parseTimestampMs(obj.fields.pub_date, nowMs);
      const year = new Date(pubMs).getUTCFullYear();
      const titleSv = asString(obj.fields.title, `Album ${obj.pk}`);
      const coverPhotoKey = asNullableString(obj.fields.thumbnail);
      const redirectUrl = asNullableString(obj.fields.redirect_url);
      statements.push({
        table: "gallery_albums",
        sql: `INSERT INTO gallery_albums (id, legacy_id, slug, title_sv, year, cover_photo_key, redirect_url, members_only, hide_for_gulis, published_at, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(`album-${obj.pk}`)}, ${sqlLiteral(titleSv)}, ${sqlLiteral(year)}, ${sqlLiteral(coverPhotoKey)}, ${sqlLiteral(redirectUrl)}, 1, ${sqlLiteral(asBool(obj.fields.hide_for_gulis, false))}, ${sqlLiteral(pubMs)}, ${sqlLiteral(pubMs)}) ON CONFLICT(id) DO UPDATE SET title_sv = excluded.title_sv, cover_photo_key = excluded.cover_photo_key, redirect_url = excluded.redirect_url, hide_for_gulis = excluded.hide_for_gulis;`,
      });
      counts.galleryAlbums++;
    }
  }
  for (const obj of objects) {
    if (obj.model === "gallery.photo") {
      const id = deterministicLegacyId("photo", obj.pk);
      const albumId = deterministicLegacyId("album", obj.fields.album as number | string);
      statements.push({
        table: "gallery_photos",
        sql: `INSERT INTO gallery_photos (id, legacy_id, album_id, storage_key, sort_order, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(albumId)}, ${sqlLiteral(asString(obj.fields.image))}, ${sqlLiteral(asInt(obj.fields.order, 0))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET storage_key = excluded.storage_key;`,
      });
      counts.galleryPhotos++;
    }
  }

  // 18. Archive collections & documents
  for (const obj of objects) {
    if (obj.model === "archive.collection") {
      const id = deterministicLegacyId("archcol", obj.pk);
      const pubMs = parseTimestampMs(obj.fields.pub_date, nowMs);
      const rawType = asString(obj.fields.type, "Documents").toLowerCase();
      const colType = rawType.includes("public") ? "public_files" : "documents";
      statements.push({
        table: "archive_collections",
        sql: `INSERT INTO archive_collections (id, legacy_id, slug, title_sv, collection_type, hide_for_gulis, published_at, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(`collection-${obj.pk}`)}, ${sqlLiteral(asString(obj.fields.title, `Collection ${obj.pk}`))}, ${sqlLiteral(colType)}, ${sqlLiteral(asBool(obj.fields.hide_for_gulis, false))}, ${sqlLiteral(pubMs)}, ${sqlLiteral(pubMs)}) ON CONFLICT(id) DO UPDATE SET title_sv = excluded.title_sv;`,
      });
      counts.archiveCollections++;
    }
  }
  for (const obj of objects) {
    if (obj.model === "archive.document" || obj.model === "archive.publicfile") {
      const isPublic = obj.model === "archive.publicfile";
      // Keep older IDs on re-import by targeting the source key, not the new ID.
      const id = deterministicLegacyId(isPublic ? "archpublicfile" : "archdocument", obj.pk);
      const collectionId = deterministicLegacyId(
        "archcol",
        obj.fields.collection as number | string,
      );
      const storageKey = asString(obj.fields.some_file ?? obj.fields.document ?? obj.fields.file);
      statements.push({
        table: "archive_documents",
        sql: `INSERT INTO archive_documents (id, legacy_id, collection_id, title, storage_key, is_public_file, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(collectionId)}, ${sqlLiteral(asString(obj.fields.title ?? obj.fields.name, `Document ${obj.pk}`))}, ${sqlLiteral(storageKey)}, ${sqlLiteral(isPublic)}, ${sqlLiteral(nowMs)}) ON CONFLICT(legacy_id, is_public_file) DO UPDATE SET collection_id = excluded.collection_id, title = excluded.title, storage_key = excluded.storage_key;`,
      });
      counts.archiveDocuments++;
    }
  }

  // 19. Exam bank archives & files
  for (const obj of objects) {
    if (obj.model === "exambank.examarchive") {
      const id = deterministicLegacyId("examarch", obj.pk);
      const pubMs = parseTimestampMs(obj.fields.pub_date, nowMs);
      statements.push({
        table: "exam_archives",
        sql: `INSERT INTO exam_archives (id, legacy_id, slug, title, hide_for_gulis, published_at, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(`exam-${obj.pk}`)}, ${sqlLiteral(asString(obj.fields.title, `Exam ${obj.pk}`))}, ${sqlLiteral(asBool(obj.fields.hide_for_gulis, false))}, ${sqlLiteral(pubMs)}, ${sqlLiteral(pubMs)}) ON CONFLICT(id) DO UPDATE SET title = excluded.title;`,
      });
      counts.examArchives++;
    }
  }
  for (const obj of objects) {
    if (obj.model === "exambank.examfile") {
      const id = deterministicLegacyId("examfile", obj.pk);
      const archiveId = deterministicLegacyId("examarch", obj.fields.archive as number | string);
      statements.push({
        table: "exam_files",
        sql: `INSERT INTO exam_files (id, legacy_id, archive_id, title, storage_key, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(archiveId)}, ${sqlLiteral(asString(obj.fields.title, `Exam file ${obj.pk}`))}, ${sqlLiteral(asString(obj.fields.document ?? obj.fields.file))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET archive_id = excluded.archive_id, title = excluded.title, storage_key = excluded.storage_key;`,
      });
      counts.examFiles++;
    }
  }

  // 20. Publications collections & PDF files
  const mapPublicationAccessMode = (
    fields: Record<string, unknown>,
    pk: number | string,
  ): "public" | "login" | "membership_types" | "password" | "hidden" => {
    const raw = fields.visibility ?? fields.access_mode;
    const normalized = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    switch (normalized) {
      case "public":
        return "public";
      case "login":
        return "login";
      case "membership":
      case "membership_types":
        return "membership_types";
      case "password":
        return "password";
      case "hidden":
        return "hidden";
      default:
        warnings.push(
          `publications.publicationcollection pk=${pk} has missing or unrecognized visibility=${JSON.stringify(raw)}; mapped fail-closed to 'hidden'.`,
        );
        return "hidden";
    }
  };

  const standalonePublicationCollectionId = deterministicLegacyId("pubcol", "standalone");
  if (
    objects.some(
      (obj) =>
        obj.model === "publications.pdffile" &&
        (obj.fields.collection === null || obj.fields.collection === undefined),
    )
  ) {
    statements.push({
      table: "publication_collections",
      sql: `INSERT INTO publication_collections (id, legacy_id, slug, title_sv, title_en, title_fi, cover_image_key, access_mode, password_hash, is_active, sort_order, created_at) VALUES (${sqlLiteral(standalonePublicationCollectionId)}, NULL, 'publications', 'Publikationer', NULL, NULL, NULL, 'public', NULL, 1, 0, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO NOTHING;`,
    });
    counts.publicationCollections++;
  }
  for (const obj of objects) {
    if (obj.model === "publications.publicationcollection") {
      const id = deterministicLegacyId("pubcol", obj.pk);
      const slug = asString(obj.fields.slug, `pub-col-${obj.pk}`);
      const accessMode = mapPublicationAccessMode(obj.fields, obj.pk);
      const isActive = asBool(obj.fields.is_active, true);
      const passwordHash = asNullableString(obj.fields.password_hash ?? obj.fields.password);
      const sortOrder = asInt(obj.fields.ordering ?? obj.fields.order, 0);
      const createdMs = parseTimestampMs(obj.fields.created_at, nowMs);

      if (accessMode === "password" && !passwordHash) {
        warnings.push(
          `publications.publicationcollection pk=${obj.pk} ("${slug}") has visibility='password' without a password_hash; it will remain locked until a password is set.`,
        );
      }

      statements.push({
        table: "publication_collections",
        sql: `INSERT INTO publication_collections (id, legacy_id, slug, title_sv, title_en, title_fi, description, cover_image_key, access_mode, password_hash, is_active, sort_order, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(slug)}, ${sqlLiteral(asString(obj.fields.title_sv ?? obj.fields.title, slug))}, ${sqlLiteral(asNullableString(obj.fields.title_en))}, ${sqlLiteral(asNullableString(obj.fields.title_fi))}, ${sqlLiteral(asString(obj.fields.description))}, ${sqlLiteral(asNullableString(obj.fields.cover_image))}, ${sqlLiteral(accessMode)}, ${sqlLiteral(passwordHash)}, ${sqlLiteral(isActive)}, ${sqlLiteral(sortOrder)}, ${sqlLiteral(createdMs)}) ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, title_sv = excluded.title_sv, title_en = excluded.title_en, title_fi = excluded.title_fi, description = excluded.description, cover_image_key = excluded.cover_image_key, access_mode = excluded.access_mode, password_hash = excluded.password_hash, is_active = excluded.is_active, sort_order = excluded.sort_order;`,
      });
      counts.publicationCollections++;

      statements.push({
        table: "publication_collection_allowed_types",
        sql: `DELETE FROM publication_collection_allowed_types WHERE collection_id = ${sqlLiteral(id)};`,
      });

      const rawAllowed = Array.isArray(obj.fields.allowed_membership_types)
        ? obj.fields.allowed_membership_types
        : [];
      let linkedAllowedCount = 0;
      for (const entry of rawAllowed) {
        let membershipTypeId: string | null = null;
        if (typeof entry === "number" || typeof entry === "string") {
          const candidateMembershipTypeId = deterministicLegacyId("mt", entry);
          if (importedMembershipTypeIds.has(candidateMembershipTypeId)) {
            membershipTypeId = candidateMembershipTypeId;
          }
        } else if (Array.isArray(entry) && typeof entry[0] === "string") {
          membershipTypeId = membershipTypeIdByName.get(entry[0].toLowerCase()) ?? null;
        }
        if (!membershipTypeId) {
          warnings.push(
            `publications.publicationcollection pk=${obj.pk} ("${slug}") has unrecognized or skipped allowed_membership_types entry=${JSON.stringify(entry)}.`,
          );
          continue;
        }
        const linkId = deterministicLegacyId("pubcol_mt", `${obj.pk}_${membershipTypeId}`);
        statements.push({
          table: "publication_collection_allowed_types",
          sql: `INSERT INTO publication_collection_allowed_types (id, collection_id, membership_type_id) VALUES (${sqlLiteral(linkId)}, ${sqlLiteral(id)}, ${sqlLiteral(membershipTypeId)}) ON CONFLICT(collection_id, membership_type_id) DO NOTHING;`,
        });
        counts.publicationCollectionAllowedTypes++;
        linkedAllowedCount++;
      }

      if (accessMode === "membership_types" && linkedAllowedCount === 0) {
        warnings.push(
          `publications.publicationcollection pk=${obj.pk} ("${slug}") has visibility='membership' with no allowed_membership_types; access will remain denied until membership types are assigned.`,
        );
      }
    }
  }
  for (const obj of objects) {
    if (obj.model === "publications.pdffile") {
      const id = deterministicLegacyId("pub", obj.pk);
      const collectionId =
        obj.fields.collection === null || obj.fields.collection === undefined
          ? standalonePublicationCollectionId
          : deterministicLegacyId("pubcol", obj.fields.collection as number | string);
      const slug = asString(obj.fields.slug, `pub-${obj.pk}`);
      const pubMs = parseTimestampMs(
        obj.fields.publication_date ??
          obj.fields.date_published ??
          obj.fields.uploaded_at ??
          obj.fields.created_at,
        nowMs,
      );
      const createdMs = parseTimestampMs(obj.fields.uploaded_at ?? obj.fields.created_at, pubMs);
      statements.push({
        table: "publications",
        sql: `INSERT INTO publications (id, legacy_id, collection_id, slug, title_sv, title_en, title_fi, description, storage_key, redirect_url, cover_image_key, is_public, requires_login, published_at, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(collectionId)}, ${sqlLiteral(slug)}, ${sqlLiteral(asString(obj.fields.title_sv ?? obj.fields.title, slug))}, ${sqlLiteral(asNullableString(obj.fields.title_en))}, ${sqlLiteral(asNullableString(obj.fields.title_fi))}, ${sqlLiteral(asString(obj.fields.description))}, ${sqlLiteral(asNullableString(obj.fields.file))}, ${sqlLiteral(asNullableString(obj.fields.redirect_url))}, ${sqlLiteral(asNullableString(obj.fields.cover_image))}, ${sqlLiteral(asBool(obj.fields.is_public, true))}, ${sqlLiteral(asBool(obj.fields.requires_login, false))}, ${sqlLiteral(pubMs)}, ${sqlLiteral(createdMs)}) ON CONFLICT(id) DO UPDATE SET collection_id = excluded.collection_id, slug = excluded.slug, title_sv = excluded.title_sv, title_en = excluded.title_en, title_fi = excluded.title_fi, description = excluded.description, storage_key = excluded.storage_key, redirect_url = excluded.redirect_url, cover_image_key = excluded.cover_image_key, is_public = excluded.is_public, requires_login = excluded.requires_login, published_at = excluded.published_at;`,
      });
      counts.publications++;
    }
  }

  // 21. Polls questions & choices
  for (const obj of objects) {
    if (obj.model === "polls.question") {
      const id = deterministicLegacyId("poll", obj.pk);
      const restriction = mapDjangoPollRestriction(obj.fields.voting_options);
      statements.push({
        table: "poll_questions",
        sql: `INSERT INTO poll_questions (id, legacy_id, question_sv, question_en, question_fi, restriction, allow_multiple, required_multiple_choices, show_results, ended, published_at, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asString(obj.fields.question_text_sv ?? obj.fields.question_text, `Poll ${obj.pk}`))}, ${sqlLiteral(asNullableString(obj.fields.question_text_en))}, ${sqlLiteral(asNullableString(obj.fields.question_text_fi))}, ${sqlLiteral(restriction)}, ${sqlLiteral(asBool(obj.fields.multiple_choice, false))}, ${sqlLiteral(obj.fields.required_multiple_choices ? asInt(obj.fields.required_multiple_choices) : null)}, ${sqlLiteral(asBool(obj.fields.show_results, false))}, ${sqlLiteral(asBool(obj.fields.end_vote, false))}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.published_time))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET ended = excluded.ended, show_results = excluded.show_results;`,
      });
      counts.pollQuestions++;
    }
  }
  for (const obj of objects) {
    if (obj.model === "polls.choice") {
      const id = deterministicLegacyId("choice", obj.pk);
      const questionId = deterministicLegacyId("poll", obj.fields.question as number | string);
      statements.push({
        table: "poll_choices",
        sql: `INSERT INTO poll_choices (id, legacy_id, question_id, label_sv, label_en, label_fi, votes, sort_order) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(questionId)}, ${sqlLiteral(asString(obj.fields.choice_text_sv ?? obj.fields.choice_text, `Choice ${obj.pk}`))}, ${sqlLiteral(asNullableString(obj.fields.choice_text_en))}, ${sqlLiteral(asNullableString(obj.fields.choice_text_fi))}, ${sqlLiteral(asInt(obj.fields.votes, 0))}, ${sqlLiteral(asInt(obj.fields.order, 0))}) ON CONFLICT(id) DO UPDATE SET votes = excluded.votes;`,
      });
      counts.pollChoices++;
    }
  }

  const pollRestrictions = new Map<number | string, string>();
  const importedUserIds = new Set(
    objects
      .filter((obj) => obj.model === "members.member")
      .map((obj) => deterministicLegacyId("user", obj.pk)),
  );
  for (const obj of objects) {
    if (obj.model !== "polls.question") continue;
    pollRestrictions.set(obj.pk, mapDjangoPollRestriction(obj.fields.voting_options));
    pollRestrictions.set(String(obj.pk), mapDjangoPollRestriction(obj.fields.voting_options));
  }
  for (const obj of objects) {
    if (obj.model !== "polls.vote") continue;
    const rawQuestionId = obj.fields.question as number | string | undefined;
    const rawUserId = obj.fields.user as number | string | undefined;
    if (rawQuestionId === undefined || rawUserId === undefined) {
      warnings.push(`Skipped polls.vote pk=${obj.pk}: question or user reference is missing.`);
      counts.skipped++;
      continue;
    }
    if (!pollRestrictions.has(rawQuestionId)) {
      warnings.push(`Skipped polls.vote pk=${obj.pk}: referenced polls.question was not imported.`);
      counts.skipped++;
      continue;
    }
    if (pollRestrictions.get(rawQuestionId) === "anyone") continue;
    const questionId = deterministicLegacyId("poll", rawQuestionId);
    const userId = deterministicLegacyId("user", rawUserId);
    if (!importedUserIds.has(userId)) {
      warnings.push(`Skipped polls.vote pk=${obj.pk}: referenced member was not imported.`);
      counts.skipped++;
      continue;
    }
    const createdAt = parseTimestampMs(obj.fields.voted_at, nowMs);
    statements.push({
      table: "poll_votes",
      sql: `INSERT INTO poll_votes (id, question_id, choice_id, user_id, created_at) VALUES (${sqlLiteral(deterministicLegacyId("poll-vote", obj.pk))}, ${sqlLiteral(questionId)}, NULL, ${sqlLiteral(userId)}, ${sqlLiteral(createdAt)}) ON CONFLICT(question_id, user_id) DO NOTHING;`,
    });
    counts.pollVotes++;
  }

  // 22. Booking rooms, closures, and bookings
  const usedRoomSlugs = new Set<string>();
  for (const obj of objects) {
    if (obj.model === "booking.room") {
      const id = deterministicLegacyId("room", obj.pk);
      const roomName = asString(obj.fields.name_sv ?? obj.fields.name, `room-${obj.pk}`);
      const derivedFromName = roomName
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const candidateSlug = asString(obj.fields.slug, derivedFromName || `room-${obj.pk}`);
      const slug = usedRoomSlugs.has(candidateSlug) ? `${candidateSlug}-${obj.pk}` : candidateSlug;
      usedRoomSlugs.add(slug);
      statements.push({
        table: "bookable_rooms",
        sql: `INSERT INTO bookable_rooms (id, legacy_id, slug, name_sv, name_en, name_fi, description_sv, description_en, description_fi, code_generation, rotated_at, bookable_from_minutes, bookable_until_minutes, booking_code_hash, is_active, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(slug)}, ${sqlLiteral(roomName)}, ${sqlLiteral(asNullableString(obj.fields.name_en))}, ${sqlLiteral(asNullableString(obj.fields.name_fi))}, ${sqlLiteral(asString(obj.fields.description_sv ?? obj.fields.description))}, ${sqlLiteral(asNullableString(obj.fields.description_en))}, ${sqlLiteral(asNullableString(obj.fields.description_fi))}, ${sqlLiteral(asInt(obj.fields.code_generation, 1))}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.rotated_at))}, ${sqlLiteral(parseTimeToMinutes(obj.fields.bookable_from))}, ${sqlLiteral(parseTimeToMinutes(obj.fields.bookable_until))}, '', ${sqlLiteral(asBool(obj.fields.is_active, true))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, name_sv = excluded.name_sv, code_generation = excluded.code_generation, is_active = excluded.is_active;`,
      });
      counts.bookingRooms++;
    }
  }
  for (const obj of objects) {
    if (obj.model === "booking.closure") {
      const id = deterministicLegacyId("closure", obj.pk);
      const roomId = deterministicLegacyId("room", obj.fields.room as number | string);
      const startsAt = parseTimestampMs(obj.fields.start, nowMs);
      const endsAt = parseTimestampMs(obj.fields.end, startsAt + 3_600_000);
      statements.push({
        table: "room_closures",
        sql: `INSERT INTO room_closures (id, legacy_id, room_id, starts_at, ends_at, description) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(roomId)}, ${sqlLiteral(startsAt)}, ${sqlLiteral(endsAt)}, ${sqlLiteral(asString(obj.fields.description))}) ON CONFLICT(id) DO UPDATE SET starts_at = excluded.starts_at, ends_at = excluded.ends_at, description = excluded.description;`,
      });
      counts.roomClosures++;
    } else if (obj.model === "booking.booking") {
      const id = deterministicLegacyId("booking", obj.pk);
      const roomId = deterministicLegacyId("room", obj.fields.room as number | string);
      const authorId =
        obj.fields.author !== null && obj.fields.author !== undefined
          ? deterministicLegacyId("user", obj.fields.author as number | string)
          : null;
      const startsAt = parseTimestampMs(obj.fields.start, nowMs);
      const endsAt = parseTimestampMs(obj.fields.end, startsAt + 3_600_000);
      statements.push({
        table: "room_bookings",
        sql: `INSERT INTO room_bookings (id, legacy_id, room_id, author_id, title, booker_name, booker_email, purpose, starts_at, ends_at, status, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(roomId)}, ${sqlLiteral(authorId)}, ${sqlLiteral(asString(obj.fields.title, `Booking ${obj.pk}`))}, ${sqlLiteral(asString(obj.fields.booker_name, "Member"))}, ${sqlLiteral(asString(obj.fields.booker_email, ""))}, ${sqlLiteral(asString(obj.fields.description ?? obj.fields.purpose))}, ${sqlLiteral(startsAt)}, ${sqlLiteral(endsAt)}, 'confirmed', ${sqlLiteral(parseTimestampMs(obj.fields.created, nowMs))}) ON CONFLICT(id) DO UPDATE SET starts_at = excluded.starts_at, ends_at = excluded.ends_at;`,
      });
      counts.roomBookings++;
    }
  }

  for (const obj of objects) {
    if (obj.model !== "booking.bookingsettings") continue;
    const id = "association-settings";
    statements.push({
      table: "booking_settings",
      sql: `INSERT INTO booking_settings (id, legacy_id, code_instructions, updated_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asString(obj.fields.code_instructions))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET legacy_id = excluded.legacy_id, code_instructions = excluded.code_instructions, updated_at = excluded.updated_at;`,
    });
    counts.bookingSettings++;
  }

  // 23. Expense claims & receipts
  for (const obj of objects) {
    if (obj.model === "expenses.expensesignature") {
      const storageKey = asString(obj.fields.image).trim();
      if (!storageKey) {
        warnings.push(`Skipped expenses.expensesignature pk=${obj.pk}: missing image storage_key.`);
        counts.skipped++;
        continue;
      }
      const id = deterministicLegacyId("expense_sig", obj.pk);
      const scale = Math.min(150, Math.max(50, asInt(obj.fields.scale, 100)));
      const createdAt = parseTimestampMs(obj.fields.uploaded_at ?? obj.fields.created_at, nowMs);
      statements.push({
        table: "expense_signatures",
        sql: `INSERT INTO expense_signatures (id, legacy_id, name, storage_key, scale, is_active, created_at, updated_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asString(obj.fields.name, "Treasurer signature"))}, ${sqlLiteral(storageKey)}, ${sqlLiteral(scale)}, ${asBool(obj.fields.is_active) ? 1 : 0}, ${sqlLiteral(createdAt)}, ${sqlLiteral(createdAt)}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, scale = excluded.scale, is_active = excluded.is_active;`,
      });
    }
  }
  for (const obj of objects) {
    if (obj.model === "expenses.expenseclaim") {
      const id = deterministicLegacyId("expense", obj.pk);
      const submittedById =
        obj.fields.submitted_by !== null && obj.fields.submitted_by !== undefined
          ? deterministicLegacyId("user", obj.fields.submitted_by as number | string)
          : null;
      const reviewedById =
        obj.fields.reviewed_by !== null && obj.fields.reviewed_by !== undefined
          ? deterministicLegacyId("user", obj.fields.reviewed_by as number | string)
          : null;
      const signedById =
        obj.fields.signed_by !== null && obj.fields.signed_by !== undefined
          ? deterministicLegacyId("user", obj.fields.signed_by as number | string)
          : null;
      const signatureId =
        obj.fields.signature !== null && obj.fields.signature !== undefined
          ? deterministicLegacyId("expense_sig", obj.fields.signature as number | string)
          : null;
      const paymentMethod =
        asString(obj.fields.payment_method, "bank").toLowerCase() === "cash" ? "cash" : "bank";
      const rawStatus = asString(obj.fields.status, "pending").toLowerCase();
      const status = rawStatus === "approved" || rawStatus === "rejected" ? rawStatus : "pending";
      statements.push({
        table: "expense_claims",
        sql: `INSERT INTO expense_claims (id, legacy_id, submitted_by_id, recipient_name, description, amount_cents, payment_method, bank_account, status, reviewed_by_id, reviewed_at, decision_note, signature_id, signed_by_id, treasurer_signature_date, paid_at, pdf_storage_key, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(submittedById)}, ${sqlLiteral(asString(obj.fields.recipient_name, "Member"))}, ${sqlLiteral(asString(obj.fields.description))}, ${sqlLiteral(toCents(obj.fields.amount))}, ${sqlLiteral(paymentMethod)}, ${sqlLiteral(asString(obj.fields.bank_account))}, ${sqlLiteral(status)}, ${sqlLiteral(reviewedById)}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.reviewed_at))}, ${sqlLiteral(asString(obj.fields.decision_note))}, ${sqlLiteral(signatureId)}, ${sqlLiteral(signedById)}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.treasurer_signature_date))}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.paid_at))}, ${sqlLiteral(asNullableString(obj.fields.pdf ?? obj.fields.pdf_file))}, ${sqlLiteral(parseTimestampMs(obj.fields.submitted_at ?? obj.fields.created_at, nowMs))}) ON CONFLICT(id) DO UPDATE SET status = excluded.status, decision_note = excluded.decision_note, signature_id = excluded.signature_id, treasurer_signature_date = excluded.treasurer_signature_date, paid_at = excluded.paid_at;`,
      });
      counts.expenseClaims++;
    }
  }
  for (const obj of objects) {
    if (obj.model === "expenses.expensereceipt") {
      const storageKey = asString(obj.fields.file).trim();
      if (!storageKey) {
        warnings.push(`Skipped expenses.expensereceipt pk=${obj.pk}: missing file storage_key.`);
        counts.skipped++;
        continue;
      }
      const id = deterministicLegacyId("receipt", obj.pk);
      const claimId = deterministicLegacyId("expense", obj.fields.claim as number | string);
      statements.push({
        table: "expense_receipts",
        sql: `INSERT INTO expense_receipts (id, legacy_id, claim_id, storage_key, size_bytes, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(claimId)}, ${sqlLiteral(storageKey)}, ${sqlLiteral(asInt(obj.fields.size_bytes, 0))}, ${sqlLiteral(parseTimestampMs(obj.fields.uploaded_at ?? obj.fields.created_at, nowMs))}) ON CONFLICT DO NOTHING;`,
      });
      counts.expenseReceipts++;
    }
  }

  // 24. Alumni email recipients
  for (const obj of objects) {
    if (obj.model === "alumni.alumniemailrecipient") {
      const id = deterministicLegacyId("alumnirecip", obj.pk);
      const email = asString(obj.fields.recipient_email ?? obj.fields.email)
        .trim()
        .toLowerCase();
      statements.push({
        table: "alumni_email_recipients",
        sql: `INSERT INTO alumni_email_recipients (id, legacy_id, email) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(email)}) ON CONFLICT(id) DO NOTHING;`,
      });
      counts.alumniRecipients++;
    }
  }
  for (const obj of objects) {
    if (obj.model !== "alumni.alumniupdatetoken") continue;
    const rawToken = asString(obj.fields.token).trim();
    if (!rawToken) {
      warnings.push(`Skipped alumni.alumniupdatetoken pk=${obj.pk}: missing token.`);
      counts.skipped++;
      continue;
    }
    const id = deterministicLegacyId("alumnitoken", obj.pk);
    const createdAt = parseTimestampMs(obj.fields.created_at, nowMs);
    const expiresAt = createdAt + 24 * 60 * 60 * 1_000;
    const tokenHash = sha256HexForImport(rawToken);
    statements.push({
      table: "alumni_update_tokens",
      sql: `INSERT INTO alumni_update_tokens (id, token, email, expires_at, used_at, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(tokenHash)}, ${sqlLiteral(asString(obj.fields.email).trim().toLowerCase())}, ${sqlLiteral(expiresAt)}, NULL, ${sqlLiteral(createdAt)}) ON CONFLICT(id) DO UPDATE SET token = excluded.token, email = excluded.email, expires_at = excluded.expires_at, created_at = excluded.created_at;`,
    });
    counts.alumniUpdateTokens++;
  }

  // 25. Attendance events
  for (const obj of objects) {
    if (obj.model === "attendance.attendanceevent") {
      const id = deterministicLegacyId("attevent", obj.pk);
      const slug = asString(obj.fields.slug, `meeting-${obj.pk}`);
      const codeSecret = asString(obj.fields.code_secret).trim() || randomBytes(20).toString("hex");
      statements.push({
        table: "attendance_events",
        sql: `INSERT INTO attendance_events (id, legacy_id, slug, title, description, start_at, end_at, allow_non_members, code_secret, code_validity_seconds, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(slug)}, ${sqlLiteral(asString(obj.fields.title, slug))}, ${sqlLiteral(asString(obj.fields.description))}, ${sqlLiteral(parseTimestampMs(obj.fields.start_datetime, nowMs))}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.end_datetime))}, ${sqlLiteral(asBool(obj.fields.allow_non_members, false))}, ${sqlLiteral(codeSecret)}, ${sqlLiteral(asInt(obj.fields.code_validity_time, 30))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET title = excluded.title, end_at = excluded.end_at;`,
      });
      counts.attendanceEvents++;
    }
  }

  // 25b. Attendance non-members, changes, and meeting-scoped polls
  for (const obj of objects) {
    if (obj.model !== "attendance.nonmemberattendee") continue;
    const id = deterministicLegacyId("attnonmember", obj.pk);
    const name = asString(obj.fields.name, `Guest ${obj.pk}`).trim();
    statements.push({
      table: "attendance_non_members",
      sql: `INSERT INTO attendance_non_members (id, legacy_id, name, normalized_name) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(name)}, ${sqlLiteral(name.toLowerCase())}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, normalized_name = excluded.normalized_name;`,
    });
    counts.attendanceNonMembers++;
  }
  for (const obj of objects) {
    if (obj.model !== "attendance.attendancechange") continue;
    const id = deterministicLegacyId("attchange", obj.pk);
    const eventId = deterministicLegacyId("attevent", obj.fields.event as number | string);
    const userId =
      obj.fields.user !== null && obj.fields.user !== undefined
        ? deterministicLegacyId("user", obj.fields.user as number | string)
        : null;
    const nonMemberId =
      obj.fields.non_member !== null && obj.fields.non_member !== undefined
        ? deterministicLegacyId("attnonmember", obj.fields.non_member as number | string)
        : null;
    statements.push({
      table: "attendance_changes",
      sql: `INSERT INTO attendance_changes (id, legacy_id, event_id, user_id, non_member_id, change_type, timestamp) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(eventId)}, ${sqlLiteral(userId)}, ${sqlLiteral(nonMemberId)}, ${sqlLiteral(asInt(obj.fields.type, 0))}, ${sqlLiteral(parseTimestampMs(obj.fields.timestamp, nowMs))}) ON CONFLICT(id) DO UPDATE SET change_type = excluded.change_type, timestamp = excluded.timestamp;`,
    });
    counts.attendanceChanges++;
  }
  for (const obj of objects) {
    if (obj.model !== "attendance.attendancepoll") continue;
    const id = deterministicLegacyId("attpoll", obj.pk);
    const questionId = deterministicLegacyId("poll", obj.fields.question as number | string);
    const eventId = deterministicLegacyId("attevent", obj.fields.event as number | string);
    statements.push({
      table: "attendance_polls",
      sql: `INSERT INTO attendance_polls (id, question_id, event_id) VALUES (${sqlLiteral(id)}, ${sqlLiteral(questionId)}, ${sqlLiteral(eventId)}) ON CONFLICT(id) DO UPDATE SET question_id = excluded.question_id, event_id = excluded.event_id;`,
    });
    counts.attendancePolls++;
  }

  // 25c. Exam bank singleton settings
  for (const obj of objects) {
    if (obj.model !== "exambank.exambankaccesssettings") continue;
    statements.push({
      table: "exam_bank_settings",
      sql: `INSERT INTO exam_bank_settings (id, require_sign_in, password_hash, updated_at) VALUES ('legacy-settings', ${sqlLiteral(asBool(obj.fields.require_sign_in, true))}, ${sqlLiteral(asNullableString(obj.fields.password_hash))}, ${sqlLiteral(nowMs)}) ON CONFLICT(id) DO UPDATE SET require_sign_in = excluded.require_sign_in, password_hash = excluded.password_hash;`,
    });
    counts.examBankSettings++;
  }

  // 26. CTF events, flags, and post-mortems
  for (const obj of objects) {
    if (obj.model === "ctf.ctf") {
      const id = deterministicLegacyId("ctf", obj.pk);
      const slug = asString(obj.fields.slug, `ctf-${obj.pk}`);
      const startMs = parseTimestampMs(obj.fields.start_date, nowMs);
      const endMs = parseTimestampMs(obj.fields.end_date, startMs + 86_400_000);
      pushChunkedUpsert(statements, {
        table: "ctf_events",
        columns: [
          "id",
          "legacy_id",
          "slug",
          "title_sv",
          "title_en",
          "title_fi",
          "content_sv",
          "content_en",
          "content_fi",
          "start_date",
          "end_date",
          "published_at",
          "created_at",
        ],
        values: [
          id,
          asInt(obj.pk),
          slug,
          asString(obj.fields.title_sv ?? obj.fields.title, slug),
          asNullableString(obj.fields.title_en),
          asNullableString(obj.fields.title_fi),
          asString(obj.fields.content_sv ?? obj.fields.content),
          asNullableString(obj.fields.content_en),
          asNullableString(obj.fields.content_fi),
          startMs,
          endMs,
          parseNullableTimestampMs(obj.fields.published_time),
          nowMs,
        ],
        chunkColumns: new Set(["content_sv", "content_en", "content_fi"]),
      });
      counts.ctfEvents++;
    }
  }
  for (const obj of objects) {
    if (obj.model === "ctf.flag") {
      const id = deterministicLegacyId("ctfflag", obj.pk);
      const ctfId = deterministicLegacyId("ctf", obj.fields.ctf as number | string);
      const solverId =
        obj.fields.solver !== null && obj.fields.solver !== undefined
          ? deterministicLegacyId("user", obj.fields.solver as number | string)
          : null;
      statements.push({
        table: "ctf_flags",
        sql: `INSERT INTO ctf_flags (id, legacy_id, ctf_id, slug, title, flag_value, clues, solution, solver_id, solved_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(ctfId)}, ${sqlLiteral(asString(obj.fields.slug, `flag-${obj.pk}`))}, ${sqlLiteral(asString(obj.fields.title, `Flag ${obj.pk}`))}, ${sqlLiteral(asString(obj.fields.flag))}, ${sqlLiteral(asString(obj.fields.clues))}, ${sqlLiteral(asString(obj.fields.solution))}, ${sqlLiteral(solverId)}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.solved_date))}) ON CONFLICT(id) DO UPDATE SET title = excluded.title, flag_value = excluded.flag_value, clues = excluded.clues, solution = excluded.solution, solver_id = excluded.solver_id, solved_at = excluded.solved_at;`,
      });
      counts.ctfFlags++;
    } else if (obj.model === "ctf.postmortem") {
      const id = deterministicLegacyId("ctfpm", obj.pk);
      const ctfId = deterministicLegacyId("ctf", obj.fields.ctf as number | string);
      statements.push({
        table: "ctf_post_mortems",
        sql: `INSERT INTO ctf_post_mortems (id, legacy_id, ctf_id, overview, published_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(ctfId)}, ${sqlLiteral(asString(obj.fields.overview))}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.published_time))}) ON CONFLICT(id) DO UPDATE SET overview = excluded.overview, published_at = excluded.published_at;`,
      });
      counts.ctfPostMortems++;
    }
  }

  // 26b. CTF guesses
  for (const obj of objects) {
    if (obj.model !== "ctf.guess") continue;
    const id = deterministicLegacyId("ctfguess", obj.pk);
    const ctfId = deterministicLegacyId("ctf", obj.fields.ctf as number | string);
    const flagId = deterministicLegacyId("ctfflag", obj.fields.flag as number | string);
    const userId = deterministicLegacyId("user", obj.fields.user as number | string);
    statements.push({
      table: "ctf_guesses",
      sql: `INSERT INTO ctf_guesses (id, legacy_id, ctf_id, flag_id, user_id, guess, correct, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(ctfId)}, ${sqlLiteral(flagId)}, ${sqlLiteral(userId)}, ${sqlLiteral(asString(obj.fields.guess))}, ${sqlLiteral(asBool(obj.fields.correct, false))}, ${sqlLiteral(parseTimestampMs(obj.fields.timestamp, nowMs))}) ON CONFLICT(id) DO NOTHING;`,
    });
    counts.ctfGuesses++;
  }

  // 27. Klotterplanket posts (SF) & Lucia candidates (KK)
  for (const obj of objects) {
    if (obj.model === "klotterplanket.post") {
      const id = deterministicLegacyId("klotter", obj.pk);
      statements.push({
        table: "klotter_posts",
        sql: `INSERT INTO klotter_posts (id, legacy_id, pseudonym, content, created_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(asInt(obj.pk))}, ${sqlLiteral(asString(obj.fields.pseudonym, "Anon"))}, ${sqlLiteral(asString(obj.fields.content))}, ${sqlLiteral(parseTimestampMs(obj.fields.created_at ?? obj.fields.timestamp, nowMs))}) ON CONFLICT(id) DO NOTHING;`,
      });
      counts.klotterPosts++;
    } else if (obj.model === "lucia.candidate") {
      const id = deterministicLegacyId("lucia", obj.pk);
      const slug = asString(obj.fields.slug, `candidate-${obj.pk}`);
      pushChunkedUpsert(statements, {
        table: "lucia_candidates",
        columns: [
          "id",
          "legacy_id",
          "slug",
          "title",
          "content",
          "img_url",
          "poll_url",
          "published_at",
          "created_at",
        ],
        values: [
          id,
          asInt(obj.pk),
          slug,
          asString(obj.fields.title, slug),
          asString(obj.fields.content),
          asString(obj.fields.img_url),
          asString(obj.fields.poll_url),
          parseNullableTimestampMs(obj.fields.published_time),
          parseTimestampMs(obj.fields.created_date, nowMs),
        ],
        chunkColumns: new Set(["content"]),
      });
      counts.luciaCandidates++;
    }
  }

  // 28. WebAuthn passkeys (django_otp_webauthn.webauthncredential -> Better Auth passkey)
  for (const obj of objects) {
    if (obj.model !== "django_otp_webauthn.webauthncredential") continue;
    if (!asBool(obj.fields.confirmed, false)) continue;
    const userPk = obj.fields.user;
    if (userPk === null || userPk === undefined) continue;
    const credBytes = decodeLegacyBinaryField(obj.fields.credential_id);
    const pubKeyBytes = decodeLegacyBinaryField(obj.fields.public_key);
    if (!credBytes || !pubKeyBytes) {
      warnings.push(
        `Skipped django_otp_webauthn.webauthncredential pk=${obj.pk}: invalid credential_id or public_key binary encoding.`,
      );
      counts.skipped++;
      continue;
    }

    const id = deterministicLegacyId("passkey", obj.pk);
    const userId = deterministicLegacyId("user", userPk as number | string);
    const credentialId = bytesToBase64UrlNoPad(credBytes);
    const publicKey = bytesToBase64(pubKeyBytes);
    const counter = Math.max(0, asInt(obj.fields.sign_count, 0));
    const deviceType = asBool(obj.fields.backup_eligible, false) ? "multiDevice" : "singleDevice";
    const backedUp = asBool(obj.fields.backup_state, false);
    const transports = normalizeWebAuthnTransports(obj.fields.transports);
    const aaguid = asNullableString(obj.fields.aaguid);
    const name = asNullableString(obj.fields.name) ?? "Passkey";
    const createdAt = parseTimestampMs(obj.fields.created_at, nowMs);

    statements.push({
      table: "passkey",
      sql: `INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, transports, created_at, last_used_at, aaguid) VALUES (${sqlLiteral(id)}, ${sqlLiteral(name)}, ${sqlLiteral(publicKey)}, ${sqlLiteral(userId)}, ${sqlLiteral(credentialId)}, ${sqlLiteral(counter)}, ${sqlLiteral(deviceType)}, ${sqlLiteral(backedUp)}, ${sqlLiteral(transports || null)}, ${sqlLiteral(createdAt)}, ${sqlLiteral(parseNullableTimestampMs(obj.fields.last_used_at))}, ${sqlLiteral(aaguid)}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, public_key = excluded.public_key, credential_id = excluded.credential_id, counter = MAX(passkey.counter, excluded.counter), device_type = excluded.device_type, backed_up = excluded.backed_up, transports = excluded.transports, last_used_at = CASE WHEN passkey.last_used_at IS NULL OR excluded.last_used_at > passkey.last_used_at THEN excluded.last_used_at ELSE passkey.last_used_at END, aaguid = excluded.aaguid;`,
    });
    counts.passkeys++;
  }

  // Warn if confirmed TOTP devices exist in the dump but no BETTER_AUTH_SECRET was supplied
  if (!encryptedTwoFactorByUserPk) {
    const unmigratedTotpUsers = new Set<string>();
    for (const obj of objects) {
      if (obj.model === "otp_totp.totpdevice" && asBool(obj.fields.confirmed, false)) {
        if (obj.fields.user !== null && obj.fields.user !== undefined) {
          unmigratedTotpUsers.add(String(obj.fields.user));
        }
      }
    }
    if (unmigratedTotpUsers.size > 0) {
      warnings.push(
        `Skipped ${unmigratedTotpUsers.size} confirmed otp_totp.totpdevice record(s): set BETTER_AUTH_SECRET in the environment (or use mapDjangoDumpToD1SqlAsync) to encrypt and migrate TOTP 2FA secrets and backup codes.`,
      );
    }
  }

  for (const obj of objects) {
    if (obj.model === "members.member" && obj.fields.github_id) {
      warnings.push(
        `members.member pk=${obj.pk} github_id was not imported; the member must link GitHub again.`,
      );
    }
  }

  return {
    association: association.id,
    counts,
    warnings,
    statements,
  };
}

/**
 * Async wrapper around `mapDjangoDumpToD1Sql` that additionally encrypts confirmed
 * Django TOTP 2FA secrets (`otp_totp.totpdevice`) and static backup codes
 * (`otp_static.statictoken`) using `BETTER_AUTH_SECRET` via Better Auth's
 * `symmetricEncrypt` so enrolled members keep working without re-enrolling.
 */
export async function mapDjangoDumpToD1SqlAsync(
  objects: DjangoDumpObject[],
  associationId: AssociationId,
  options?: {
    nowMs?: number;
    betterAuthSecret?: string;
  },
): Promise<MigrationReport> {
  const nowMs = options?.nowMs ?? Date.now();
  const secret = options?.betterAuthSecret?.trim() ?? "";
  if (!secret) {
    return mapDjangoDumpToD1Sql(objects, associationId, nowMs);
  }
  const encrypted = await encryptTwoFactorPayloadsForDump(objects, secret);
  return mapDjangoDumpToD1Sql(objects, associationId, nowMs, {
    encryptedTwoFactorByUserPk: encrypted.byUserPk,
    extraWarnings: encrypted.warnings,
  });
}
