import crypto from "node:crypto";

export interface SuperuserUserRecord {
  id: string;
  username: string | null;
  name: string;
  email: string;
  is_active: number | boolean;
  is_superuser: number | boolean;
  two_factor_enabled?: number | boolean;
}

const USERNAME_PATTERN = /^[A-Za-z0-9@.+_-]{2,60}$/;
const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sqlLiteral(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  return `'${value.replace(/'/g, "''")}'`;
}

export function validateSuperuserUsername(raw: string): string {
  const trimmed = raw.trim();
  if (!USERNAME_PATTERN.test(trimmed)) {
    throw new Error(
      "Username must be 2-60 characters and contain only letters, digits, or @ . + _ -.",
    );
  }
  return trimmed;
}

export function validateSuperuserEmail(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || !SIMPLE_EMAIL_PATTERN.test(trimmed)) {
    throw new Error("Please enter a valid email address.");
  }
  return trimmed;
}

export function validateSuperuserPassword(password: string): string {
  if (password.length < 8) {
    throw new Error("Password must be at least 8 characters long.");
  }
  return password;
}

export function buildListSuperusersSql(): string {
  return "SELECT id, username, name, email, is_active, is_superuser, two_factor_enabled FROM user WHERE is_superuser = 1 ORDER BY username, email;";
}

export function buildLookupUserSql(identifier: string): string {
  const trimmed = identifier.trim();
  if (!trimmed) {
    throw new Error("User identifier (username or email) is required.");
  }
  const lower = trimmed.toLowerCase();
  return `SELECT id, username, name, email, is_active, is_superuser, two_factor_enabled FROM user WHERE LOWER(username) = ${sqlLiteral(lower)} OR LOWER(email) = ${sqlLiteral(lower)} LIMIT 2;`;
}

export function buildCheckConflictsSql(username: string, email: string): string {
  return `SELECT id, username, email FROM user WHERE LOWER(username) = ${sqlLiteral(username.toLowerCase())} OR LOWER(email) = ${sqlLiteral(email.toLowerCase())} LIMIT 2;`;
}

export function buildCreateSuperuserSql(params: {
  userId?: string;
  accountId?: string;
  auditId?: string;
  username: string;
  email: string;
  name: string;
  passwordHash: string;
  nowMs?: number;
}): { userId: string; statements: string[] } {
  const userId = params.userId ?? crypto.randomUUID();
  const accountRowId = params.accountId ?? crypto.randomUUID();
  const auditId = params.auditId ?? crypto.randomUUID();
  const nowMs = params.nowMs ?? Date.now();
  const username = validateSuperuserUsername(params.username);
  const email = validateSuperuserEmail(params.email);
  const name = params.name.trim() || username;
  const parts = name.split(/\s+/);
  const firstName = parts[0] ?? "";
  const lastName = parts.slice(1).join(" ");

  const detailsJson = JSON.stringify({
    source: "cli",
    username,
    email,
  });

  const statements = [
    `INSERT INTO user (id, name, email, email_verified, username, display_username, two_factor_enabled, is_active, is_superuser, created_at, updated_at) VALUES (${sqlLiteral(userId)}, ${sqlLiteral(name)}, ${sqlLiteral(email)}, 1, ${sqlLiteral(username)}, ${sqlLiteral(username)}, 0, 1, 1, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)});`,
    `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (${sqlLiteral(accountRowId)}, ${sqlLiteral(userId)}, 'credential', ${sqlLiteral(userId)}, ${sqlLiteral(params.passwordHash)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)});`,
    `INSERT INTO member_profiles (user_id, first_name, last_name, phone, address, postal_code, city, country, archive_access_eligible, updated_at) VALUES (${sqlLiteral(userId)}, ${sqlLiteral(firstName)}, ${sqlLiteral(lastName)}, '', '', '', '', 'Finland', 0, ${sqlLiteral(nowMs)});`,
    `INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, summary, details_json, created_at) VALUES (${sqlLiteral(auditId)}, NULL, 'member.superuser.create', 'member', ${sqlLiteral(userId)}, ${sqlLiteral(`Created superuser ${username} via CLI`)}, ${sqlLiteral(detailsJson)}, ${sqlLiteral(nowMs)});`,
  ];

  return { userId, statements };
}

export function buildGrantSuperuserSql(params: {
  userId: string;
  username: string | null;
  email: string;
  auditId?: string;
  nowMs?: number;
}): string[] {
  const auditId = params.auditId ?? crypto.randomUUID();
  const nowMs = params.nowMs ?? Date.now();
  const label = params.username || params.email;
  const detailsJson = JSON.stringify({
    source: "cli",
    oldIsSuperuser: false,
    newIsSuperuser: true,
  });

  return [
    `UPDATE user SET is_superuser = 1, updated_at = ${sqlLiteral(nowMs)} WHERE id = ${sqlLiteral(params.userId)};`,
    `INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, summary, details_json, created_at) VALUES (${sqlLiteral(auditId)}, NULL, 'member.superuser.grant', 'member', ${sqlLiteral(params.userId)}, ${sqlLiteral(`Granted superuser status to ${label} via CLI`)}, ${sqlLiteral(detailsJson)}, ${sqlLiteral(nowMs)});`,
  ];
}

/**
 * Builds an atomic guarded revoke statement that refuses to demote the last active superuser,
 * followed by a verification query returning the resulting `is_superuser` flag.
 */
export function buildRevokeSuperuserSql(params: {
  userId: string;
  username: string | null;
  email: string;
  auditId?: string;
  nowMs?: number;
}): { updateSql: string; auditSql: string } {
  const auditId = params.auditId ?? crypto.randomUUID();
  const nowMs = params.nowMs ?? Date.now();
  const label = params.username || params.email;
  const detailsJson = JSON.stringify({
    source: "cli",
    oldIsSuperuser: true,
    newIsSuperuser: false,
  });

  const updateSql = `UPDATE user SET is_superuser = 0, updated_at = ${sqlLiteral(nowMs)} WHERE id = ${sqlLiteral(params.userId)} AND (is_active = 0 OR EXISTS (SELECT 1 FROM user AS u_other WHERE u_other.is_superuser = 1 AND u_other.is_active = 1 AND u_other.id <> ${sqlLiteral(params.userId)})) RETURNING id;`;
  const auditSql = `INSERT INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, summary, details_json, created_at) VALUES (${sqlLiteral(auditId)}, NULL, 'member.superuser.revoke', 'member', ${sqlLiteral(params.userId)}, ${sqlLiteral(`Revoked superuser status from ${label} via CLI`)}, ${sqlLiteral(detailsJson)}, ${sqlLiteral(nowMs)});`;

  return { updateSql, auditSql };
}
