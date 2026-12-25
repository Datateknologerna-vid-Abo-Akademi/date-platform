import type { AssociationConfig } from "@associations/schema";
import { z } from "zod";
import { isPlaceholderEmail } from "@/platform/email/placeholder";
import {
  type AuthActor,
  canAccessAdmin,
  canActorAccessMemberByScope,
  hasPermission,
  LIFETIME_MEMBERSHIP_TYPE_NAME,
} from "@/platform/permissions";

/**
 * Parity with Django's `USERNAME_VALIDATOR`: ASCII letters, numbers, dots,
 * underscores, and hyphens.
 */
export const USERNAME_REGEX = /^[A-Za-z0-9._-]+$/;

export const UsernameSchema = z
  .string()
  .trim()
  .min(2)
  .max(150)
  .regex(USERNAME_REGEX, "Username may only contain ASCII letters, digits, ., _, and -.");

export const RealEmailSchema = z
  .string()
  .trim()
  .email()
  .toLowerCase()
  .refine((value) => !isPlaceholderEmail(value), {
    message: "Please enter a valid non-placeholder email address.",
  });

export const MemberSignupSchema = z.object({
  username: UsernameSchema,
  email: RealEmailSchema,
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  consent: z.literal(true),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(50).optional(),
  postalCode: z.string().trim().max(5).optional(),
  country: z.string().trim().max(30).optional(),
  city: z.string().trim().max(30).optional(),
  membershipTypeName: z.string().trim().min(1).optional(),
  yearOfAdmission: z.number().int().min(1950).max(2100).optional(),
  password: z.string().min(8).max(128),
  turnstileToken: z.string().optional(),
});

export type MemberSignupInput = z.infer<typeof MemberSignupSchema>;

export interface AssociationSignupConfig {
  enabled: boolean;
  fields: string[];
  cityLabel: string;
  membershipTypes: Array<{
    name: string;
    permissionProfile: string;
  }>;
  defaultMembershipTypeName: string | null;
  exposesArchiveEligibilityFlag: boolean;
  archiveEligibilityLabel: string;
}

/**
 * Parity with `members/tests_hf_signup.py` and `members/tests_sf_access.py`:
 * derives the public signup fields, labels, and allowed/default membership types
 * directly from the association config.
 */
export function getAssociationSignupConfig(
  association: AssociationConfig,
): AssociationSignupConfig {
  const { omitAddressFields, cityLabel, archiveEligibilityLabel } = association.memberSignup;
  const fields = omitAddressFields
    ? [
        "username",
        "email",
        "first_name",
        "last_name",
        "city",
        "membership_type",
        "year_of_admission",
        "password",
      ]
    : [
        "username",
        "email",
        "first_name",
        "last_name",
        "phone",
        "address",
        "postal_code",
        "country",
        "city",
        "membership_type",
        "year_of_admission",
        "password",
      ];

  const configuredTypes = association.membershipTypes ?? [];
  const defaultType =
    configuredTypes.find((mt) => mt.isDefaultForSignup)?.name ?? configuredTypes[0]?.name ?? null;

  return {
    enabled: association.features.membersSignup,
    fields,
    cityLabel,
    membershipTypes: configuredTypes.map((mt) => ({
      name: mt.name,
      permissionProfile: mt.permissionProfile,
    })),
    defaultMembershipTypeName: defaultType,
    exposesArchiveEligibilityFlag: association.features.archiveRequiresEligibility,
    archiveEligibilityLabel,
  };
}

/**
 * Parity with `members/tests_sf_access.py::SFMemberAdminAccessTests`:
 * - Full member admins (`members.member.view` without `members.member.manage_lifetime`)
 *   can manage any membership type.
 * - Restricted lifetime-member admins (for example SF `Inauta` with `members.member.manage_lifetime`)
 *   can only manage the association's configured lifetime membership type.
 * - Board groups without `members.member.view` (HF/SF `styrelse`) cannot manage members.
 */
export function canAdminManageMemberType(
  actor: AuthActor | null,
  targetMembershipTypeName: string | null,
  restrictedMembershipTypeName: string = LIFETIME_MEMBERSHIP_TYPE_NAME,
): boolean {
  if (!canAccessAdmin(actor) || !hasPermission(actor, "members.member.view")) {
    return false;
  }
  return canActorAccessMemberByScope(actor, targetMembershipTypeName, restrictedMembershipTypeName);
}

const PHONE_SEARCH_ONLY_RE = /^[\d+\-()./\s]+$/;

/**
 * Generates normalized digit-only variants for Finnish (`0...` / `+358...`) and
 * formatted phone numbers so admin search matches regardless of punctuation or prefix.
 */
export function buildPhoneSearchVariants(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed || !PHONE_SEARCH_ONLY_RE.test(trimmed)) return [];
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 4) return [];
  const variants = new Set<string>([digits]);
  if (digits.startsWith("0") && digits.length > 1) {
    variants.add(digits.slice(1));
    variants.add(`358${digits.slice(1)}`);
  } else if (digits.startsWith("358") && digits.length > 3) {
    variants.add(`0${digits.slice(3)}`);
    variants.add(digits.slice(3));
  }
  return Array.from(variants);
}
