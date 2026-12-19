import { isUniqueConstraintError } from "@/platform/database/errors";
import type { getAssociationConfig } from "@/platform/env";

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
