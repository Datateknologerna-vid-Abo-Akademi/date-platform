import { hashPassword, symmetricDecrypt } from "better-auth/crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  account,
  authBackupCodes,
  passkey,
  passkeyCredentials,
  session,
  twoFactor,
  user,
} from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { adminAuditLog } from "@/platform/permissions/schema";
import { PermissionGuardError } from "@/platform/permissions/service";

async function countEncryptedBackupCodes(
  env: PlatformEnv,
  encryptedBackupCodes: string | null | undefined,
): Promise<number> {
  if (!encryptedBackupCodes || !env.BETTER_AUTH_SECRET) return 0;
  try {
    const decrypted = await symmetricDecrypt({
      key: env.BETTER_AUTH_SECRET,
      data: encryptedBackupCodes,
    });
    const parsed: unknown = JSON.parse(decrypted);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

export async function getMemberTwoFactorSummaryAdmin(env: PlatformEnv, memberUserId: string) {
  const db = createDb(env.DB);
  const [totpRows, backupRows, passkeyRows, legacyPasskeyRows] = await db.batch([
    db
      .select({
        id: twoFactor.id,
        verified: twoFactor.verified,
        failedVerificationCount: twoFactor.failedVerificationCount,
        lockedUntil: twoFactor.lockedUntil,
        backupCodes: twoFactor.backupCodes,
      })
      .from(twoFactor)
      .where(eq(twoFactor.userId, memberUserId)),
    db
      .select({ id: authBackupCodes.id })
      .from(authBackupCodes)
      .where(and(eq(authBackupCodes.userId, memberUserId), sql`${authBackupCodes.usedAt} IS NULL`)),
    db
      .select({
        id: passkey.id,
        name: passkey.name,
        createdAt: passkey.createdAt,
        lastUsedAt: passkey.lastUsedAt,
      })
      .from(passkey)
      .where(eq(passkey.userId, memberUserId)),
    db
      .select({ id: passkeyCredentials.id })
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, memberUserId)),
  ]);
  const encryptedCounts = await Promise.all(
    totpRows.map((row) => countEncryptedBackupCodes(env, row.backupCodes)),
  );
  const betterAuthBackupCount = encryptedCounts.reduce((sum, value) => sum + value, 0);
  return {
    totpDevices: totpRows.map(({ backupCodes: _hidden, ...rest }) => rest),
    activeBackupCodeCount: Math.max(backupRows.length, betterAuthBackupCount),
    passkeys: passkeyRows,
    legacyPasskeyCount: legacyPasskeyRows.length,
  };
}

export async function disableMemberTwoFactorAdmin(
  env: PlatformEnv,
  actorUserId: string,
  memberUserId: string,
) {
  const db = createDb(env.DB);
  const [actorRow, targetRow] = await db.batch([
    db
      .select({ id: user.id, isSuperuser: user.isSuperuser })
      .from(user)
      .where(eq(user.id, actorUserId))
      .limit(1),
    db
      .select({ id: user.id, isSuperuser: user.isSuperuser })
      .from(user)
      .where(eq(user.id, memberUserId))
      .limit(1),
  ]);
  if (targetRow[0]?.isSuperuser && !actorRow[0]?.isSuperuser) {
    throw new PermissionGuardError(
      "forbidden",
      "Only a superuser can disable 2FA for a superuser.",
    );
  }
  const now = new Date();
  await db.batch([
    db.delete(twoFactor).where(eq(twoFactor.userId, memberUserId)),
    db.delete(authBackupCodes).where(eq(authBackupCodes.userId, memberUserId)),
    db.delete(passkey).where(eq(passkey.userId, memberUserId)),
    db.delete(passkeyCredentials).where(eq(passkeyCredentials.userId, memberUserId)),
    db
      .update(user)
      .set({ twoFactorEnabled: false, updatedAt: now })
      .where(eq(user.id, memberUserId)),
    db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId,
      action: "member.2fa.disable",
      targetType: "member",
      targetId: memberUserId,
      summary: "Disabled 2FA and cleared passkeys and backup codes for member",
      detailsJson: JSON.stringify({
        clearedTotp: true,
        clearedBackupCodes: true,
        clearedPasskeys: true,
      }),
      createdAt: now,
    }),
  ]);
  return { ok: true as const };
}

export async function bulkDisableMembersTwoFactorAdmin(
  env: PlatformEnv,
  actor: { id: string; isSuperuser: boolean },
  memberIds: readonly string[],
): Promise<{ ok: true; updated: number }> {
  const ids = Array.from(new Set(memberIds.map((id) => id.trim()).filter(Boolean)));
  if (ids.length === 0) {
    return { ok: true, updated: 0 };
  }

  const db = createDb(env.DB);
  const BULK_CHUNK_SIZE = 50;
  const [actorRow] = await db
    .select({ id: user.id, isSuperuser: user.isSuperuser })
    .from(user)
    .where(eq(user.id, actor.id))
    .limit(1);
  const actorIsSuperuser = Boolean(actor.isSuperuser && actorRow?.isSuperuser);

  const validIds: string[] = [];
  for (let i = 0; i < ids.length; i += BULK_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + BULK_CHUNK_SIZE);
    const rows = await db
      .select({ id: user.id, isSuperuser: user.isSuperuser })
      .from(user)
      .where(inArray(user.id, chunk));
    for (const row of rows) {
      if (row.isSuperuser && !actorIsSuperuser) {
        throw new PermissionGuardError(
          "forbidden",
          "Only a superuser can disable 2FA for a superuser.",
        );
      }
      validIds.push(row.id);
    }
  }

  if (validIds.length === 0) {
    return { ok: true, updated: 0 };
  }

  const now = new Date();
  for (let i = 0; i < validIds.length; i += BULK_CHUNK_SIZE) {
    const chunk = validIds.slice(i, i + BULK_CHUNK_SIZE);
    const isLastChunk = i + BULK_CHUNK_SIZE >= validIds.length;
    if (isLastChunk) {
      await db.batch([
        db.delete(twoFactor).where(inArray(twoFactor.userId, chunk)),
        db.delete(authBackupCodes).where(inArray(authBackupCodes.userId, chunk)),
        db.delete(passkey).where(inArray(passkey.userId, chunk)),
        db.delete(passkeyCredentials).where(inArray(passkeyCredentials.userId, chunk)),
        db
          .update(user)
          .set({ twoFactorEnabled: false, updatedAt: now })
          .where(inArray(user.id, chunk)),
        db.insert(adminAuditLog).values({
          id: crypto.randomUUID(),
          actorUserId: actor.id,
          action: "member.2fa.bulk_disable",
          targetType: "member",
          targetId: validIds.length === 1 ? (validIds[0] ?? "bulk") : "bulk",
          summary: `Disabled 2FA and cleared passkeys and backup codes for ${validIds.length} member(s)`,
          detailsJson: JSON.stringify({
            memberCount: validIds.length,
            clearedTotp: true,
            clearedBackupCodes: true,
            clearedPasskeys: true,
          }),
          createdAt: now,
        }),
      ]);
    } else {
      await db.batch([
        db.delete(twoFactor).where(inArray(twoFactor.userId, chunk)),
        db.delete(authBackupCodes).where(inArray(authBackupCodes.userId, chunk)),
        db.delete(passkey).where(inArray(passkey.userId, chunk)),
        db.delete(passkeyCredentials).where(inArray(passkeyCredentials.userId, chunk)),
        db
          .update(user)
          .set({ twoFactorEnabled: false, updatedAt: now })
          .where(inArray(user.id, chunk)),
      ]);
    }
  }

  return { ok: true, updated: validIds.length };
}

export async function setAdminMemberPassword(
  env: PlatformEnv,
  actorUserId: string,
  memberUserId: string,
  newPassword: string,
): Promise<{ ok: true } | { ok: false; code: "not_found" | "password_too_short" }> {
  if (newPassword.length < 8 || newPassword.length > 128) {
    return { ok: false, code: "password_too_short" };
  }
  const db = createDb(env.DB);
  const [existingUser, existingCredential] = await db.batch([
    db.select({ id: user.id }).from(user).where(eq(user.id, memberUserId)).limit(1),
    db
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, memberUserId), eq(account.providerId, "credential")))
      .limit(1),
  ]);
  if (!existingUser[0]) {
    return { ok: false, code: "not_found" };
  }

  const now = new Date();
  const passwordHash = await hashPassword(newPassword);

  const credentialStmt = existingCredential[0]
    ? db
        .update(account)
        .set({ password: passwordHash, updatedAt: now })
        .where(eq(account.id, existingCredential[0].id))
    : db.insert(account).values({
        id: crypto.randomUUID(),
        accountId: memberUserId,
        providerId: "credential",
        userId: memberUserId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });

  await db.batch([
    credentialStmt,
    db.delete(session).where(eq(session.userId, memberUserId)),
    db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId,
      action: "member.password.reset",
      targetType: "member",
      targetId: memberUserId,
      summary: "Reset member password and revoked active sessions",
      detailsJson: JSON.stringify({ revokedSessions: true }),
      createdAt: now,
    }),
  ]);
  return { ok: true };
}
