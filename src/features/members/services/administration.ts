import { hashPassword } from "better-auth/crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { account, session, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { generatePlaceholderEmail, isPlaceholderEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { enqueueJob } from "@/platform/jobs/producer";
import { adminAuditLog, staffGroupMembers, staffGroups } from "@/platform/permissions/schema";
import { syncAssociationPermissions } from "@/platform/permissions/seed";
import { PermissionGuardError } from "@/platform/permissions/service";
import { memberProfiles } from "../schema";
import { RealEmailSchema } from "../validation";
import {
  buildMemberActivationEmail,
  classifyMemberUniqueConstraintError,
  needsSingleMemberSuperuserGuard,
} from "./shared";

export async function createAdminMember(
  env: PlatformEnv,
  input: {
    name: string;
    email?: string;
    allowMissingEmail?: boolean;
    username: string;
    password: string;
    firstName: string;
    lastName: string;
    membershipTypeId: string | null;
    isActive: boolean;
  },
): Promise<
  | { ok: true; id: string; email: string; isPlaceholderEmail: boolean }
  | {
      ok: false;
      code: "duplicate_email" | "duplicate_username" | "missing_email" | "invalid_email";
    }
> {
  const db = createDb(env.DB);
  const allowMissingEmail = input.allowMissingEmail === true;
  const rawEmail = (input.email ?? "").trim();
  const id = crypto.randomUUID();
  let email: string;

  if (!rawEmail) {
    if (!allowMissingEmail) {
      return { ok: false, code: "missing_email" };
    }
    email = generatePlaceholderEmail(id);
  } else {
    const parsedEmail = RealEmailSchema.safeParse(rawEmail);
    if (!parsedEmail.success) {
      return { ok: false, code: "invalid_email" };
    }
    email = parsedEmail.data;
  }

  const emailIsPlaceholder = isPlaceholderEmail(email);
  const username = input.username.trim();
  const [existingEmail, existingUsername] = await db.batch([
    db.select({ id: user.id }).from(user).where(sql`LOWER(${user.email}) = ${email}`).limit(1),
    db.select({ id: user.id }).from(user).where(eq(user.username, username)).limit(1),
  ]);
  if (existingEmail.length > 0) return { ok: false, code: "duplicate_email" };
  if (existingUsername.length > 0) return { ok: false, code: "duplicate_username" };

  const now = new Date();
  const passwordHash = await hashPassword(input.password);
  const fullName =
    input.name.trim() || `${input.firstName.trim()} ${input.lastName.trim()}`.trim() || username;
  try {
    await db.batch([
      db.insert(user).values({
        id,
        name: fullName,
        email,
        emailVerified: input.isActive && !emailIsPlaceholder,
        username,
        displayUsername: username,
        isActive: input.isActive,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: crypto.randomUUID(),
        accountId: id,
        providerId: "credential",
        userId: id,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(memberProfiles).values({
        userId: id,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        membershipTypeId: input.membershipTypeId,
        updatedAt: now,
      }),
    ]);
  } catch (error) {
    const conflict = classifyMemberUniqueConstraintError(error);
    if (conflict) return { ok: false, code: conflict };
    throw error;
  }
  return { ok: true, id, email, isPlaceholderEmail: emailIsPlaceholder };
}

export async function updateAdminMember(
  env: PlatformEnv,
  memberUserId: string,
  input: {
    name: string;
    email?: string;
    allowMissingEmail?: boolean;
    username: string;
    isActive: boolean;
    membershipTypeId: string | null;
    yearOfAdmission: number | null;
    archiveAccessEligible: boolean;
    firstName?: string;
    lastName?: string;
    phone?: string;
    address?: string;
    postalCode?: string;
    city?: string;
    country?: string;
  },
): Promise<
  | { ok: true }
  | {
      ok: false;
      code:
        | "not_found"
        | "duplicate_email"
        | "duplicate_username"
        | "missing_email"
        | "invalid_email";
    }
> {
  const db = createDb(env.DB);
  const [current, existingProfile] = await db.batch([
    db.select().from(user).where(eq(user.id, memberUserId)).limit(1),
    db.select().from(memberProfiles).where(eq(memberProfiles.userId, memberUserId)).limit(1),
  ]);
  if (!current[0]) return { ok: false, code: "not_found" };

  const allowMissingEmail = input.allowMissingEmail === true;
  const rawEmail = (input.email ?? "").trim();
  const currentEmail = current[0].email;
  const currentIsPlaceholder = isPlaceholderEmail(currentEmail);
  let email: string;

  if (!rawEmail) {
    if (!allowMissingEmail) {
      return { ok: false, code: "missing_email" };
    }
    email = currentIsPlaceholder ? currentEmail : generatePlaceholderEmail(memberUserId);
  } else if (
    allowMissingEmail &&
    currentIsPlaceholder &&
    rawEmail.toLowerCase() === currentEmail.toLowerCase()
  ) {
    email = currentEmail;
  } else {
    const parsedEmail = RealEmailSchema.safeParse(rawEmail);
    if (!parsedEmail.success) {
      return { ok: false, code: "invalid_email" };
    }
    email = parsedEmail.data;
  }

  const emailIsPlaceholder = isPlaceholderEmail(email);
  const emailChanged = email.toLowerCase() !== currentEmail.toLowerCase();
  const username = input.username.trim();
  const [emailOwner, usernameOwner] = await db.batch([
    db
      .select({ id: user.id })
      .from(user)
      .where(sql`LOWER(${user.email}) = ${email.toLowerCase()}`)
      .limit(1),
    db.select({ id: user.id }).from(user).where(eq(user.username, username)).limit(1),
  ]);
  if (emailOwner[0] && emailOwner[0].id !== memberUserId) {
    return { ok: false, code: "duplicate_email" };
  }
  if (usernameOwner[0] && usernameOwner[0].id !== memberUserId) {
    return { ok: false, code: "duplicate_username" };
  }

  const now = new Date();
  const becomingActive = input.isActive && !current[0].isActive;
  const nextEmailVerified = emailIsPlaceholder
    ? false
    : input.isActive
      ? true
      : emailChanged
        ? false
        : current[0].emailVerified;
  const profile = existingProfile[0];
  const nextProfile = {
    firstName: input.firstName?.trim() ?? profile?.firstName ?? "",
    lastName: input.lastName?.trim() ?? profile?.lastName ?? "",
    phone: input.phone?.trim() ?? profile?.phone ?? "",
    address: input.address?.trim() ?? profile?.address ?? "",
    postalCode: input.postalCode?.trim() ?? profile?.postalCode ?? "",
    city: input.city?.trim() ?? profile?.city ?? "",
    country: input.country?.trim() || profile?.country || "Finland",
  };

  const superuserGuard = sql`(${user.isSuperuser} = 0 OR ${user.isActive} = 0 OR EXISTS (SELECT 1 FROM ${user} AS u_superuser_check WHERE u_superuser_check.is_superuser = 1 AND u_superuser_check.is_active = 1 AND u_superuser_check.id <> ${memberUserId}))`;
  const updateWhere = needsSingleMemberSuperuserGuard({
    isActive: input.isActive,
    isSuperuser: current[0].isSuperuser,
  })
    ? and(eq(user.id, memberUserId), superuserGuard)
    : eq(user.id, memberUserId);
  let updatedUser: Array<{ id: string }>;
  try {
    updatedUser = await db
      .update(user)
      .set({
        name: input.name.trim() || current[0].name,
        email,
        username,
        displayUsername: username,
        isActive: input.isActive,
        emailVerified: nextEmailVerified,
        updatedAt: now,
      })
      .where(updateWhere)
      .returning({ id: user.id });
  } catch (error) {
    const conflict = classifyMemberUniqueConstraintError(error);
    if (conflict) return { ok: false, code: conflict };
    throw error;
  }
  if (updatedUser.length === 0) {
    const stillExists = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, memberUserId))
      .limit(1);
    if (!stillExists[0]) {
      return { ok: false, code: "not_found" };
    }
    throw new PermissionGuardError(
      "last_superuser",
      "The last active superuser cannot be demoted or deactivated.",
    );
  }
  const profileUpsert = db
    .insert(memberProfiles)
    .values({
      userId: memberUserId,
      ...nextProfile,
      membershipTypeId: input.membershipTypeId,
      yearOfAdmission: input.yearOfAdmission,
      archiveAccessEligible: input.archiveAccessEligible,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: memberProfiles.userId,
      set: {
        ...nextProfile,
        membershipTypeId: input.membershipTypeId,
        yearOfAdmission: input.yearOfAdmission,
        archiveAccessEligible: input.archiveAccessEligible,
        updatedAt: now,
      },
    });
  if (!input.isActive) {
    await db.batch([profileUpsert, db.delete(session).where(eq(session.userId, memberUserId))]);
  } else {
    await profileUpsert;
  }
  if (becomingActive && !emailIsPlaceholder) {
    const association = getAssociationConfig(env);
    try {
      await enqueueJob(
        env,
        buildMemberActivationEmail(association, {
          email,
          name: input.name || current[0].name,
        }),
      );
    } catch (error) {
      console.error("Failed to enqueue member activation email:", error);
    }
  }
  return { ok: true };
}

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
  const before: Array<{ id: string; email: string; name: string; isActive: boolean }> = [];
  let updatedCount = 0;
  for (let i = 0; i < ids.length; i += BULK_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + BULK_CHUNK_SIZE);
    const chunkBefore = await db
      .select({ id: user.id, email: user.email, name: user.name, isActive: user.isActive })
      .from(user)
      .where(inArray(user.id, chunk));
    before.push(...chunkBefore);

    const updatedRows = await db
      .update(user)
      .set({
        isActive: true,
        emailVerified: sql`CASE WHEN LOWER(${user.email}) LIKE '%.invalid' OR LOWER(${user.email}) LIKE '%@invalid' OR TRIM(${user.email}) = '' THEN 0 ELSE 1 END`,
        updatedAt: now,
      })
      .where(inArray(user.id, chunk))
      .returning({ id: user.id });
    updatedCount += updatedRows.length;
  }

  const toNotify = before.filter((member) => !member.isActive && !isPlaceholderEmail(member.email));
  if (toNotify.length > 0) {
    const results = await Promise.allSettled(
      toNotify.map((member) =>
        enqueueJob(
          env,
          buildMemberActivationEmail(association, { email: member.email, name: member.name }),
        ),
      ),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        console.error("Failed to enqueue member activation email:", result.reason);
      }
    }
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
