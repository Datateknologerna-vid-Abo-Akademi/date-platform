import { eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { account, passkey } from "./schema";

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
       )
     RETURNING id`,
  )
    .bind(passkeyId, userId, userId, userId)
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
 * active login method (password, OAuth account, or another passkey). Returns
 * true when the passkey does not belong to the user so Better Auth's own
 * ownership check can return the standard error.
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
       LIMIT 1`,
    ).bind(userId, userId, passkeyId),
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
  const [accounts, pluginPasskeys] = await db.batch([
    db
      .select({
        id: account.id,
        accountId: account.accountId,
        providerId: account.providerId,
        password: account.password,
      })
      .from(account)
      .where(eq(account.userId, userId)),
    db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).limit(1),
  ]);

  if (pluginPasskeys.length > 0) {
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
       )
     RETURNING id`,
  )
    .bind(userId, userId, userId)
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
