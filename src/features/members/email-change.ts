import { verifyPassword } from "better-auth/crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  isDjangoPbkdf2Sha256Hash,
  verifyDjangoPbkdf2Sha256,
} from "@/platform/auth/django-password";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { account, user, verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail, sendEmail } from "@/platform/email";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  constantTimeEqual,
  fromBase64UrlSafe,
  randomBytes,
  sha256Hex,
  toBase64Url,
} from "@/platform/security/encoding";

export const EMAIL_CHANGE_IDENTIFIER_PREFIX = "email-change:";
export const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000;
const REQUEST_RATE_LIMIT = { limit: 5, windowSeconds: 15 * 60 };
const CONFIRM_RATE_LIMIT = { limit: 10, windowSeconds: 15 * 60 };

const EmailSchema = z.string().trim().toLowerCase().email().max(254);

interface StoredEmailChangePayload {
  tokenHash: string;
  oldEmail: string;
  newEmail: string;
}

export type RequestEmailChangeResult =
  | { ok: true; pendingEmail: string }
  | {
      ok: false;
      code:
        | "invalid_email"
        | "same_email"
        | "invalid_current_password"
        | "rate_limited"
        | "delivery_failed"
        | "account_inactive";
    };

export type ConfirmEmailChangeResult =
  | { ok: true; email: string }
  | {
      ok: false;
      code: "invalid_or_expired" | "wrong_account" | "email_taken" | "rate_limited";
    };

export function emailChangeIdentifier(userId: string): string {
  return `${EMAIL_CHANGE_IDENTIFIER_PREFIX}${userId}`;
}

export function buildEmailChangeToken(userId: string): string {
  const encodedUser = toBase64Url(new TextEncoder().encode(userId));
  const secret = toBase64Url(randomBytes(32));
  return `${encodedUser}.${secret}`;
}

export function parseEmailChangeTokenUserId(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  const dotIndex = trimmed.indexOf(".");
  if (dotIndex <= 0 || dotIndex !== trimmed.lastIndexOf(".")) {
    return null;
  }
  const encodedUser = trimmed.slice(0, dotIndex);
  const secret = trimmed.slice(dotIndex + 1);
  if (!encodedUser || secret.length < 32) {
    return null;
  }
  const bytes = fromBase64UrlSafe(encodedUser);
  if (!bytes || bytes.byteLength === 0) {
    return null;
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return decoded.length > 0 && decoded.length <= 200 ? decoded : null;
  } catch {
    return null;
  }
}

function buildVerificationEmailCopy(params: {
  locale: "sv" | "en" | "fi";
  shortName: string;
  memberName: string;
  newEmail: string;
  verifyUrl: string;
}): { subject: string; textBody: string } {
  const { locale, shortName, memberName, newEmail, verifyUrl } = params;
  if (locale === "en") {
    return {
      subject: `[${shortName}] Confirm your new email address`,
      textBody:
        `Hi ${memberName},\n\n` +
        `You requested to change your account email address to ${newEmail}.\n\n` +
        `Open the link below within 60 minutes to confirm the change:\n\n` +
        `${verifyUrl}\n\n` +
        `If you did not request this change, you can ignore this email.\n`,
    };
  }
  if (locale === "fi") {
    return {
      subject: `[${shortName}] Vahvista uusi sähköpostiosoitteesi`,
      textBody:
        `Hei ${memberName},\n\n` +
        `Pyysit tilisi sähköpostiosoitteen vaihtamista osoitteeseen ${newEmail}.\n\n` +
        `Avaa alla oleva linkki 60 minuutin kuluessa vahvistaaksesi vaihdon:\n\n` +
        `${verifyUrl}\n\n` +
        `Jos et pyytänyt tätä muutosta, voit jättää tämän viestin huomiotta.\n`,
    };
  }
  return {
    subject: `[${shortName}] Bekräfta din nya e-postadress`,
    textBody:
      `Hej ${memberName},\n\n` +
      `Du har begärt att byta e-postadress för ditt konto till ${newEmail}.\n\n` +
      `Öppna länken nedan inom 60 minuter för att bekräfta bytet:\n\n` +
      `${verifyUrl}\n\n` +
      `Om du inte begärde detta byte kan du ignorera meddelandet.\n`,
  };
}

function buildOldEmailNoticeCopy(params: {
  locale: "sv" | "en" | "fi";
  shortName: string;
  memberName: string;
  newEmail: string;
  boardEmail: string;
}): { subject: string; textBody: string } {
  const { locale, shortName, memberName, newEmail, boardEmail } = params;
  if (locale === "en") {
    return {
      subject: `[${shortName}] Email change requested for your account`,
      textBody:
        `Hi ${memberName},\n\n` +
        `A request was made to change the email address on your ${shortName} account to ${newEmail}.\n\n` +
        `If you made this request, no action is needed on this address.\n` +
        `If you did not request this change, change your password right away and contact ${boardEmail}.\n`,
    };
  }
  if (locale === "fi") {
    return {
      subject: `[${shortName}] Tilillesi pyydettiin sähköpostiosoitteen vaihtoa`,
      textBody:
        `Hei ${memberName},\n\n` +
        `Tilillesi yhdistyksessä ${shortName} pyydettiin sähköpostiosoitteen vaihtoa osoitteeseen ${newEmail}.\n\n` +
        `Jos teit pyynnön itse, tähän osoitteeseen ei tarvita toimenpiteitä.\n` +
        `Jos et pyytänyt tätä muutosta, vaihda salasanasi heti ja ota yhteyttä osoitteeseen ${boardEmail}.\n`,
    };
  }
  return {
    subject: `[${shortName}] E-postbyte begärt för ditt konto`,
    textBody:
      `Hej ${memberName},\n\n` +
      `En begäran har gjorts om att byta e-postadress för ditt konto hos ${shortName} till ${newEmail}.\n\n` +
      `Om det var du behöver du inte göra något på den här adressen.\n` +
      `Om du inte begärde bytet bör du byta lösenord direkt och kontakta ${boardEmail}.\n`,
  };
}

export async function requestOwnEmailChange(
  env: PlatformEnv,
  params: {
    userId: string;
    newEmail: string;
    currentPassword?: string;
    locale?: "sv" | "en" | "fi";
    nowMs?: number;
  },
): Promise<RequestEmailChangeResult> {
  const nowMs = params.nowMs ?? Date.now();
  const rate = await consumeD1RateLimit(env, {
    key: `email-change:req:${params.userId}`,
    limit: REQUEST_RATE_LIMIT.limit,
    windowSeconds: REQUEST_RATE_LIMIT.windowSeconds,
    now: nowMs,
  });
  if (!rate.allowed) {
    return { ok: false, code: "rate_limited" };
  }

  const parsedEmail = EmailSchema.safeParse(params.newEmail);
  if (!parsedEmail.success || isPlaceholderEmail(parsedEmail.data)) {
    return { ok: false, code: "invalid_email" };
  }
  const normalizedNewEmail = parsedEmail.data;

  const db = createDb(env.DB);
  const [userRows, credentialRows] = await db.batch([
    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        isActive: user.isActive,
      })
      .from(user)
      .where(eq(user.id, params.userId))
      .limit(1),
    db
      .select({ password: account.password })
      .from(account)
      .where(and(eq(account.userId, params.userId), eq(account.providerId, "credential")))
      .limit(1),
  ]);

  const member = userRows[0];
  if (!member?.isActive) {
    return { ok: false, code: "account_inactive" };
  }

  const normalizedOldEmail = member.email.trim().toLowerCase();
  if (normalizedNewEmail === normalizedOldEmail) {
    return { ok: false, code: "same_email" };
  }

  const passwordHash = credentialRows[0]?.password ?? null;
  if (passwordHash) {
    const submittedPassword = params.currentPassword ?? "";
    if (!submittedPassword) {
      return { ok: false, code: "invalid_current_password" };
    }
    const passwordMatches = isDjangoPbkdf2Sha256Hash(passwordHash)
      ? await verifyDjangoPbkdf2Sha256(submittedPassword, passwordHash)
      : await verifyPassword({ hash: passwordHash, password: submittedPassword });
    if (!passwordMatches) {
      return { ok: false, code: "invalid_current_password" };
    }
  }

  const association = getAssociationConfig(env);
  const locale = params.locale ?? association.defaultLocale;
  const sendOldEmailNotice = async () => {
    if (isPlaceholderEmail(normalizedOldEmail)) return;
    const noticeCopy = buildOldEmailNoticeCopy({
      locale,
      shortName: association.shortName,
      memberName: member.name,
      newEmail: normalizedNewEmail,
      boardEmail: association.email,
    });
    await sendEmail(env, {
      to: normalizedOldEmail,
      subject: noticeCopy.subject,
      textBody: noticeCopy.textBody,
    }).catch(() => {});
  };

  // Avoid leaking whether another member already owns the requested email address:
  // never send mail to the existing owner's address, but still send the identical
  // security notice to the caller's own inbox so the two paths are indistinguishable.
  const existing = await db
    .select({ id: user.id })
    .from(user)
    .where(and(sql`LOWER(${user.email}) = ${normalizedNewEmail}`, ne(user.id, member.id)))
    .limit(1);
  if (existing.length > 0) {
    await sendOldEmailNotice();
    return { ok: true, pendingEmail: normalizedNewEmail };
  }

  const rawToken = buildEmailChangeToken(member.id);
  const tokenHash = await sha256Hex(rawToken);
  const identifier = emailChangeIdentifier(member.id);
  const recordId = crypto.randomUUID();
  const now = new Date(nowMs);
  const expiresAt = new Date(nowMs + EMAIL_CHANGE_TTL_MS);
  const payload: StoredEmailChangePayload = {
    tokenHash,
    oldEmail: normalizedOldEmail,
    newEmail: normalizedNewEmail,
  };

  await db.batch([
    db.delete(verification).where(eq(verification.identifier, identifier)),
    db.insert(verification).values({
      id: recordId,
      identifier,
      value: JSON.stringify(payload),
      expiresAt,
      createdAt: now,
      updatedAt: now,
    }),
  ]);

  const baseUrl = (env.PUBLIC_SITE_URL ?? env.BETTER_AUTH_URL ?? association.siteUrl).replace(
    /\/+$/,
    "",
  );
  const verifyUrl = `${baseUrl}/members/verify-email?token=${encodeURIComponent(rawToken)}`;

  const verifyCopy = buildVerificationEmailCopy({
    locale,
    shortName: association.shortName,
    memberName: member.name,
    newEmail: normalizedNewEmail,
    verifyUrl,
  });

  const delivery = await sendEmail(env, {
    to: normalizedNewEmail,
    subject: verifyCopy.subject,
    textBody: verifyCopy.textBody,
  });

  if (!delivery.ok) {
    await db.delete(verification).where(eq(verification.id, recordId));
    return { ok: false, code: "delivery_failed" };
  }

  // Best-effort security notice to the previous email; never blocks the change if an old school inbox is dead.
  await sendOldEmailNotice();

  return { ok: true, pendingEmail: normalizedNewEmail };
}

export async function confirmOwnEmailChange(
  env: PlatformEnv,
  params: {
    token: string;
    signedInUserId?: string | null;
    clientIp?: string | null;
    nowMs?: number;
  },
): Promise<ConfirmEmailChangeResult> {
  const nowMs = params.nowMs ?? Date.now();
  const trimmedToken = params.token.trim();
  const userId = parseEmailChangeTokenUserId(trimmedToken);
  if (!userId) {
    return { ok: false, code: "invalid_or_expired" };
  }

  if (params.signedInUserId && params.signedInUserId !== userId) {
    return { ok: false, code: "wrong_account" };
  }

  // Scope pre-verification rate limit by client IP when available so an unauthenticated
  // attacker knowing a userId cannot exhaust the victim's confirmation quota.
  const rateScope = params.clientIp?.trim() ? `ip:${params.clientIp.trim()}:${userId}` : userId;
  const rate = await consumeD1RateLimit(env, {
    key: `email-change:confirm:${rateScope}`,
    limit: CONFIRM_RATE_LIMIT.limit,
    windowSeconds: CONFIRM_RATE_LIMIT.windowSeconds,
    now: nowMs,
  });
  if (!rate.allowed) {
    return { ok: false, code: "rate_limited" };
  }

  const db = createDb(env.DB);
  const identifier = emailChangeIdentifier(userId);
  const [verificationRows, userRows] = await db.batch([
    db
      .select({
        id: verification.id,
        value: verification.value,
        expiresAt: verification.expiresAt,
      })
      .from(verification)
      .where(eq(verification.identifier, identifier))
      .limit(1),
    db
      .select({
        id: user.id,
        email: user.email,
        isActive: user.isActive,
      })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1),
  ]);

  const record = verificationRows[0];
  const member = userRows[0];
  if (!record || !member?.isActive) {
    return { ok: false, code: "invalid_or_expired" };
  }

  if (record.expiresAt.getTime() <= nowMs) {
    await db.delete(verification).where(eq(verification.id, record.id));
    return { ok: false, code: "invalid_or_expired" };
  }

  let payload: StoredEmailChangePayload | null = null;
  try {
    const parsed = JSON.parse(record.value) as Partial<StoredEmailChangePayload>;
    if (
      typeof parsed.tokenHash === "string" &&
      typeof parsed.oldEmail === "string" &&
      typeof parsed.newEmail === "string"
    ) {
      payload = {
        tokenHash: parsed.tokenHash,
        oldEmail: parsed.oldEmail.toLowerCase(),
        newEmail: parsed.newEmail.toLowerCase(),
      };
    }
  } catch {
    payload = null;
  }

  if (!payload) {
    return { ok: false, code: "invalid_or_expired" };
  }

  const candidateHash = await sha256Hex(trimmedToken);
  if (!constantTimeEqual(candidateHash, payload.tokenHash)) {
    return { ok: false, code: "invalid_or_expired" };
  }

  if (member.email.trim().toLowerCase() !== payload.oldEmail) {
    await db.delete(verification).where(eq(verification.id, record.id));
    return { ok: false, code: "invalid_or_expired" };
  }

  const conflict = await db
    .select({ id: user.id })
    .from(user)
    .where(and(sql`LOWER(${user.email}) = ${payload.newEmail}`, ne(user.id, member.id)))
    .limit(1);
  if (conflict.length > 0) {
    await db.delete(verification).where(eq(verification.id, record.id));
    return { ok: false, code: "email_taken" };
  }

  const now = new Date(nowMs);
  await db.batch([
    db
      .update(user)
      .set({
        email: payload.newEmail,
        emailVerified: true,
        updatedAt: now,
      })
      .where(eq(user.id, member.id)),
    db.delete(verification).where(eq(verification.id, record.id)),
  ]);

  return { ok: true, email: payload.newEmail };
}
