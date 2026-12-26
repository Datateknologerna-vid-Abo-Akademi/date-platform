import type { AssociationConfig, PermissionProfile } from "@associations/schema";
import { hasAnyActionPermission, type PermissionKey } from "./catalogue";

export {
  ACTION_PERMISSION_KEYS,
  ALL_PERMISSION_KEYS,
  getAllExceptMembersPermissionKeys,
  getAllStandardPermissionKeys,
  getGallerySeedPermissionKeys,
  getVoteCounterSeedPermissionKeys,
  hasAnyActionPermission,
  isPermissionKey,
  PERMISSION_BY_KEY,
  PERMISSION_CATALOGUE,
  type PermissionAction,
  type PermissionDefinition,
  type PermissionKey,
  type PermissionKind,
} from "./catalogue";

export const LIFETIME_MEMBERSHIP_TYPE_NAME = "Evig SF:are";

/**
 * Resolves the membership type name that lifetime-scoped member admins
 * (`members.member.manage_lifetime`) may view and manage for the active association.
 * Falls back to `LIFETIME_MEMBERSHIP_TYPE_NAME` (`"Evig SF:are"`) when unset.
 */
export function getRestrictedMembershipTypeName(
  association?: Pick<AssociationConfig, "restrictedMembershipTypeName"> | null,
): string {
  return association?.restrictedMembershipTypeName?.trim() || LIFETIME_MEMBERSHIP_TYPE_NAME;
}

export interface AuthActor {
  id: string;
  isActive: boolean;
  isSuperuser: boolean;
  staffGroups: string[];
  permissions?: ReadonlySet<PermissionKey>;
  membershipTypeName?: string | null;
  permissionProfile?: PermissionProfile | null;
  hasActiveSubscription: boolean;
  archiveAccessEligible: boolean;
  twoFactorEnabled?: boolean;
  twoFactorVerified: boolean;
  /** False when an association requires staff MFA and this actor has no enrolled second factor. */
  staffMfaSatisfied?: boolean;
}

export function hasPermission(actor: AuthActor | null, key: PermissionKey): boolean {
  if (!actor?.isActive) {
    return false;
  }
  if (actor.isSuperuser) {
    return true;
  }
  return actor.permissions?.has(key) ?? false;
}

export function hasAnyPermission(actor: AuthActor | null, keys: readonly PermissionKey[]): boolean {
  if (!actor?.isActive) {
    return false;
  }
  if (actor.isSuperuser) {
    return true;
  }
  return keys.some((key) => actor.permissions?.has(key) ?? false);
}

/**
 * Returns true when the actor is active and either a superuser or holds at least
 * one action permission (excluding pure narrowing scopes).
 */
export function hasAdminAccess(actor: AuthActor | null): boolean {
  if (!actor?.isActive) {
    return false;
  }
  if (actor.isSuperuser) {
    return true;
  }
  return hasAnyActionPermission(actor.permissions);
}

export function canAccessAdmin(actor: AuthActor | null): boolean {
  if (!hasAdminAccess(actor)) {
    return false;
  }
  return actor?.staffMfaSatisfied !== false;
}

export type AdminAccessStatus = "unauthenticated" | "forbidden" | "mfa_required" | "authorized";

export function getAdminAccessStatus(actor: AuthActor | null): AdminAccessStatus {
  if (!actor) return "unauthenticated";
  if (!hasAdminAccess(actor)) return "forbidden";
  if (actor.staffMfaSatisfied === false) return "mfa_required";
  return "authorized";
}

/**
 * Returns true when the actor is restricted by the `members.member.manage_lifetime` scope.
 * Superusers are never narrowed by scope permissions.
 */
export function isLifetimeScopedActor(actor: AuthActor | null): boolean {
  if (!actor?.isActive || actor.isSuperuser) {
    return false;
  }
  return actor.permissions?.has("members.member.manage_lifetime") ?? false;
}

/**
 * Evaluates whether `actor` may view/edit a member with `membershipTypeName` under
 * object-scope rules (for example SF `Inauta` restricted to its configured lifetime type).
 */
export function canActorAccessMemberByScope(
  actor: AuthActor | null,
  membershipTypeName: string | null | undefined,
  restrictedMembershipTypeName: string = LIFETIME_MEMBERSHIP_TYPE_NAME,
): boolean {
  if (!isLifetimeScopedActor(actor)) {
    return true;
  }
  return membershipTypeName === restrictedMembershipTypeName;
}

export type PollRestriction = "anyone" | "members" | "ordinary_members" | "voting_members";

export type PollVoteEligibilityActor = Pick<
  AuthActor,
  "isActive" | "permissionProfile" | "hasActiveSubscription"
>;

/**
 * Parity rule from `docs/security.md`:
 * - `anyone`: public, no login needed.
 * - `members`: any authenticated active member (no active subscription required).
 * - `ordinary_members`: active member with `ordinary` profile (no active subscription required).
 * - `voting_members`: active member with `ordinary` profile AND an active subscription.
 * `freshman`, `supporting`, `senior`, and `non_voting` are excluded from `ordinary_members`
 * and `voting_members` polls.
 */
export function canVoteInPoll(
  actor: PollVoteEligibilityActor | null,
  restriction: PollRestriction,
): boolean {
  if (restriction === "anyone") {
    return true;
  }
  if (!actor?.isActive) {
    return false;
  }
  if (restriction === "members") {
    return true;
  }
  if (restriction === "ordinary_members") {
    return actor.permissionProfile === "ordinary";
  }
  return actor.permissionProfile === "ordinary" && actor.hasActiveSubscription;
}

/**
 * Parity rule for archive & exam bank access, including SF's `ARCHIVE_ACCESS_REQUIRES_ELIGIBILITY`.
 * Archive access requires an active member whose profile is not `supporting`, plus the SF
 * eligibility flag when enabled. It does not require an active subscription, and superusers
 * bypass profile and eligibility checks in this shared helper.
 */
export function canAccessArchive(actor: AuthActor | null, association: AssociationConfig): boolean {
  if (!association.features.archive) {
    return false;
  }
  if (!actor?.isActive) {
    return false;
  }
  if (actor.isSuperuser) {
    return true;
  }
  if (association.features.archiveRequiresEligibility && !actor.archiveAccessEligible) {
    return false;
  }
  return (
    actor.permissionProfile === "ordinary" ||
    actor.permissionProfile === "non_voting" ||
    actor.permissionProfile === "freshman" ||
    actor.permissionProfile === "senior"
  );
}
