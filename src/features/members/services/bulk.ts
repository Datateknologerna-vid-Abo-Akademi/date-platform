import { and, eq, inArray, sql } from "drizzle-orm";
import { session, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  buildConditionalRawOutboxInsert,
  dispatchOutboxEntriesFastPath,
  type PreparedOutboxEntry,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { adminAuditLog, staffGroupMembers, staffGroups } from "@/platform/permissions/schema";
import { syncAssociationPermissions } from "@/platform/permissions/seed";
import { PermissionGuardError } from "@/platform/permissions/service";
import { buildMemberActivationEmail } from "./shared";

export async function bulkSetMembersActive(
  env: PlatformEnv,
  memberUserIds: string[],
  isActive: boolean,
) {
  const ids = Array.from(new Set(memberUserIds)).slice(0, 50);
  if (ids.length === 0) return { updated: 0 };

  const db = createDb(env.DB);
  const now = new Date();
  const BULK_CHUNK_SIZE = 40;

  if (!isActive) {
    // Fetch active superuser IDs with 0 bound parameters and validate the full bulk set in JS
    // before mutating anything so deactivating all superusers fails before any write.
    const activeSuperusers = await db
      .select({ id: user.id })
      .from(user)
      .where(sql`${user.isSuperuser} = 1 AND ${user.isActive} = 1`);

    const idSet = new Set(ids);
    const targetedSuperuserIds = activeSuperusers
      .map((row) => row.id)
      .filter((id) => idSet.has(id));
    const remainingSuperusers = activeSuperusers.filter((row) => !idSet.has(row.id));

    if (targetedSuperuserIds.length > 0 && remainingSuperusers.length === 0) {
      throw new PermissionGuardError(
        "last_superuser",
        "The last active superuser cannot be demoted or deactivated.",
      );
    }

    // Chunk in batches of <= 40 IDs so each SQL statement stays well below D1's 100 bound
    // parameter limit (2 SET params + 40 IN params + 40 NOT IN params = 82 max) while still
    // atomically protecting the last active superuser and revoking Better Auth sessions.
    const allUpdatedIds: string[] = [];
    for (let i = 0; i < ids.length; i += BULK_CHUNK_SIZE) {
      const chunk = ids.slice(i, i + BULK_CHUNK_SIZE);
      const [updatedRows] = await db.batch([
        db
          .update(user)
          .set({ isActive: false, updatedAt: now })
          .where(
            and(
              inArray(user.id, chunk),
              sql`(${user.isSuperuser} = 0 OR (SELECT COUNT(*) FROM ${user} AS u_check WHERE u_check.is_superuser = 1 AND u_check.is_active = 1 AND u_check.id NOT IN (${sql.join(
                chunk.map((id) => sql`${id}`),
                sql`, `,
              )})) > 0)`,
            ),
          )
          .returning({ id: user.id }),
        db
          .delete(session)
          .where(
            and(
              inArray(session.userId, chunk),
              sql`EXISTS (SELECT 1 FROM ${user} AS u_session_check WHERE u_session_check.id = ${session.userId} AND u_session_check.is_active = 0)`,
            ),
          ),
      ]);
      for (const row of updatedRows) {
        allUpdatedIds.push(row.id);
      }
    }

    if (targetedSuperuserIds.length > 0) {
      const updatedSet = new Set(allUpdatedIds);
      if (targetedSuperuserIds.some((suId) => !updatedSet.has(suId))) {
        throw new PermissionGuardError(
          "last_superuser",
          "The last active superuser cannot be demoted or deactivated.",
        );
      }
    }
    return { updated: allUpdatedIds.length };
  }

  const association = getAssociationConfig(env);
  const ACTIVATE_CHUNK_SIZE = 20;
  let updatedCount = 0;
  const toDispatch: PreparedOutboxEntry[] = [];

  for (let i = 0; i < ids.length; i += ACTIVATE_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + ACTIVATE_CHUNK_SIZE);
    const chunkBefore = await db
      .select({
        id: user.id,
        email: user.email,
        name: user.name,
        isActive: user.isActive,
        updatedAt: user.updatedAt,
      })
      .from(user)
      .where(inArray(user.id, chunk));
    if (chunkBefore.length === 0) continue;

    const maxPrevUpdatedAt = chunkBefore.reduce(
      (max, row) => Math.max(max, row.updatedAt?.getTime() ?? 0),
      0,
    );
    const batchNow = new Date(Math.max(now.getTime(), maxPrevUpdatedAt + 1));
    const batchNowMs = batchNow.getTime();

    const batchStmts: D1PreparedStatement[] = [];
    const notifyByUserId = new Map<
      string,
      { entry: PreparedOutboxEntry; updateStmtIndex: number }
    >();

    for (const member of chunkBefore) {
      const updateStmtIndex = batchStmts.length;
      const shouldVerify = !isPlaceholderEmail(member.email);
      if (!member.isActive && shouldVerify) {
        const entry = prepareOutboxEntry(
          buildMemberActivationEmail(association, { email: member.email, name: member.name }),
          { now: batchNow },
        );
        batchStmts.push(
          env.DB.prepare(
            `UPDATE user
             SET is_active = 1, email_verified = 1, updated_at = ?
             WHERE id = ? AND is_active = 0`,
          ).bind(batchNowMs, member.id),
        );
        batchStmts.push(
          buildConditionalRawOutboxInsert(
            env,
            entry,
            "SELECT 1 FROM user WHERE id = ? AND is_active = 1 AND updated_at = ?",
            [member.id, batchNowMs],
          ),
        );
        notifyByUserId.set(member.id, { entry, updateStmtIndex });
      } else {
        batchStmts.push(
          env.DB.prepare(
            `UPDATE user
             SET is_active = 1, email_verified = ?, updated_at = ?
             WHERE id = ?`,
          ).bind(shouldVerify ? 1 : 0, batchNowMs, member.id),
        );
      }
    }

    const results = await env.DB.batch(batchStmts);
    for (const member of chunkBefore) {
      const notifyInfo = notifyByUserId.get(member.id);
      if (notifyInfo) {
        const changed = Number(results[notifyInfo.updateStmtIndex]?.meta?.changes ?? 0);
        if (changed > 0) {
          updatedCount += changed;
          toDispatch.push(notifyInfo.entry);
        } else {
          updatedCount += 1;
        }
      } else {
        updatedCount += 1;
      }
    }
  }

  if (toDispatch.length > 0) {
    await dispatchOutboxEntriesFastPath(env, toDispatch, { now });
  }

  return { updated: updatedCount };
}

export async function bulkSetMemberStaffGroup(
  env: PlatformEnv,
  memberUserIds: string[],
  groupIdentifier: string,
  enabled: boolean,
  actorUserId?: string,
) {
  const db = createDb(env.DB);
  const ids = Array.from(new Set(memberUserIds)).slice(0, 50);
  if (ids.length === 0) return { updated: 0 };

  const needle = groupIdentifier.trim();
  let matchedGroups = await db
    .select({ id: staffGroups.id, name: staffGroups.name })
    .from(staffGroups)
    .where(
      sql`${staffGroups.id} = ${needle} OR LOWER(${staffGroups.name}) = ${needle.toLowerCase()}`,
    )
    .limit(1);
  if (!matchedGroups[0] && getAssociationConfig(env).staffGroups.includes(needle)) {
    await syncAssociationPermissions(env, getAssociationConfig(env).id);
    matchedGroups = await db
      .select({ id: staffGroups.id, name: staffGroups.name })
      .from(staffGroups)
      .where(
        sql`${staffGroups.id} = ${needle} OR LOWER(${staffGroups.name}) = ${needle.toLowerCase()}`,
      )
      .limit(1);
  }
  const targetGroup = matchedGroups[0];
  if (!targetGroup) {
    return { updated: 0 };
  }

  const existingUsers = await db.select({ id: user.id }).from(user).where(inArray(user.id, ids));
  const validIds = existingUsers.map((row) => row.id);
  if (validIds.length === 0) {
    return { updated: 0 };
  }

  const now = new Date();
  if (enabled) {
    const auditInsert = db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId: actorUserId ?? null,
      action: "member.groups.bulk_add",
      targetType: "group",
      targetId: targetGroup.id,
      summary: `Added ${validIds.length} member(s) to group "${targetGroup.name}"`,
      detailsJson: JSON.stringify({ groupId: targetGroup.id, memberCount: validIds.length }),
      createdAt: now,
    });
    const memberInserts = validIds.map((uid) =>
      db
        .insert(staffGroupMembers)
        .values({
          userId: uid,
          groupId: targetGroup.id,
          assignedBy: actorUserId ?? null,
          assignedAt: now,
        })
        .onConflictDoNothing(),
    );
    await db.batch([auditInsert, ...memberInserts]);
  } else {
    await db.batch([
      db
        .delete(staffGroupMembers)
        .where(
          and(
            eq(staffGroupMembers.groupId, targetGroup.id),
            inArray(staffGroupMembers.userId, validIds),
          ),
        ),
      db.insert(adminAuditLog).values({
        id: crypto.randomUUID(),
        actorUserId: actorUserId ?? null,
        action: "member.groups.bulk_remove",
        targetType: "group",
        targetId: targetGroup.id,
        summary: `Removed ${validIds.length} member(s) from group "${targetGroup.name}"`,
        detailsJson: JSON.stringify({ groupId: targetGroup.id, memberCount: validIds.length }),
        createdAt: now,
      }),
    ]);
  }

  return { updated: validIds.length };
}
