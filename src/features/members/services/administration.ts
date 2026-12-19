import { hashPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import { account, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { generatePlaceholderEmail, isPlaceholderEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  buildConditionalRawOutboxInsert,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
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

  const now = new Date(Math.max(Date.now(), (current[0].updatedAt?.getTime() ?? 0) + 1));
  const nowMs = now.getTime();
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

  const guardSuperuser = needsSingleMemberSuperuserGuard({
    isActive: input.isActive,
    isSuperuser: current[0].isSuperuser,
  });
  const nextName = input.name.trim() || current[0].name;
  const activationEntry =
    becomingActive && !emailIsPlaceholder
      ? prepareOutboxEntry(
          buildMemberActivationEmail(getAssociationConfig(env), {
            email,
            name: input.name || current[0].name,
          }),
          { now },
        )
      : null;

  const userUpdateStmt = env.DB.prepare(
    `UPDATE user
     SET name = ?, email = ?, username = ?, display_username = ?, is_active = ?, email_verified = ?, updated_at = ?
     WHERE id = ?
       AND (
         ? = 0 OR is_superuser = 0 OR is_active = 0 OR EXISTS (
           SELECT 1 FROM user AS u_superuser_check
           WHERE u_superuser_check.is_superuser = 1
             AND u_superuser_check.is_active = 1
             AND u_superuser_check.id <> ?
         )
       )`,
  ).bind(
    nextName,
    email,
    username,
    username,
    input.isActive ? 1 : 0,
    nextEmailVerified ? 1 : 0,
    nowMs,
    memberUserId,
    guardSuperuser ? 1 : 0,
    memberUserId,
  );

  const profileUpsertStmt = env.DB.prepare(
    `INSERT INTO member_profiles (
       user_id, first_name, last_name, phone, address, postal_code, city, country,
       membership_type_id, year_of_admission, archive_access_eligible, updated_at
     )
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM user WHERE id = ? AND updated_at = ?)
     ON CONFLICT(user_id) DO UPDATE SET
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       phone = excluded.phone,
       address = excluded.address,
       postal_code = excluded.postal_code,
       city = excluded.city,
       country = excluded.country,
       membership_type_id = excluded.membership_type_id,
       year_of_admission = excluded.year_of_admission,
       archive_access_eligible = excluded.archive_access_eligible,
       updated_at = excluded.updated_at`,
  ).bind(
    memberUserId,
    nextProfile.firstName,
    nextProfile.lastName,
    nextProfile.phone,
    nextProfile.address,
    nextProfile.postalCode,
    nextProfile.city,
    nextProfile.country,
    input.membershipTypeId,
    input.yearOfAdmission,
    input.archiveAccessEligible ? 1 : 0,
    nowMs,
    memberUserId,
    nowMs,
  );

  const batchStmts: D1PreparedStatement[] = [userUpdateStmt, profileUpsertStmt];
  if (!input.isActive) {
    batchStmts.push(
      env.DB.prepare(
        `DELETE FROM session
         WHERE user_id = ?
           AND EXISTS (SELECT 1 FROM user WHERE id = ? AND is_active = 0 AND updated_at = ?)`,
      ).bind(memberUserId, memberUserId, nowMs),
    );
  }
  if (activationEntry) {
    batchStmts.push(
      buildConditionalRawOutboxInsert(
        env,
        activationEntry,
        "SELECT 1 FROM user WHERE id = ? AND is_active = 1 AND updated_at = ?",
        [memberUserId, nowMs],
      ),
    );
  }

  let updateResult: D1Result | undefined;
  try {
    [updateResult] = await env.DB.batch(batchStmts);
  } catch (error) {
    const conflict = classifyMemberUniqueConstraintError(error);
    if (conflict) return { ok: false, code: conflict };
    throw error;
  }

  if (!updateResult?.meta?.changes) {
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

  if (activationEntry) {
    await dispatchOutboxEntriesFastPath(env, [activationEntry], { now });
  }
  return { ok: true };
}
