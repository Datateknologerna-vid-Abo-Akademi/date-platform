import { hashPassword, symmetricDecrypt } from "better-auth/crypto";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { agentAccessTokens, agentHandleMappings } from "@/features/agentaccess/schema";
import {
  alumniEmailRecipients,
  alumniSubmissions,
  alumniUpdateTokens,
} from "@/features/alumni/schema";
import { attendanceChanges } from "@/features/attendance/schema";
import { eventInvoices } from "@/features/billing/schema";
import { roomBookings } from "@/features/booking/schema";
import { ctfGuesses } from "@/features/ctf/schema";
import { eventAttendees, events } from "@/features/events/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { feedbackSubmissions } from "@/features/feedback/schema";
import { functionaryAssignments } from "@/features/functionaries/schema";
import { newsPosts } from "@/features/pages/schema";
import { pollVotes } from "@/features/polls/schema";
import {
  account,
  authBackupCodes,
  passkey,
  passkeyCredentials,
  session,
  twoFactor,
  user,
  verification,
} from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { generatePlaceholderEmail, isPlaceholderEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { enqueueJob } from "@/platform/jobs/producer";
import { LIFETIME_MEMBERSHIP_TYPE_NAME } from "@/platform/permissions";
import {
  adminAuditLog,
  memberPermissions,
  staffGroupMembers,
  staffGroups,
} from "@/platform/permissions/schema";
import { syncAssociationPermissions } from "@/platform/permissions/seed";
import { PermissionGuardError } from "@/platform/permissions/service";
import { memberProfiles, membershipTypes, subscriptionPayments, subscriptions } from "./schema";
import {
  buildPhoneSearchVariants,
  getAssociationSignupConfig,
  type MemberSignupInput,
  MemberSignupSchema,
  RealEmailSchema,
} from "./validation";

export { buildPhoneSearchVariants };

export function isPaymentActive(payment: { dateExpires: Date | null }, now = new Date()): boolean {
  if (payment.dateExpires === null) {
    return true;
  }
  return payment.dateExpires.getTime() >= now.getTime();
}

type MemberActivationAssociation = Pick<
  ReturnType<typeof getAssociationConfig>,
  "shortName" | "siteUrl" | "defaultLocale"
>;

export function buildMemberActivationEmail(
  association: MemberActivationAssociation,
  recipient: { email: string; name: string },
) {
  return {
    type: "email.send" as const,
    to: recipient.email,
    subject: `[${association.shortName}] Ditt medlemskonto är aktiverat`,
    textBody: `Hej ${recipient.name},\n\nDitt medlemskonto har aktiverats. Du kan logga in här:\n\n${association.siteUrl.replace(/\/+$/, "")}/login\n`,
    locale: association.defaultLocale,
  };
}

type MemberSignupNotificationAssociation = Pick<
  ReturnType<typeof getAssociationConfig>,
  "shortName" | "email" | "siteUrl" | "defaultLocale"
>;

export function buildMemberSignupAdminNotificationEmail(
  association: MemberSignupNotificationAssociation,
  applicant: {
    userId: string;
    username: string;
    fullName: string;
    email: string;
    membershipTypeName?: string | null;
  },
) {
  const reviewUrl = `${association.siteUrl.replace(/\/+$/, "")}/admin/members/${encodeURIComponent(applicant.userId)}`;
  const locale = association.defaultLocale;
  const membershipType = applicant.membershipTypeName?.trim() || null;

  if (locale === "en") {
    return {
      type: "email.send" as const,
      to: association.email,
      subject: `[${association.shortName}] New member application: ${applicant.fullName}`,
      textBody: [
        "A new member application awaits approval in the admin panel.",
        "",
        `Name: ${applicant.fullName}`,
        `Username: ${applicant.username}`,
        `Email: ${applicant.email}`,
        ...(membershipType ? [`Membership type: ${membershipType}`] : []),
        "",
        "Review and activate:",
        reviewUrl,
        "",
      ].join("\n"),
      locale,
    };
  }

  if (locale === "fi") {
    return {
      type: "email.send" as const,
      to: association.email,
      subject: `[${association.shortName}] Uusi jäsenhakemus: ${applicant.fullName}`,
      textBody: [
        "Uusi jäsenhakemus odottaa hyväksyntää hallintapaneelissa.",
        "",
        `Nimi: ${applicant.fullName}`,
        `Käyttäjänimi: ${applicant.username}`,
        `Sähköposti: ${applicant.email}`,
        ...(membershipType ? [`Jäsenyystyyppi: ${membershipType}`] : []),
        "",
        "Tarkista ja aktivoi:",
        reviewUrl,
        "",
      ].join("\n"),
      locale,
    };
  }

  return {
    type: "email.send" as const,
    to: association.email,
    subject: `[${association.shortName}] Ny medlemsansökan: ${applicant.fullName}`,
    textBody: [
      "En ny medlemsansökan väntar på godkännande i adminpanelen.",
      "",
      `Namn: ${applicant.fullName}`,
      `Användarnamn: ${applicant.username}`,
      `E-post: ${applicant.email}`,
      ...(membershipType ? [`Medlemstyp: ${membershipType}`] : []),
      "",
      "Granska och aktivera:",
      reviewUrl,
      "",
    ].join("\n"),
    locale: "sv" as const,
  };
}

function collectErrorMessages(error: unknown): string {
  const messages: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      messages.push(current.message.toLowerCase());
    } else if (typeof current === "string") {
      messages.push(current.toLowerCase());
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return messages.join(" ");
}

export function classifyMemberUniqueConstraintError(
  error: unknown,
): "duplicate_email" | "duplicate_username" | null {
  if (!isUniqueConstraintError(error)) return null;
  const message = collectErrorMessages(error);
  if (message.includes("username")) return "duplicate_username";
  if (message.includes("email")) return "duplicate_email";
  return null;
}

export function needsSingleMemberSuperuserGuard(next: {
  isActive: boolean;
  isSuperuser: boolean;
}): boolean {
  return !(next.isActive && next.isSuperuser);
}

export interface AdminMemberAccessSummary {
  id: string;
  membershipTypeName: string | null;
  isSuperuser: boolean;
  isActive: boolean;
}

export async function getAdminMemberAccessSummaries(
  env: PlatformEnv,
  memberUserIds: readonly string[],
): Promise<AdminMemberAccessSummary[]> {
  const ids = Array.from(new Set(memberUserIds));
  if (ids.length === 0) return [];
  const db = createDb(env.DB);
  const chunkResults = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) =>
      ids.slice(index * 50, index * 50 + 50),
    ).map((chunk) =>
      db
        .select({
          id: user.id,
          membershipTypeName: membershipTypes.name,
          isSuperuser: user.isSuperuser,
          isActive: user.isActive,
        })
        .from(user)
        .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
        .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
        .where(inArray(user.id, chunk)),
    ),
  );
  return chunkResults.flat();
}

export interface AdminMemberSearchParams {
  query?: string;
  status?: "all" | "active" | "pending";
  membershipTypeName?: string;
  groupName?: string;
  yearOfAdmission?: number;
  twoFactor?: "all" | "enabled" | "disabled";
  joined?: "any" | "30d" | "year";
  page?: number;
  pageSize?: number;
  lifetimeOnly?: boolean;
}

/**
 * Server-side search, filtering, and pagination for `/admin/members` across all
 * association members (no 100-row ceiling) using live `staff_group_members` joins.
 */
export async function searchAdminMembers(env: PlatformEnv, params: AdminMemberSearchParams = {}) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 50, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);

  const conditions = [];
  if (params.lifetimeOnly) {
    conditions.push(eq(membershipTypes.name, LIFETIME_MEMBERSHIP_TYPE_NAME));
  }
  const rawQuery = params.query?.trim() ?? "";
  if (rawQuery) {
    const normalizedPhoneExpr = sql`REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${memberProfiles.phone}, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', ''), '/', '')`;
    const scalarBlob = sql`LOWER(COALESCE(${user.name}, '') || ' ' || COALESCE(${user.email}, '') || ' ' || COALESCE(${user.username}, '') || ' ' || COALESCE(${memberProfiles.firstName}, '') || ' ' || COALESCE(${memberProfiles.lastName}, '') || ' ' || COALESCE(${memberProfiles.phone}, '') || ' ' || COALESCE(${memberProfiles.address}, '') || ' ' || COALESCE(${memberProfiles.city}, '') || ' ' || COALESCE(${memberProfiles.postalCode}, '') || ' ' || COALESCE(${memberProfiles.country}, '') || ' ' || COALESCE(${membershipTypes.name}, ''))`;
    const wholePhoneVariants = buildPhoneSearchVariants(rawQuery);
    const terms = rawQuery.split(/\s+/).filter(Boolean).slice(0, 8);
    const termConditions = terms.map((rawTerm) => {
      const term = rawTerm.toLowerCase();
      const pattern = `%${term}%`;
      const orParts = [
        sql`${scalarBlob} LIKE ${pattern}`,
        sql`EXISTS (SELECT 1 FROM ${staffGroupMembers} INNER JOIN ${staffGroups} ON ${staffGroups.id} = ${staffGroupMembers.groupId} WHERE ${staffGroupMembers.userId} = ${user.id} AND LOWER(${staffGroups.name}) LIKE ${pattern})`,
        sql`EXISTS (SELECT 1 FROM ${subscriptionPayments} INNER JOIN ${subscriptions} ON ${subscriptions.id} = ${subscriptionPayments.subscriptionId} WHERE ${subscriptionPayments.userId} = ${user.id} AND LOWER(${subscriptions.name}) LIKE ${pattern})`,
      ];
      if (/^\d+$/.test(term)) {
        const numeric = Number.parseInt(term, 10);
        if (Number.isSafeInteger(numeric)) {
          orParts.push(eq(memberProfiles.yearOfAdmission, numeric));
        }
      }
      const termPhoneVariants = buildPhoneSearchVariants(rawTerm);
      for (const variant of termPhoneVariants) {
        orParts.push(sql`${normalizedPhoneExpr} LIKE ${`%${variant}%`}`);
      }
      return sql`(${sql.join(orParts, sql` OR `)})`;
    });

    if (wholePhoneVariants.length > 0 && terms.length > 1) {
      const wholePhoneCondition = sql`(${sql.join(
        wholePhoneVariants.map((variant) => sql`${normalizedPhoneExpr} LIKE ${`%${variant}%`}`),
        sql` OR `,
      )})`;
      conditions.push(sql`((${sql.join(termConditions, sql` AND `)}) OR ${wholePhoneCondition})`);
    } else if (termConditions.length > 0) {
      conditions.push(sql`(${sql.join(termConditions, sql` AND `)})`);
    }
  }
  if (params.status === "active") {
    conditions.push(eq(user.isActive, true));
  } else if (params.status === "pending") {
    conditions.push(eq(user.isActive, false));
  }
  if (params.membershipTypeName && params.membershipTypeName !== "all") {
    conditions.push(eq(membershipTypes.name, params.membershipTypeName));
  }
  if (params.groupName && params.groupName !== "all") {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM ${staffGroupMembers} INNER JOIN ${staffGroups} ON ${staffGroups.id} = ${staffGroupMembers.groupId} WHERE ${staffGroupMembers.userId} = ${user.id} AND ${staffGroups.name} = ${params.groupName})`,
    );
  }
  if (params.yearOfAdmission !== undefined) {
    conditions.push(eq(memberProfiles.yearOfAdmission, params.yearOfAdmission));
  }
  if (params.twoFactor === "enabled") {
    conditions.push(eq(user.twoFactorEnabled, true));
  } else if (params.twoFactor === "disabled") {
    conditions.push(eq(user.twoFactorEnabled, false));
  }
  if (params.joined === "30d" || params.joined === "year") {
    const cutoffMs = Date.now() - (params.joined === "30d" ? 30 : 365) * 86_400_000;
    conditions.push(gte(user.createdAt, new Date(cutoffMs)));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: user.id,
        username: user.username,
        name: user.name,
        email: user.email,
        isActive: user.isActive,
        twoFactorEnabled: user.twoFactorEnabled,
        membershipTypeName: sql<string | null>`${membershipTypes.name}`.as("membership_type_name"),
        city: memberProfiles.city,
        yearOfAdmission: memberProfiles.yearOfAdmission,
        createdAt: user.createdAt,
      })
      .from(user)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(whereClause)
      .orderBy(desc(user.createdAt), desc(user.id))
      .limit(pageSize)
      .offset(offset);

  const [countRows, initialRows] = await db.batch([
    db
      .select({ total: count() })
      .from(user)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(whereClause),
    buildRowsQuery((requestedPage - 1) * pageSize),
  ]);

  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows =
    page === requestedPage || totalCount === 0
      ? initialRows
      : await buildRowsQuery((page - 1) * pageSize);

  if (rows.length === 0) {
    return {
      items: rows.map((row) => ({ ...row, staffGroups: [] as string[] })),
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  }

  const groupsByUser = new Map<string, string[]>();
  const userIds = rows.map((r) => r.id);
  for (let i = 0; i < userIds.length; i += 50) {
    const chunk = userIds.slice(i, i + 50);
    const links = await db
      .select({
        userId: staffGroupMembers.userId,
        groupName: staffGroups.name,
      })
      .from(staffGroupMembers)
      .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
      .where(inArray(staffGroupMembers.userId, chunk));
    for (const link of links) {
      const list = groupsByUser.get(link.userId) ?? [];
      list.push(link.groupName);
      groupsByUser.set(link.userId, list);
    }
  }

  const items = rows.map((row) => {
    const dbNames = groupsByUser.get(row.id);
    return {
      ...row,
      staffGroups: dbNames ? dbNames.sort() : [],
    };
  });

  return { items, totalCount, page, pageSize, totalPages };
}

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
    ]);
  } catch (error) {
    const conflict = classifyMemberUniqueConstraintError(error);
    if (conflict) return { ok: false, code: conflict };
    throw error;
  }

  try {
    await enqueueJob(
      env,
      buildMemberSignupAdminNotificationEmail(association, {
        userId,
        username: input.username,
        fullName,
        email: input.email,
        membershipTypeName: requestedTypeName ?? null,
      }),
    );
  } catch (error) {
    console.error("Failed to enqueue member signup notification email:", error);
  }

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
    .select({ email: user.email, name: user.name, isActive: user.isActive })
    .from(user)
    .where(eq(user.id, memberUserId))
    .limit(1);

  const hasRealEmail = member ? !isPlaceholderEmail(member.email) : false;
  const deactivationGuard = sql`(${user.isSuperuser} = 0 OR ${user.isActive} = 0 OR EXISTS (SELECT 1 FROM ${user} AS u_superuser_check WHERE u_superuser_check.is_superuser = 1 AND u_superuser_check.is_active = 1 AND u_superuser_check.id <> ${memberUserId}))`;

  const updateStmt = db
    .update(user)
    .set({
      isActive,
      emailVerified: isActive && hasRealEmail,
      updatedAt: new Date(),
    })
    .where(isActive ? eq(user.id, memberUserId) : and(eq(user.id, memberUserId), deactivationGuard))
    .returning({ id: user.id });

  if (!isActive) {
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
  } else {
    await updateStmt;
  }

  if (isActive && member && !member.isActive && hasRealEmail) {
    try {
      await enqueueJob(
        env,
        buildMemberActivationEmail(association, { email: member.email, name: member.name }),
      );
    } catch (error) {
      console.error("Failed to enqueue member activation email:", error);
    }
  }
}

export interface GdprExportBundle {
  email: string;
  exportedAt: string;
  users: Array<{
    id: string;
    username: string | null;
    name: string;
    email: string;
    isActive: boolean;
    createdAt: Date;
  }>;
  profiles: Array<typeof memberProfiles.$inferSelect>;
  subscriptionPayments: Array<typeof subscriptionPayments.$inferSelect>;
  eventRegistrations: Array<{
    id: string;
    eventId: string;
    email: string;
    firstName: string;
    lastName: string;
    attendeeNr: number;
    preferencesJson: string;
    createdAt: Date;
  }>;
  billingInvoices: Array<{
    id: string;
    attendeeId: string;
    invoiceNumber: string;
    referenceNumber: string;
    amountCents: number;
    currency: string;
    dueDate: Date;
  }>;
  roomBookings: Array<{
    id: string;
    roomId: string;
    title: string;
    bookerName: string;
    bookerEmail: string;
    startsAt: Date;
    endsAt: Date;
  }>;
  expenseClaims: Array<{
    id: string;
    recipientName: string;
    amountCents: number;
    status: string;
    createdAt: Date;
  }>;
  attendanceChanges: Array<{
    id: string;
    eventId: string;
    changeType: number;
    timestamp: Date;
  }>;
  pollVotesCount: number;
  functionaryAssignments: Array<{
    id: string;
    roleId: string;
    year: number;
  }>;
  passkeys: Array<{
    id: string;
    name: string;
    algorithm: string;
    createdAt: Date;
    lastUsedAt: Date | null;
  }>;
  authoredEvents: Array<{
    id: string;
    slug: string;
    titleSv: string;
    eventDateStart: Date;
  }>;
  authoredNews: Array<{
    id: string;
    slug: string;
    titleSv: string;
    publishedAt: Date | null;
    createdAt: Date;
  }>;
  ctfGuesses: Array<{
    id: string;
    ctfId: string;
    flagId: string;
    guess: string;
    correct: boolean;
    createdAt: Date;
  }>;
  alumniSubmissions: Array<{
    id: string;
    email: string;
    fullName: string;
    graduationYear: number | null;
    operation: string;
    payloadJson: string;
    createdAt: Date;
  }>;
  alumniEmailRecipients: Array<{
    id: string;
    email: string;
  }>;
}

/**
 * Case-insensitive GDPR access export matching Django `members/gdpr.py::gdpr_export`
 * across all user-linked tables (never exposing password hashes, TOTP secrets, or raw keys).
 */
export async function exportGdprDataByEmail(
  env: PlatformEnv,
  rawEmail: string,
): Promise<GdprExportBundle> {
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const db = createDb(env.DB);

  const matchedUsers = await db
    .select({
      id: user.id,
      username: user.username,
      name: user.name,
      email: user.email,
      isActive: user.isActive,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(sql`LOWER(${user.email}) = ${normalizedEmail}`);

  const userIds = matchedUsers.map((u) => u.id);

  const [profiles, payments, registrations, bookingsByEmail] = await Promise.all([
    userIds.length > 0
      ? db.select().from(memberProfiles).where(inArray(memberProfiles.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db.select().from(subscriptionPayments).where(inArray(subscriptionPayments.userId, userIds))
      : Promise.resolve([]),
    db
      .select({
        id: eventAttendees.id,
        eventId: eventAttendees.eventId,
        email: eventAttendees.email,
        firstName: eventAttendees.firstName,
        lastName: eventAttendees.lastName,
        attendeeNr: eventAttendees.attendeeNr,
        preferencesJson: eventAttendees.preferencesJson,
        createdAt: eventAttendees.createdAt,
      })
      .from(eventAttendees)
      .where(
        userIds.length > 0
          ? or(
              inArray(eventAttendees.userId, userIds),
              sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
            )
          : sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
      ),
    db
      .select({
        id: roomBookings.id,
        roomId: roomBookings.roomId,
        title: roomBookings.title,
        bookerName: roomBookings.bookerName,
        bookerEmail: roomBookings.bookerEmail,
        startsAt: roomBookings.startsAt,
        endsAt: roomBookings.endsAt,
      })
      .from(roomBookings)
      .where(sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`),
  ]);

  const attendeeIds = registrations.map((r) => r.id);

  const loadInvoicesChunked = async () => {
    if (attendeeIds.length === 0) return [];
    const chunks = Array.from({ length: Math.ceil(attendeeIds.length / 50) }, (_, index) =>
      attendeeIds.slice(index * 50, index * 50 + 50),
    );
    const chunkResults = await Promise.all(
      chunks.map((chunk) =>
        db
          .select({
            id: eventInvoices.id,
            attendeeId: eventInvoices.attendeeId,
            invoiceNumber: eventInvoices.invoiceNumber,
            referenceNumber: eventInvoices.referenceNumber,
            amountCents: eventInvoices.amountCents,
            currency: eventInvoices.currency,
            dueDate: eventInvoices.dueDate,
          })
          .from(eventInvoices)
          .where(inArray(eventInvoices.attendeeId, chunk)),
      ),
    );
    return chunkResults.flat();
  };

  const [
    invoices,
    bookingsByAuthor,
    expenses,
    attendance,
    votes,
    funcRows,
    legacyPasskeys,
    pluginPasskeys,
    authoredEvents,
    authoredNews,
    ctfGuessRows,
    alumniSubmissionRows,
    alumniRecipientRows,
  ] = await Promise.all([
    attendeeIds.length > 0 ? loadInvoicesChunked() : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: roomBookings.id,
            roomId: roomBookings.roomId,
            title: roomBookings.title,
            bookerName: roomBookings.bookerName,
            bookerEmail: roomBookings.bookerEmail,
            startsAt: roomBookings.startsAt,
            endsAt: roomBookings.endsAt,
          })
          .from(roomBookings)
          .where(inArray(roomBookings.authorId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: expenseClaims.id,
            recipientName: expenseClaims.recipientName,
            amountCents: expenseClaims.amountCents,
            status: expenseClaims.status,
            createdAt: expenseClaims.createdAt,
          })
          .from(expenseClaims)
          .where(inArray(expenseClaims.submittedById, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: attendanceChanges.id,
            eventId: attendanceChanges.eventId,
            changeType: attendanceChanges.changeType,
            timestamp: attendanceChanges.timestamp,
          })
          .from(attendanceChanges)
          .where(inArray(attendanceChanges.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db.select({ id: pollVotes.id }).from(pollVotes).where(inArray(pollVotes.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: functionaryAssignments.id,
            roleId: functionaryAssignments.roleId,
            year: functionaryAssignments.year,
          })
          .from(functionaryAssignments)
          .where(inArray(functionaryAssignments.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: passkeyCredentials.id,
            name: passkeyCredentials.name,
            algorithm: passkeyCredentials.algorithm,
            createdAt: passkeyCredentials.createdAt,
            lastUsedAt: passkeyCredentials.lastUsedAt,
          })
          .from(passkeyCredentials)
          .where(inArray(passkeyCredentials.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: passkey.id,
            name: passkey.name,
            createdAt: passkey.createdAt,
            lastUsedAt: passkey.lastUsedAt,
          })
          .from(passkey)
          .where(inArray(passkey.userId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: events.id,
            slug: events.slug,
            titleSv: events.titleSv,
            eventDateStart: events.eventDateStart,
          })
          .from(events)
          .where(inArray(events.authorId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: newsPosts.id,
            slug: newsPosts.slug,
            titleSv: newsPosts.titleSv,
            publishedAt: newsPosts.publishedAt,
            createdAt: newsPosts.createdAt,
          })
          .from(newsPosts)
          .where(inArray(newsPosts.authorId, userIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            id: ctfGuesses.id,
            ctfId: ctfGuesses.ctfId,
            flagId: ctfGuesses.flagId,
            guess: ctfGuesses.guess,
            correct: ctfGuesses.correct,
            createdAt: ctfGuesses.createdAt,
          })
          .from(ctfGuesses)
          .where(inArray(ctfGuesses.userId, userIds))
      : Promise.resolve([]),
    db
      .select({
        id: alumniSubmissions.id,
        email: alumniSubmissions.email,
        fullName: alumniSubmissions.fullName,
        graduationYear: alumniSubmissions.graduationYear,
        operation: alumniSubmissions.operation,
        payloadJson: alumniSubmissions.payloadJson,
        createdAt: alumniSubmissions.createdAt,
      })
      .from(alumniSubmissions)
      .where(sql`LOWER(${alumniSubmissions.email}) = ${normalizedEmail}`),
    db
      .select({
        id: alumniEmailRecipients.id,
        email: alumniEmailRecipients.email,
      })
      .from(alumniEmailRecipients)
      .where(sql`LOWER(${alumniEmailRecipients.email}) = ${normalizedEmail}`),
  ]);

  const passkeys = [
    ...legacyPasskeys,
    ...pluginPasskeys.map((row) => ({
      id: row.id,
      name: row.name ?? "Passkey",
      algorithm: "ES256",
      createdAt: row.createdAt ?? new Date(0),
      lastUsedAt: row.lastUsedAt,
    })),
  ];

  const bookingMap = new Map<string, (typeof bookingsByEmail)[number]>();
  for (const b of [...bookingsByEmail, ...bookingsByAuthor]) {
    bookingMap.set(b.id, b);
  }

  return {
    email: normalizedEmail,
    exportedAt: new Date().toISOString(),
    users: matchedUsers,
    profiles,
    subscriptionPayments: payments,
    eventRegistrations: registrations,
    billingInvoices: invoices,
    roomBookings: Array.from(bookingMap.values()),
    expenseClaims: expenses,
    attendanceChanges: attendance,
    pollVotesCount: votes.length,
    functionaryAssignments: funcRows,
    passkeys,
    authoredEvents,
    authoredNews,
    ctfGuesses: ctfGuessRows,
    alumniSubmissions: alumniSubmissionRows,
    alumniEmailRecipients: alumniRecipientRows,
  };
}

export interface GdprErasureResult {
  email: string;
  dryRun: boolean;
  usersAffected: number;
  eventRegistrationsAffected: number;
  roomBookingsAffected: number;
  passkeysRevoked: number;
}

/**
 * Case-insensitive GDPR erasure/anonymization matching Django `members/gdpr.py::gdpr_delete`
 * with mandatory `dryRun` support so operators can inspect impact before mutating data.
 * Revokes all sessions, TOTP devices, passkeys, and backup codes while preserving
 * historical accounting counts and room occupancy.
 */
export async function anonymizeGdprDataByEmail(
  env: PlatformEnv,
  rawEmail: string,
  options: { dryRun: boolean },
): Promise<GdprErasureResult> {
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const db = createDb(env.DB);

  const matchedUsers = await db
    .select({ id: user.id })
    .from(user)
    .where(sql`LOWER(${user.email}) = ${normalizedEmail}`);

  const userIds = matchedUsers.map((u) => u.id);

  let eventRegistrations: Array<{ id: string; eventId: string }>;
  let bookings: Array<{ id: string }>;
  let passkeysRevoked = 0;

  if (userIds.length > 0) {
    const [regRows, bookingRows, legacyPasskeyCount, pluginPasskeyCount] = await db.batch([
      db
        .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
        .from(eventAttendees)
        .where(
          or(
            inArray(eventAttendees.userId, userIds),
            sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
          ),
        ),
      db
        .select({ id: roomBookings.id })
        .from(roomBookings)
        .where(
          or(
            inArray(roomBookings.authorId, userIds),
            sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`,
          ),
        ),
      db
        .select({ total: count() })
        .from(passkeyCredentials)
        .where(inArray(passkeyCredentials.userId, userIds)),
      db.select({ total: count() }).from(passkey).where(inArray(passkey.userId, userIds)),
    ]);
    eventRegistrations = regRows;
    bookings = bookingRows;
    passkeysRevoked =
      Number(legacyPasskeyCount[0]?.total ?? 0) + Number(pluginPasskeyCount[0]?.total ?? 0);
  } else {
    const [regRows, bookingRows] = await db.batch([
      db
        .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
        .from(eventAttendees)
        .where(sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`),
      db
        .select({ id: roomBookings.id })
        .from(roomBookings)
        .where(sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`),
    ]);
    eventRegistrations = regRows;
    bookings = bookingRows;
  }

  if (options.dryRun) {
    return {
      email: normalizedEmail,
      dryRun: true,
      usersAffected: matchedUsers.length,
      eventRegistrationsAffected: eventRegistrations.length,
      roomBookingsAffected: bookings.length,
      passkeysRevoked,
    };
  }

  const now = new Date();
  const anonymizedUserIds: string[] = [];

  for (const matchedUser of matchedUsers) {
    const anonEmail = `deleted-${matchedUser.id}@anonymized.invalid`;
    const updated = await db
      .update(user)
      .set({
        name: "Deleted User",
        email: anonEmail,
        emailVerified: false,
        image: null,
        username: null,
        displayUsername: null,
        isActive: false,
        isSuperuser: false,
        twoFactorEnabled: false,
        updatedAt: now,
      })
      .where(
        and(
          eq(user.id, matchedUser.id),
          sql`(${user.isSuperuser} = 0 OR ${user.isActive} = 0 OR (SELECT COUNT(*) FROM ${user} AS u2 WHERE u2.is_superuser = 1 AND u2.is_active = 1 AND u2.id != ${user.id}) > 0)`,
        ),
      )
      .returning({ id: user.id });

    if (updated.length === 0) {
      const stillExists = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, matchedUser.id))
        .limit(1);
      if (stillExists.length > 0) {
        throw new PermissionGuardError(
          "last_superuser",
          "The last active superuser cannot be demoted or deactivated.",
        );
      }
      continue;
    }

    anonymizedUserIds.push(matchedUser.id);

    await db.batch([
      db
        .update(memberProfiles)
        .set({
          firstName: "Deleted",
          lastName: "User",
          phone: "",
          address: "",
          postalCode: "",
          city: "",
          country: "",
          yearOfAdmission: null,
          gdprAnonymizedAt: now,
          updatedAt: now,
        })
        .where(eq(memberProfiles.userId, matchedUser.id)),
      db.delete(session).where(eq(session.userId, matchedUser.id)),
      db.delete(account).where(eq(account.userId, matchedUser.id)),
      db.delete(twoFactor).where(eq(twoFactor.userId, matchedUser.id)),
      db.delete(passkeyCredentials).where(eq(passkeyCredentials.userId, matchedUser.id)),
      db.delete(passkey).where(eq(passkey.userId, matchedUser.id)),
      db.delete(authBackupCodes).where(eq(authBackupCodes.userId, matchedUser.id)),
      db.delete(staffGroupMembers).where(eq(staffGroupMembers.userId, matchedUser.id)),
      db.delete(memberPermissions).where(eq(memberPermissions.userId, matchedUser.id)),
      db
        .update(agentAccessTokens)
        .set({ revokedAt: now })
        .where(
          and(eq(agentAccessTokens.userId, matchedUser.id), isNull(agentAccessTokens.revokedAt)),
        ),
      db
        .delete(agentHandleMappings)
        .where(
          or(
            eq(agentHandleMappings.userId, matchedUser.id),
            eq(agentHandleMappings.targetId, matchedUser.id),
          ),
        ),
      db
        .update(functionaryAssignments)
        .set({ displayName: "Deleted member" })
        .where(eq(functionaryAssignments.userId, matchedUser.id)),
      db.delete(ctfGuesses).where(eq(ctfGuesses.userId, matchedUser.id)),
    ]);
  }

  await db.batch([
    db
      .update(alumniSubmissions)
      .set({
        email: sql`'deleted-' || ${alumniSubmissions.id} || '@anonymized.invalid'`,
        fullName: "Deleted User",
        graduationYear: null,
        payloadJson: "{}",
      })
      .where(sql`LOWER(${alumniSubmissions.email}) = ${normalizedEmail}`),
    db
      .delete(alumniUpdateTokens)
      .where(sql`LOWER(${alumniUpdateTokens.email}) = ${normalizedEmail}`),
    db
      .delete(alumniEmailRecipients)
      .where(sql`LOWER(${alumniEmailRecipients.email}) = ${normalizedEmail}`),
    db
      .update(feedbackSubmissions)
      .set({ email: null })
      .where(sql`LOWER(${feedbackSubmissions.email}) = ${normalizedEmail}`),
    db.delete(verification).where(
      anonymizedUserIds.length > 0
        ? or(
            sql`LOWER(${verification.identifier}) = ${normalizedEmail}`,
            inArray(verification.value, anonymizedUserIds),
            inArray(
              verification.identifier,
              anonymizedUserIds.flatMap((id) => [`email-change:${id}`, `session_amr:${id}`]),
            ),
          )
        : sql`LOWER(${verification.identifier}) = ${normalizedEmail}`,
    ),
  ]);

  for (let i = 0; i < bookings.length; i += 25) {
    const chunk = bookings.slice(i, i + 25);
    const stmts = chunk.map((booking) =>
      db
        .update(roomBookings)
        .set({
          authorId: null,
          title: "Deleted booking",
          purpose: "",
          cancelCodeHash: null,
          bookerName: "Deleted User",
          bookerEmail: `deleted-${booking.id}@anonymized.invalid`,
        })
        .where(eq(roomBookings.id, booking.id)),
    );
    if (stmts[0]) {
      await db.batch([stmts[0], ...stmts.slice(1)]);
    }
  }

  for (let i = 0; i < eventRegistrations.length; i += 25) {
    const chunk = eventRegistrations.slice(i, i + 25);
    const stmts = chunk.map((reg) =>
      db
        .update(eventAttendees)
        .set({
          userId: null,
          email: `deleted-${reg.id}@anonymized.invalid`,
          firstName: "Anonym",
          lastName: "",
          anonymous: true,
          preferencesJson: "{}",
          updatedAt: now,
        })
        .where(and(eq(eventAttendees.id, reg.id), eq(eventAttendees.eventId, reg.eventId))),
    );
    if (stmts[0]) {
      await db.batch([stmts[0], ...stmts.slice(1)]);
    }
  }

  return {
    email: normalizedEmail,
    dryRun: false,
    usersAffected: anonymizedUserIds.length,
    eventRegistrationsAffected: eventRegistrations.length,
    roomBookingsAffected: bookings.length,
    passkeysRevoked,
  };
}

export async function getAdminMemberDetail(env: PlatformEnv, memberUserId: string) {
  const db = createDb(env.DB);
  const [rows, groupRows] = await db.batch([
    db
      .select({
        id: user.id,
        legacyId: user.legacyId,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        username: user.username,
        isActive: user.isActive,
        isSuperuser: user.isSuperuser,
        twoFactorEnabled: user.twoFactorEnabled,
        createdAt: user.createdAt,
        firstName: memberProfiles.firstName,
        lastName: memberProfiles.lastName,
        phone: memberProfiles.phone,
        address: memberProfiles.address,
        postalCode: memberProfiles.postalCode,
        city: memberProfiles.city,
        country: memberProfiles.country,
        yearOfAdmission: memberProfiles.yearOfAdmission,
        membershipTypeId: memberProfiles.membershipTypeId,
        membershipTypeName: sql<string | null>`${membershipTypes.name}`.as("membership_type_name"),
        archiveAccessEligible: memberProfiles.archiveAccessEligible,
        gdprAnonymizedAt: memberProfiles.gdprAnonymizedAt,
      })
      .from(user)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
      .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
      .where(eq(user.id, memberUserId))
      .limit(1),
    db
      .select({ name: staffGroups.name })
      .from(staffGroupMembers)
      .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
      .where(eq(staffGroupMembers.userId, memberUserId)),
  ]);
  const member = rows[0];
  if (!member) return null;
  return {
    ...member,
    staffGroups: groupRows.map((row) => row.name).sort(),
  };
}

export async function listMemberAdminOptions(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [types, groups, yearRows] = await db.batch([
    db.select().from(membershipTypes).orderBy(membershipTypes.name),
    db
      .select({
        id: staffGroups.id,
        name: staffGroups.name,
        description: staffGroups.description,
        isSystem: staffGroups.isSystem,
      })
      .from(staffGroups)
      .orderBy(staffGroups.name),
    db
      .selectDistinct({ year: memberProfiles.yearOfAdmission })
      .from(memberProfiles)
      .where(isNotNull(memberProfiles.yearOfAdmission))
      .orderBy(desc(memberProfiles.yearOfAdmission)),
  ]);
  return {
    membershipTypes: types,
    staffGroups: getAssociationConfig(env).staffGroups,
    dbGroups: groups,
    admissionYears: yearRows.map((row) => row.year).filter((year): year is number => year !== null),
  };
}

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

export async function exportMemberGdprAdmin(
  env: PlatformEnv,
  actorUserId: string,
  memberUserId: string,
  prefetchedEmail?: string,
) {
  let email = prefetchedEmail;
  if (email === undefined) {
    const detail = await getAdminMemberDetail(env, memberUserId);
    if (!detail) return null;
    email = detail.email;
  }
  const payload = await exportGdprDataByEmail(env, email);
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.export",
    targetType: "member",
    targetId: memberUserId,
    summary: "Generated GDPR data export for member",
    detailsJson: JSON.stringify({ exportedAt: payload.exportedAt }),
    createdAt: new Date(),
  });
  return payload;
}

export async function eraseMemberGdprAdmin(
  env: PlatformEnv,
  actorUserId: string,
  memberUserId: string,
  prefetchedEmail?: string,
) {
  let email = prefetchedEmail;
  if (email === undefined) {
    const detail = await getAdminMemberDetail(env, memberUserId);
    if (!detail) return { ok: false as const, code: "not_found" as const };
    email = detail.email;
  }
  let summary: GdprErasureResult;
  try {
    summary = await anonymizeGdprDataByEmail(env, email, { dryRun: false });
  } catch (error) {
    if (error instanceof PermissionGuardError && error.code === "last_superuser") {
      return { ok: false as const, code: "last_superuser" as const };
    }
    throw error;
  }
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.erase",
    targetType: "member",
    targetId: memberUserId,
    summary: "Anonymized and erased personal data for member under GDPR",
    detailsJson: JSON.stringify({
      usersAffected: summary.usersAffected,
      eventRegistrationsAffected: summary.eventRegistrationsAffected,
      roomBookingsAffected: summary.roomBookingsAffected,
      passkeysRevoked: summary.passkeysRevoked,
    }),
    createdAt: new Date(),
  });
  return { ok: true as const, summary };
}

export async function exportGdprDataByEmailAdmin(
  env: PlatformEnv,
  actorUserId: string,
  email: string,
) {
  const payload = await exportGdprDataByEmail(env, email);
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.export_by_email",
    targetType: "gdpr_email",
    targetId: "email-lookup",
    summary: "Generated GDPR data export by email lookup",
    detailsJson: JSON.stringify({
      exportedAt: payload.exportedAt,
      usersFound: payload.users.length,
      eventRegistrationsFound: payload.eventRegistrations.length,
      roomBookingsFound: payload.roomBookings.length,
      alumniSubmissionsFound: payload.alumniSubmissions.length,
    }),
    createdAt: new Date(),
  });
  return payload;
}

export async function eraseGdprDataByEmailAdmin(
  env: PlatformEnv,
  actorUserId: string,
  email: string,
) {
  let summary: GdprErasureResult;
  try {
    summary = await anonymizeGdprDataByEmail(env, email, { dryRun: false });
  } catch (error) {
    if (error instanceof PermissionGuardError && error.code === "last_superuser") {
      return { ok: false as const, code: "last_superuser" as const };
    }
    throw error;
  }
  const db = createDb(env.DB);
  await db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId,
    action: "member.gdpr.erase_by_email",
    targetType: "gdpr_email",
    targetId: "email-lookup",
    summary: "Anonymized and erased personal data by email lookup under GDPR",
    detailsJson: JSON.stringify({
      usersAffected: summary.usersAffected,
      eventRegistrationsAffected: summary.eventRegistrationsAffected,
      roomBookingsAffected: summary.roomBookingsAffected,
      passkeysRevoked: summary.passkeysRevoked,
    }),
    createdAt: new Date(),
  });
  return { ok: true as const, summary };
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
