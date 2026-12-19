import { hashPassword } from "better-auth/crypto";
import { and, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { account, session, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  buildConditionalRawOutboxInsert,
  buildOutboxInsertStmt,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { PermissionGuardError } from "@/platform/permissions/service";
import { memberProfiles, membershipTypes, subscriptionPayments } from "../schema";
import {
  getAssociationSignupConfig,
  type MemberSignupInput,
  MemberSignupSchema,
} from "../validation";
import {
  buildMemberActivationEmail,
  buildMemberSignupAdminNotificationEmail,
  classifyMemberUniqueConstraintError,
} from "./shared";

export async function getMemberActiveSubscription(
  env: PlatformEnv,
  userId: string,
  now = new Date(),
) {
  const db = createDb(env.DB);
  const [active] = await db
    .select()
    .from(subscriptionPayments)
    .where(
      and(
        eq(subscriptionPayments.userId, userId),
        or(isNull(subscriptionPayments.dateExpires), gte(subscriptionPayments.dateExpires, now)),
      ),
    )
    .orderBy(
      sql`CASE WHEN ${subscriptionPayments.dateExpires} IS NULL THEN 0 ELSE 1 END ASC`,
      desc(subscriptionPayments.dateExpires),
      desc(subscriptionPayments.datePaid),
    )
    .limit(1);

  return active ?? null;
}

export async function getMemberProfileByUserId(env: PlatformEnv, userId: string) {
  const db = createDb(env.DB);
  const now = new Date();
  const [rows, activePayments] = await db.batch([
    db
      .select({
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        isActive: user.isActive,
        twoFactorEnabled: user.twoFactorEnabled,
        firstName: memberProfiles.firstName,
        lastName: memberProfiles.lastName,
        phone: memberProfiles.phone,
        address: memberProfiles.address,
        postalCode: memberProfiles.postalCode,
        city: memberProfiles.city,
        country: memberProfiles.country,
        yearOfAdmission: memberProfiles.yearOfAdmission,
        membershipTypeName: sql<string | null>`${membershipTypes.name}`.as("membership_type_name"),
        permissionProfile: membershipTypes.permissionProfile,
        archiveAccessEligible: memberProfiles.archiveAccessEligible,
      })
      .from(user)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(eq(user.id, userId))
      .limit(1),
    db
      .select({ dateExpires: subscriptionPayments.dateExpires })
      .from(subscriptionPayments)
      .where(
        and(
          eq(subscriptionPayments.userId, userId),
          or(isNull(subscriptionPayments.dateExpires), gte(subscriptionPayments.dateExpires, now)),
        ),
      )
      .orderBy(
        sql`CASE WHEN ${subscriptionPayments.dateExpires} IS NULL THEN 0 ELSE 1 END ASC`,
        desc(subscriptionPayments.dateExpires),
        desc(subscriptionPayments.datePaid),
      )
      .limit(1),
  ]);

  const profile = rows[0];
  if (!profile) {
    return null;
  }

  const activePayment = activePayments[0] ?? null;
  return {
    ...profile,
    hasActiveSubscription: Boolean(activePayment),
    subscriptionExpiresAt: activePayment?.dateExpires ?? null,
  };
}

export async function updateMemberProfile(
  env: PlatformEnv,
  userId: string,
  input: {
    firstName: string;
    lastName: string;
    phone: string;
    address: string;
    postalCode: string;
    city: string;
    country: string;
  },
) {
  const db = createDb(env.DB);
  const now = new Date();
  const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`.trim();

  await db.batch([
    db
      .update(user)
      .set({
        name: fullName || undefined,
        updatedAt: now,
      })
      .where(eq(user.id, userId)),
    db
      .insert(memberProfiles)
      .values({
        userId,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        phone: input.phone.trim(),
        address: input.address.trim(),
        postalCode: input.postalCode.trim(),
        city: input.city.trim(),
        country: input.country.trim() || "Finland",
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: memberProfiles.userId,
        set: {
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          phone: input.phone.trim(),
          address: input.address.trim(),
          postalCode: input.postalCode.trim(),
          city: input.city.trim(),
          country: input.country.trim() || "Finland",
          updatedAt: now,
        },
      }),
  ]);
}

async function loadSignupOptions(env: PlatformEnv) {
  const config = getAssociationSignupConfig(getAssociationConfig(env));
  const types = config.enabled
    ? await createDb(env.DB)
        .select({ id: membershipTypes.id, name: membershipTypes.name })
        .from(membershipTypes)
        .orderBy(membershipTypes.legacyId, membershipTypes.name)
    : [];
  const allowed = config.membershipTypes.length
    ? config.membershipTypes.flatMap((mt) => types.filter((t) => t.name === mt.name))
    : types;
  return {
    fields: config.fields,
    cityLabel: config.cityLabel,
    membershipTypes: allowed,
    defaultType:
      allowed.find((mt) => mt.name === config.defaultMembershipTypeName)?.name ?? allowed[0]?.name,
  };
}

export async function getSignupOptions(env: PlatformEnv) {
  const options = await loadSignupOptions(env);
  return { ...options, membershipTypes: options.membershipTypes.map(({ name }) => ({ name })) };
}

export type MemberSignupResult =
  | { ok: true; userId: string }
  | {
      ok: false;
      code:
        | "signup_disabled"
        | "invalid_membership_type"
        | "duplicate_email"
        | "duplicate_username";
    };

/**
 * Public member signup flow (parity with Django `members/views.py::signup`):
 * creates an inactive member account pending board approval and queues a
 * notification email to the association board after D1 commit.
 */
export async function registerPublicMember(
  env: PlatformEnv,
  rawInput: MemberSignupInput,
): Promise<MemberSignupResult> {
  const association = getAssociationConfig(env);
  if (!association.features.membersSignup) {
    return { ok: false, code: "signup_disabled" };
  }

  const input = MemberSignupSchema.parse(rawInput);
  const db = createDb(env.DB);

  const [existingEmail, existingUsername] = await db.batch([
    db
      .select({ id: user.id })
      .from(user)
      .where(sql`LOWER(${user.email}) = ${input.email.toLowerCase()}`)
      .limit(1),
    db.select({ id: user.id }).from(user).where(eq(user.username, input.username)).limit(1),
  ]);

  if (existingEmail.length > 0) {
    return { ok: false, code: "duplicate_email" };
  }
  if (existingUsername.length > 0) {
    return { ok: false, code: "duplicate_username" };
  }

  const options = await loadSignupOptions(env);
  const requestedTypeName = input.membershipTypeName ?? options.defaultType;
  const membershipTypeId =
    options.membershipTypes.find((type) => type.name === requestedTypeName)?.id ?? null;
  if (requestedTypeName && !membershipTypeId) return { ok: false, code: "invalid_membership_type" };

  const now = new Date();
  const userId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const passwordHash = await hashPassword(input.password);
  const fullName = `${input.firstName} ${input.lastName}`.trim();

  const signupNotificationEntry = prepareOutboxEntry(
    buildMemberSignupAdminNotificationEmail(association, {
      userId,
      username: input.username,
      fullName,
      email: input.email,
      membershipTypeName: requestedTypeName ?? null,
    }),
    { now, subjectEmail: input.email },
  );

  try {
    await db.batch([
      db.insert(user).values({
        id: userId,
        name: fullName,
        email: input.email,
        emailVerified: false,
        username: input.username,
        displayUsername: input.username,
        twoFactorEnabled: false,
        isActive: false,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: accountId,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(memberProfiles).values({
        userId,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: options.fields.includes("phone") ? input.phone : undefined,
        address: options.fields.includes("address") ? input.address : undefined,
        postalCode: options.fields.includes("postal_code") ? input.postalCode : undefined,
        country: options.fields.includes("country") ? input.country : undefined,
        city: input.city ?? "",
        yearOfAdmission: input.yearOfAdmission ?? null,
        membershipTypeId,
        archiveAccessEligible: false,
        updatedAt: now,
      }),
      buildOutboxInsertStmt(db, signupNotificationEntry),
    ]);
  } catch (error) {
    const conflict = classifyMemberUniqueConstraintError(error);
    if (conflict) return { ok: false, code: conflict };
    throw error;
  }

  await dispatchOutboxEntriesFastPath(env, [signupNotificationEntry], { now });

  return { ok: true, userId };
}

export async function setMemberActiveStatus(
  env: PlatformEnv,
  memberUserId: string,
  isActive: boolean,
): Promise<void> {
  const db = createDb(env.DB);
  const association = getAssociationConfig(env);
  const [member] = await db
    .select({
      email: user.email,
      name: user.name,
      isActive: user.isActive,
      updatedAt: user.updatedAt,
    })
    .from(user)
    .where(eq(user.id, memberUserId))
    .limit(1);

  const hasRealEmail = member ? !isPlaceholderEmail(member.email) : false;
  const now = new Date(Math.max(Date.now(), (member?.updatedAt?.getTime() ?? 0) + 1));
  const deactivationGuard = sql`(${user.isSuperuser} = 0 OR ${user.isActive} = 0 OR EXISTS (SELECT 1 FROM ${user} AS u_superuser_check WHERE u_superuser_check.is_superuser = 1 AND u_superuser_check.is_active = 1 AND u_superuser_check.id <> ${memberUserId}))`;

  if (!isActive) {
    const updateStmt = db
      .update(user)
      .set({
        isActive: false,
        emailVerified: false,
        updatedAt: now,
      })
      .where(and(eq(user.id, memberUserId), deactivationGuard))
      .returning({ id: user.id });

    const [updated] = await db.batch([
      updateStmt,
      db
        .delete(session)
        .where(
          and(
            eq(session.userId, memberUserId),
            sql`EXISTS (SELECT 1 FROM ${user} AS u_session_check WHERE u_session_check.id = ${memberUserId} AND u_session_check.is_active = 0)`,
          ),
        ),
    ]);
    if (updated.length === 0) {
      if (member) {
        throw new PermissionGuardError(
          "last_superuser",
          "The last active superuser cannot be demoted or deactivated.",
        );
      }
      return;
    }
    return;
  }

  if (member && !member.isActive && hasRealEmail) {
    const activationEntry = prepareOutboxEntry(
      buildMemberActivationEmail(association, { email: member.email, name: member.name }),
      { now },
    );
    const nowMs = now.getTime();
    const [updateResult] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE user
         SET is_active = 1, email_verified = 1, updated_at = ?
         WHERE id = ? AND is_active = 0`,
      ).bind(nowMs, memberUserId),
      buildConditionalRawOutboxInsert(
        env,
        activationEntry,
        "SELECT 1 FROM user WHERE id = ? AND is_active = 1 AND updated_at = ?",
        [memberUserId, nowMs],
      ),
    ]);
    if (updateResult?.meta?.changes) {
      await dispatchOutboxEntriesFastPath(env, [activationEntry], { now });
    }
    return;
  }

  await db
    .update(user)
    .set({
      isActive: true,
      emailVerified: hasRealEmail,
      updatedAt: now,
    })
    .where(eq(user.id, memberUserId));
}
