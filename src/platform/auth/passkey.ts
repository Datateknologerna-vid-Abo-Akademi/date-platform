import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { isLocalHostname } from "@/platform/routing/local-host";
import { fromBase64Url, randomHex, sha256Hex, toBase64Url } from "@/platform/security/encoding";
import {
  account,
  authBackupCodes,
  passkey,
  passkeyCredentials,
  twoFactor,
  user,
  webauthnChallenges,
} from "./schema";

export const WEBAUTHN_CHALLENGE_TTL_SECONDS = 5 * 60;
export const BACKUP_CODE_COUNT = 10;
const UTF8_ENCODER = new TextEncoder();

/**
 * Strict WebAuthn RP ID & Origin validation (parity with `members/tests_webauthn.py`):
 * - Requires HTTPS in production; allows HTTP only for `localhost` / `127.0.0.1`.
 * - Rejects cross-origin or subdomain-spoofed origins.
 */
export function validateWebAuthnOrigin(
  submittedOrigin: string,
  expectedOrigin: string,
):
  | { ok: true; rpId: string }
  | { ok: false; code: "invalid_origin" | "insecure_origin" | "origin_mismatch" } {
  let submitted: URL;
  let expected: URL;
  try {
    submitted = new URL(submittedOrigin);
    expected = new URL(expectedOrigin);
  } catch {
    return { ok: false, code: "invalid_origin" };
  }

  const isLocalhost = isLocalHostname(submitted.hostname, {
    allowSubdomains: false,
    allowIpv6Loopback: false,
  });
  if (submitted.protocol !== "https:" && !(submitted.protocol === "http:" && isLocalhost)) {
    return { ok: false, code: "insecure_origin" };
  }

  if (submitted.origin !== expected.origin) {
    return { ok: false, code: "origin_mismatch" };
  }

  return { ok: true, rpId: expected.hostname };
}

/**
 * Checks WebAuthn sign-count monotonicity to detect cloned authenticators.
 * Per WebAuthn spec: if both stored and incoming counters are 0, authenticators
 * that do not support counters are allowed; otherwise incoming must exceed stored.
 */
export function isValidSignCounter(storedCounter: number, incomingCounter: number): boolean {
  if (storedCounter === 0 && incomingCounter === 0) {
    return true;
  }
  return incomingCounter > storedCounter;
}

export async function verifyEs256Signature(params: {
  publicKeySpkiBase64Url: string;
  challenge: string;
  signatureBase64Url: string;
}): Promise<boolean> {
  try {
    const keyBytes = fromBase64Url(params.publicKeySpkiBase64Url);
    const sigBytes = fromBase64Url(params.signatureBase64Url);
    const cryptoKey = await crypto.subtle.importKey(
      "spki",
      keyBytes,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      cryptoKey,
      sigBytes,
      UTF8_ENCODER.encode(params.challenge),
    );
  } catch {
    return false;
  }
}

export async function issueWebAuthnChallenge(
  env: PlatformEnv,
  purpose: "register" | "authenticate",
  subjectKey: string,
): Promise<{ challengeId: string; challenge: string }> {
  const challengeBytes = new Uint8Array(32);
  crypto.getRandomValues(challengeBytes);
  const challenge = toBase64Url(challengeBytes);
  const challengeId = crypto.randomUUID();
  const now = new Date();
  const db = createDb(env.DB);
  await db.insert(webauthnChallenges).values({
    id: challengeId,
    purpose,
    subjectKey,
    challenge,
    expiresAt: new Date(now.getTime() + WEBAUTHN_CHALLENGE_TTL_SECONDS * 1000),
    createdAt: now,
  });
  return { challengeId, challenge };
}

/**
 * Atomically consumes a single-use D1 challenge with `DELETE ... RETURNING` so
 * concurrent replays and mismatched subjects cannot reuse it.
 */
export async function consumeWebAuthnChallenge(
  env: PlatformEnv,
  purpose: "register" | "authenticate",
  challengeId: string,
  expectedSubjectKey: string,
): Promise<string | null> {
  const db = createDb(env.DB);
  const consumed = await db
    .delete(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.id, challengeId),
        eq(webauthnChallenges.purpose, purpose),
        eq(webauthnChallenges.subjectKey, expectedSubjectKey),
        gt(webauthnChallenges.expiresAt, new Date()),
      ),
    )
    .returning({ challenge: webauthnChallenges.challenge });
  return consumed[0]?.challenge ?? null;
}

export async function registerPasskeyCredential(
  env: PlatformEnv,
  input: {
    userId: string;
    challengeId: string;
    credentialId: string;
    publicKeySpki: string;
    signature: string;
    origin: string;
    expectedOrigin: string;
    name?: string;
    transports?: string[];
    backedUp?: boolean;
  },
) {
  const originCheck = validateWebAuthnOrigin(input.origin, input.expectedOrigin);
  if (!originCheck.ok) return originCheck;

  const challenge = await consumeWebAuthnChallenge(
    env,
    "register",
    input.challengeId,
    input.userId,
  );
  if (!challenge) {
    return { ok: false as const, code: "invalid_or_expired_challenge" as const };
  }

  const verified = await verifyEs256Signature({
    publicKeySpkiBase64Url: input.publicKeySpki,
    challenge,
    signatureBase64Url: input.signature,
  });
  if (!verified) {
    return { ok: false as const, code: "invalid_signature" as const };
  }

  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  const now = new Date();
  try {
    await db.insert(passkeyCredentials).values({
      id,
      userId: input.userId,
      credentialId: input.credentialId,
      publicKeySpki: input.publicKeySpki,
      algorithm: "ES256",
      name: input.name?.trim() || "Passkey",
      counter: 0,
      transportsJson: JSON.stringify(input.transports ?? []),
      backedUp: Boolean(input.backedUp),
      createdAt: now,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false as const, code: "credential_already_registered" as const };
    }
    throw error;
  }

  return { ok: true as const, id };
}

export async function authenticateWithPasskey(
  env: PlatformEnv,
  input: {
    challengeId: string;
    subjectKey: string;
    credentialId: string;
    signature: string;
    newCounter: number;
    origin: string;
    expectedOrigin: string;
  },
) {
  const originCheck = validateWebAuthnOrigin(input.origin, input.expectedOrigin);
  if (!originCheck.ok) return originCheck;

  const challenge = await consumeWebAuthnChallenge(
    env,
    "authenticate",
    input.challengeId,
    input.subjectKey,
  );
  if (!challenge) {
    return { ok: false as const, code: "invalid_or_expired_challenge" as const };
  }

  const db = createDb(env.DB);
  const [row] = await db
    .select({
      cred: passkeyCredentials,
      ownerId: user.id,
      ownerIsActive: user.isActive,
    })
    .from(passkeyCredentials)
    .leftJoin(user, eq(user.id, passkeyCredentials.userId))
    .where(eq(passkeyCredentials.credentialId, input.credentialId))
    .limit(1);
  if (!row) {
    return { ok: false as const, code: "credential_not_found" as const };
  }
  const { cred } = row;
  if (!row.ownerId || !row.ownerIsActive) {
    return { ok: false as const, code: "user_inactive" as const };
  }

  const verified = await verifyEs256Signature({
    publicKeySpkiBase64Url: cred.publicKeySpki,
    challenge,
    signatureBase64Url: input.signature,
  });
  if (!verified) {
    return { ok: false as const, code: "invalid_signature" as const };
  }

  if (!isValidSignCounter(cred.counter, input.newCounter)) {
    return { ok: false as const, code: "cloned_authenticator_detected" as const };
  }

  await db
    .update(passkeyCredentials)
    .set({ counter: input.newCounter, lastUsedAt: new Date() })
    .where(eq(passkeyCredentials.id, cred.id));

  return { ok: true as const, userId: row.ownerId, credentialId: cred.id };
}

export async function listPasskeysForUser(env: PlatformEnv, userId: string) {
  const db = createDb(env.DB);
  return db
    .select({
      id: passkeyCredentials.id,
      name: passkeyCredentials.name,
      algorithm: passkeyCredentials.algorithm,
      backedUp: passkeyCredentials.backedUp,
      createdAt: passkeyCredentials.createdAt,
      lastUsedAt: passkeyCredentials.lastUsedAt,
    })
    .from(passkeyCredentials)
    .where(eq(passkeyCredentials.userId, userId))
    .orderBy(desc(passkeyCredentials.createdAt));
}

export async function deletePasskeyForUser(env: PlatformEnv, userId: string, passkeyId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(passkeyCredentials)
    .where(and(eq(passkeyCredentials.id, passkeyId), eq(passkeyCredentials.userId, userId)))
    .returning({ id: passkeyCredentials.id });
  return deleted.length > 0;
}

/**
 * Atomically deletes a Better Auth passkey only when the member keeps another
 * login method (password, GitHub, or another passkey) in the same SQL statement.
 */
export async function deletePasskeyAccountForUser(
  env: PlatformEnv,
  userId: string,
  passkeyId: string,
): Promise<{ ok: true } | { ok: false; code: "cannot_remove_last_login_method" | "not_found" }> {
  const deleted = await env.DB.prepare(
    `DELETE FROM passkey
     WHERE id = ? AND user_id = ?
       AND (
         EXISTS (
           SELECT 1 FROM account
           WHERE account.user_id = ?
             AND (
               account.provider_id = 'github'
               OR (
                 account.provider_id = 'credential'
                 AND account.password IS NOT NULL
                 AND account.password <> ''
               )
             )
         )
         OR (SELECT COUNT(*) FROM passkey WHERE user_id = ?) > 1
         OR EXISTS (SELECT 1 FROM passkey_credentials WHERE passkey_credentials.user_id = ?)
       )
     RETURNING id`,
  )
    .bind(passkeyId, userId, userId, userId, userId)
    .all<{ id: string }>();
  if ((deleted.results?.length ?? 0) > 0) {
    return { ok: true };
  }
  const exists = await env.DB.prepare("SELECT id FROM passkey WHERE id = ? AND user_id = ?")
    .bind(passkeyId, userId)
    .first<{ id: string }>();
  if (!exists) {
    return { ok: false, code: "not_found" };
  }
  return { ok: false, code: "cannot_remove_last_login_method" };
}

/**
 * Checks whether deleting the given Better Auth passkey would leave another
 * active login method (password, OAuth account, another plugin passkey, or a
 * legacy passkey credential). Returns true when the passkey does not belong to
 * the user so Better Auth's own ownership check can return the standard error.
 */
export async function canRemovePasskeyMethod(
  env: PlatformEnv,
  userId: string,
  passkeyId: string,
): Promise<boolean> {
  const [ownedRes, remainingRes] = await env.DB.batch([
    env.DB.prepare("SELECT id FROM passkey WHERE id = ? AND user_id = ? LIMIT 1").bind(
      passkeyId,
      userId,
    ),
    env.DB.prepare(
      `SELECT 1 AS ok
       WHERE EXISTS (
         SELECT 1 FROM account
         WHERE account.user_id = ?
           AND (
             account.provider_id <> 'credential'
             OR (account.password IS NOT NULL AND account.password <> '')
           )
       )
       OR EXISTS (
         SELECT 1 FROM passkey
         WHERE passkey.user_id = ? AND passkey.id <> ?
       )
       OR EXISTS (
         SELECT 1 FROM passkey_credentials
         WHERE passkey_credentials.user_id = ?
       )
       LIMIT 1`,
    ).bind(userId, userId, passkeyId, userId),
  ]);
  if ((ownedRes?.results?.length ?? 0) === 0) {
    return true;
  }
  return (remainingRes?.results?.length ?? 0) > 0;
}

/**
 * Checks whether unlinking a Better Auth account row would leave the member
 * with at least one remaining login method (password, another OAuth account,
 * or any registered passkey).
 */
export async function canRemoveAuthAccountMethod(
  env: PlatformEnv,
  userId: string,
  target: { accountId?: string; providerId?: string },
): Promise<boolean> {
  const db = createDb(env.DB);
  const [accounts, legacyPasskeys, pluginPasskeys] = await db.batch([
    db
      .select({
        id: account.id,
        accountId: account.accountId,
        providerId: account.providerId,
        password: account.password,
      })
      .from(account)
      .where(eq(account.userId, userId)),
    db
      .select({ id: passkeyCredentials.id })
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, userId))
      .limit(1),
    db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).limit(1),
  ]);

  if (legacyPasskeys.length > 0 || pluginPasskeys.length > 0) {
    return true;
  }

  const matched = accounts.find(
    (row) =>
      (target.accountId && (row.id === target.accountId || row.accountId === target.accountId)) ||
      (!target.accountId && target.providerId && row.providerId === target.providerId),
  );
  if (!matched) {
    return true;
  }

  return accounts.some(
    (row) =>
      row.id !== matched.id &&
      (row.providerId !== "credential" || Boolean(row.password && row.password.length > 0)),
  );
}

/**
 * Parity with Django `members/tests_webauthn.py::MemberHas2faTests`:
 * returns true if the member has verified TOTP 2FA OR at least one registered passkey.
 */
export async function memberHas2faEnabled(env: PlatformEnv, userId: string): Promise<boolean> {
  const db = createDb(env.DB);
  const [userRow, totpRow, passkeyRow, pluginPasskeyRow] = await db.batch([
    db
      .select({ twoFactorEnabled: user.twoFactorEnabled })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1),
    db
      .select({ id: twoFactor.id })
      .from(twoFactor)
      .where(and(eq(twoFactor.userId, userId), eq(twoFactor.verified, true)))
      .limit(1),
    db
      .select({ id: passkeyCredentials.id })
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, userId))
      .limit(1),
    db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).limit(1),
  ]);
  return Boolean(
    userRow[0]?.twoFactorEnabled || totpRow[0] || passkeyRow[0] || pluginPasskeyRow[0],
  );
}

/**
 * Generates fresh single-use backup codes (replaces any prior set) and returns the
 * plaintext codes ONCE for user download (`BackupTokensDownloadTests`).
 */
export async function regenerateBackupCodes(
  env: PlatformEnv,
  userId: string,
  count = BACKUP_CODE_COUNT,
): Promise<{ codes: string[]; downloadText: string }> {
  const db = createDb(env.DB);
  const now = new Date();
  const codes: string[] = [];
  const rows: Array<typeof authBackupCodes.$inferInsert> = [];
  for (let i = 0; i < count; i++) {
    const hex = randomHex(5);
    const code = `${hex.slice(0, 5)}-${hex.slice(5, 10)}`;
    codes.push(code);
    rows.push({
      id: crypto.randomUUID(),
      userId,
      codeHash: await sha256Hex(code),
      usedAt: null,
      createdAt: now,
    });
  }

  const deleteStmt = db.delete(authBackupCodes).where(eq(authBackupCodes.userId, userId));
  if (rows.length > 0) {
    await db.batch([deleteStmt, db.insert(authBackupCodes).values(rows)]);
  } else {
    await deleteStmt;
  }

  return {
    codes,
    downloadText: `# Backup recovery codes (single-use)\n${codes.join("\n")}\n`,
  };
}

export async function consumeBackupCode(
  env: PlatformEnv,
  userId: string,
  submittedCode: string,
): Promise<boolean> {
  const clean = submittedCode.trim().toLowerCase();
  if (!clean) return false;
  const hash = await sha256Hex(clean);
  const db = createDb(env.DB);
  const updated = await db
    .update(authBackupCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(authBackupCodes.userId, userId),
        eq(authBackupCodes.codeHash, hash),
        isNull(authBackupCodes.usedAt),
      ),
    )
    .returning({ id: authBackupCodes.id });
  return updated.length > 0;
}

/**
 * Links a GitHub OAuth account to a member, rejecting if that GitHub ID is already
 * linked to another member (parity with `GitHubConnectViewTests`).
 */
export async function linkGithubAccount(
  env: PlatformEnv,
  userId: string,
  githubAccountId: string,
): Promise<{ ok: true } | { ok: false; code: "already_linked_elsewhere" }> {
  const db = createDb(env.DB);
  const existing = await db.query.account.findFirst({
    where: and(eq(account.providerId, "github"), eq(account.accountId, githubAccountId)),
  });
  if (existing && existing.userId !== userId) {
    return { ok: false, code: "already_linked_elsewhere" };
  }
  if (!existing) {
    const now = new Date();
    try {
      await db.insert(account).values({
        id: crypto.randomUUID(),
        accountId: githubAccountId,
        providerId: "github",
        userId,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const raced = await db.query.account.findFirst({
        where: and(eq(account.providerId, "github"), eq(account.accountId, githubAccountId)),
      });
      if (raced && raced.userId !== userId) {
        return { ok: false, code: "already_linked_elsewhere" };
      }
      if (!raced) throw error;
    }
  }
  return { ok: true };
}

/**
 * Unlinks GitHub OAuth, refusing if the user has neither a password nor a passkey
 * so they cannot lock themselves out (`GitHubDisconnectViewTests`).
 */
export async function unlinkGithubAccount(
  env: PlatformEnv,
  userId: string,
): Promise<{ ok: true } | { ok: false; code: "cannot_remove_last_login_method" | "not_linked" }> {
  const deleted = await env.DB.prepare(
    `DELETE FROM account
     WHERE user_id = ? AND provider_id = 'github'
       AND (
         EXISTS (
           SELECT 1 FROM account AS cred
           WHERE cred.user_id = ?
             AND cred.provider_id = 'credential'
             AND cred.password IS NOT NULL
             AND cred.password <> ''
         )
         OR EXISTS (SELECT 1 FROM passkey WHERE passkey.user_id = ?)
         OR EXISTS (SELECT 1 FROM passkey_credentials WHERE passkey_credentials.user_id = ?)
       )
     RETURNING id`,
  )
    .bind(userId, userId, userId, userId)
    .all<{ id: string }>();
  if ((deleted.results?.length ?? 0) > 0) {
    return { ok: true };
  }
  const exists = await env.DB.prepare(
    "SELECT id FROM account WHERE user_id = ? AND provider_id = 'github' LIMIT 1",
  )
    .bind(userId)
    .first<{ id: string }>();
  if (!exists) {
    return { ok: false, code: "not_linked" };
  }
  return { ok: false, code: "cannot_remove_last_login_method" };
}
