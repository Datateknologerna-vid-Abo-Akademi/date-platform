import type { AssociationConfig } from "@associations/schema";
import type { AuthActor } from "@/platform/permissions";
import { isSafePathSlug, slugifyTitle } from "@/platform/security/safe-input";

export const EXAM_BANK_PASSWORD_ATTEMPT_LIMIT = 5;
export const EXAM_BANK_PASSWORD_LOCKOUT_SECONDS = 15 * 60;
export const EXAM_BANK_GRANT_COOKIE = "exambank_unlock";
export const EXAM_BANK_GRANT_RESOURCE = "default";
export const EXAM_BANK_GRANT_TTL_SECONDS = 60 * 60;

/**
 * Validates that an exam archive slug cannot contain path separators,
 * traversal sequences, query/fragment delimiters, or whitespace.
 */
export function isSafeExamArchiveSlug(slug: string): boolean {
  return isSafePathSlug(slug);
}

function hasExamBankMemberProfile(actor: AuthActor): boolean {
  return (
    actor.permissionProfile === "ordinary" ||
    actor.permissionProfile === "non_voting" ||
    actor.permissionProfile === "freshman" ||
    actor.permissionProfile === "senior"
  );
}

/**
 * Builds a URL slug from a course archive title. Legacy archives were addressed
 * by numeric primary key; the platform addresses them by slug, so public
 * archive creation derives a stable, readable slug from the submitted title.
 */
export function slugifyExamArchiveTitle(title: string): string {
  return slugifyTitle(title, "exam");
}

export interface ExamBankPolicy {
  requireSignIn: boolean;
  passwordHash: string | null;
}

export type ExamBankAccessResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: "disabled" | "eligibility_required" | "login_required" | "password_required";
    };

/**
 * Parity with `exambank/views.py::exam_bank_access_is_allowed`:
 * - For SF (`archiveRequiresEligibility === true`), the individual member eligibility
 *   flag is authoritative and cannot be bypassed by public or shared-password settings.
 * - Superusers always retain access.
 * - When `requireSignIn` is false and a password is configured, `sessionPasswordHash`
 *   must match the current stored `passwordHash` (rotating the password invalidates grants).
 */
export function evaluateExamBankAccess(params: {
  actor: AuthActor | null;
  association: AssociationConfig;
  policy: ExamBankPolicy;
  sessionPasswordHash?: string | null;
}): ExamBankAccessResult {
  const { actor, association, policy, sessionPasswordHash } = params;

  if (!association.features.exambank) {
    return { allowed: false, reason: "disabled" };
  }

  if (actor?.isSuperuser) {
    return { allowed: true };
  }

  if (association.features.archiveRequiresEligibility) {
    if (!actor?.isActive) {
      return { allowed: false, reason: "login_required" };
    }
    if (!actor.archiveAccessEligible || !hasExamBankMemberProfile(actor)) {
      return { allowed: false, reason: "eligibility_required" };
    }
    return { allowed: true };
  }

  if (policy.requireSignIn) {
    if (!actor?.isActive) {
      return { allowed: false, reason: "login_required" };
    }
    if (!hasExamBankMemberProfile(actor)) {
      return { allowed: false, reason: "eligibility_required" };
    }
    return { allowed: true };
  }

  if (policy.passwordHash) {
    if (sessionPasswordHash && sessionPasswordHash === policy.passwordHash) {
      return { allowed: true };
    }
    return { allowed: false, reason: "password_required" };
  }

  return { allowed: true };
}

/**
 * An unauthenticated visitor could be a logged-out freshman; require an active,
 * eligible non-freshman member (or superuser) whenever `hideForGulis` is enabled
 * (aligned with `src/features/gallery/policy.ts`).
 */
export function canActorAccessGulisHiddenExamArchive(
  actor: AuthActor | null,
  association: AssociationConfig,
): boolean {
  if (actor?.isSuperuser) {
    return true;
  }
  if (!actor?.isActive || actor.permissionProfile === "freshman") {
    return false;
  }
  if (actor.permissionProfile === "supporting") {
    return false;
  }
  if (association.features.archiveRequiresEligibility && !actor.archiveAccessEligible) {
    return false;
  }
  return true;
}
