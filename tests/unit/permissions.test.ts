import { describe, expect, it } from "vitest";
import { canActorUseAgentAccess } from "@/features/agentaccess/policy";
import {
  type AuthActor,
  canAccessAdmin,
  canAccessArchive,
  canActorAccessMemberByScope,
  canVoteInPoll,
  getAdminAccessStatus,
  getAllExceptMembersPermissionKeys,
  getAllStandardPermissionKeys,
  hasAnyPermission,
  hasPermission,
  isLifetimeScopedActor,
  LIFETIME_MEMBERSHIP_TYPE_NAME,
  PERMISSION_CATALOGUE,
  type PermissionKey,
} from "@/platform/permissions";
import { resolveAdminAuditLogVisibilityScope } from "@/platform/permissions/service";
import {
  LEGACY_CODENAME_TO_PERMISSION,
  resolveLegacyCodename,
} from "../../scripts/migrate-from-django/legacy-permissions";
import { buildPermissionSyncSql } from "../../scripts/permissions/sync";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const baseActor: AuthActor = {
  id: "u1",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: false,
  twoFactorVerified: true,
};

describe("Association permissions & eligibility parity", () => {
  it("enforces SF Extra medlem (non_voting) poll exclusions while preserving archive/member access", () => {
    const extraMember: AuthActor = {
      ...baseActor,
      permissionProfile: "non_voting",
      archiveAccessEligible: true,
    };

    expect(canVoteInPoll(extraMember, "anyone")).toBe(true);
    expect(canVoteInPoll(extraMember, "members")).toBe(true);
    expect(canVoteInPoll(extraMember, "ordinary_members")).toBe(false);
    expect(canVoteInPoll(extraMember, "voting_members")).toBe(false);
    expect(canAccessArchive(extraMember, ASSOCIATIONS.sf)).toBe(true);
  });

  it("enforces SF archive eligibility flag (Gulispass utfört)", () => {
    const ordinaryWithoutPass: AuthActor = {
      ...baseActor,
      permissionProfile: "ordinary",
      archiveAccessEligible: false,
    };

    expect(canAccessArchive(ordinaryWithoutPass, ASSOCIATIONS.date)).toBe(true);
    expect(canAccessArchive(ordinaryWithoutPass, ASSOCIATIONS.sf)).toBe(false);
    expect(canAccessArchive(ordinaryWithoutPass, ASSOCIATIONS.pulterit)).toBe(false);
  });

  it("matches Django poll and archive eligibility matrix across all five permission profiles", () => {
    const unpaid = { ...baseActor, hasActiveSubscription: false, archiveAccessEligible: true };

    // freshman: archive allowed (with eligibility), members poll allowed, ordinary/voting denied
    const freshman: AuthActor = { ...unpaid, permissionProfile: "freshman" };
    expect(canVoteInPoll(freshman, "members")).toBe(true);
    expect(canVoteInPoll(freshman, "ordinary_members")).toBe(false);
    expect(canVoteInPoll(freshman, "voting_members")).toBe(false);
    expect(canAccessArchive(freshman, ASSOCIATIONS.date)).toBe(true);

    // ordinary without active subscription: archive, members, ordinary_members allowed; voting denied
    const unpaidOrdinary: AuthActor = { ...unpaid, permissionProfile: "ordinary" };
    expect(canVoteInPoll(unpaidOrdinary, "members")).toBe(true);
    expect(canVoteInPoll(unpaidOrdinary, "ordinary_members")).toBe(true);
    expect(canVoteInPoll(unpaidOrdinary, "voting_members")).toBe(false);
    expect(canAccessArchive(unpaidOrdinary, ASSOCIATIONS.date)).toBe(true);

    // ordinary with active subscription: voting_members allowed
    const paidOrdinary: AuthActor = { ...unpaidOrdinary, hasActiveSubscription: true };
    expect(canVoteInPoll(paidOrdinary, "voting_members")).toBe(true);

    // supporting: archive denied, members poll allowed, ordinary/voting denied
    const supporting: AuthActor = { ...unpaid, permissionProfile: "supporting" };
    expect(canVoteInPoll(supporting, "members")).toBe(true);
    expect(canVoteInPoll(supporting, "ordinary_members")).toBe(false);
    expect(canVoteInPoll(supporting, "voting_members")).toBe(false);
    expect(canAccessArchive(supporting, ASSOCIATIONS.date)).toBe(false);

    // senior: archive allowed, members poll allowed, ordinary/voting denied
    const senior: AuthActor = {
      ...unpaid,
      permissionProfile: "senior",
      hasActiveSubscription: true,
    };
    expect(canVoteInPoll(senior, "members")).toBe(true);
    expect(canVoteInPoll(senior, "ordinary_members")).toBe(false);
    expect(canVoteInPoll(senior, "voting_members")).toBe(false);
    expect(canAccessArchive(senior, ASSOCIATIONS.date)).toBe(true);

    // superuser bypasses archive profile and eligibility checks in the shared helper
    const superuser: AuthActor = {
      ...unpaid,
      isSuperuser: true,
      permissionProfile: "supporting",
      archiveAccessEligible: false,
    };
    expect(canAccessArchive(superuser, ASSOCIATIONS.sf)).toBe(true);
    expect(canAccessArchive(superuser, ASSOCIATIONS.pulterit)).toBe(false);
  });

  it("validates permission catalogue invariants and unique legacy codename mappings", () => {
    const seenKeys = new Set<string>();

    for (const entry of PERMISSION_CATALOGUE) {
      expect(seenKeys.has(entry.key)).toBe(false);
      seenKeys.add(entry.key);
      expect(entry.area.length).toBeGreaterThan(0);
      expect(entry.resource.length).toBeGreaterThan(0);
      expect(entry.label.length).toBeGreaterThan(0);

      expect(entry.key).toBe(`${entry.area}.${entry.resource}.${entry.action}`);

      if (entry.kind === "scope") {
        expect(entry.description.trim().length).toBeGreaterThan(0);
      }
    }

    expect(LEGACY_CODENAME_TO_PERMISSION.size).toBe(268);
    for (const [codename, key] of LEGACY_CODENAME_TO_PERMISSION) {
      expect(seenKeys.has(key)).toBe(true);
      expect(resolveLegacyCodename(codename)).toBe(key);
    }

    const sqlPlan = buildPermissionSyncSql("date");
    expect(sqlPlan.groupNames).toEqual(["admin", "styrelse", "fotograf", "rösträknare"]);
    expect(sqlPlan.statements.some((s) => s.includes("permission_seed_state"))).toBe(true);

    const standardKeys = getAllStandardPermissionKeys();
    expect(standardKeys).toContain("events.event.change");
    expect(standardKeys).toContain("members.member.manage_groups");
    expect(standardKeys).not.toContain("system.group.manage");
    expect(standardKeys).not.toContain("members.member.manage_lifetime");

    const exceptMembers = getAllExceptMembersPermissionKeys();
    expect(exceptMembers).toContain("events.event.change");
    expect(exceptMembers.some((key) => key.startsWith("members."))).toBe(false);
  });

  it("resolves database-backed permission helpers, superuser bypass, and lifetime member scope", () => {
    const eventEditor: AuthActor = {
      ...baseActor,
      permissions: new Set<PermissionKey>(["events.event.view", "events.event.change"]),
    };
    expect(canAccessAdmin(eventEditor)).toBe(true);
    expect(hasPermission(eventEditor, "events.event.change")).toBe(true);
    expect(hasPermission(eventEditor, "members.member.view")).toBe(false);
    expect(hasAnyPermission(eventEditor, ["members.member.view", "events.event.view"])).toBe(true);

    // Any single action permission grants admin access automatically
    const singleActionActor: AuthActor = {
      ...baseActor,
      permissions: new Set<PermissionKey>(["events.event.change"]),
    };
    expect(canAccessAdmin(singleActionActor)).toBe(true);

    // Pure narrowing scope permission alone does not grant admin access
    const scopeOnlyActor: AuthActor = {
      ...baseActor,
      permissions: new Set<PermissionKey>(["members.member.manage_lifetime"]),
    };
    expect(canAccessAdmin(scopeOnlyActor)).toBe(false);
    expect(getAdminAccessStatus(scopeOnlyActor)).toBe("forbidden");

    // No permissions does not grant admin access
    const noPermissions: AuthActor = {
      ...baseActor,
      permissions: new Set<PermissionKey>(),
    };
    expect(canAccessAdmin(noPermissions)).toBe(false);

    // An association MFA policy blocks admin access until a second factor is enrolled
    const staffWithoutMfa: AuthActor = {
      ...eventEditor,
      staffMfaSatisfied: false,
    };
    expect(canAccessAdmin(staffWithoutMfa)).toBe(false);
    expect(getAdminAccessStatus(staffWithoutMfa)).toBe("mfa_required");
    expect(getAdminAccessStatus(noPermissions)).toBe("forbidden");
    expect(getAdminAccessStatus(null)).toBe("unauthenticated");
    expect(getAdminAccessStatus(eventEditor)).toBe("authorized");
    expect(canActorUseAgentAccess(eventEditor)).toBe(true);
    expect(canActorUseAgentAccess(staffWithoutMfa)).toBe(false);
    expect(
      canActorUseAgentAccess({ ...eventEditor, twoFactorEnabled: true, twoFactorVerified: false }),
    ).toBe(false);
    expect(canAccessAdmin({ ...staffWithoutMfa, staffMfaSatisfied: true })).toBe(true);

    // Superuser bypasses all checks and is never narrowed by scope permissions
    const superuser: AuthActor = {
      ...baseActor,
      isSuperuser: true,
      permissions: new Set<PermissionKey>(["members.member.manage_lifetime"]),
    };
    expect(canAccessAdmin(superuser)).toBe(true);
    expect(canAccessAdmin({ ...superuser, staffMfaSatisfied: false })).toBe(false);
    expect(hasPermission(superuser, "system.group.manage")).toBe(true);
    expect(isLifetimeScopedActor(superuser)).toBe(false);
    expect(canActorAccessMemberByScope(superuser, "Ordinarie medlem")).toBe(true);

    // Inactive superuser is still denied
    expect(canAccessAdmin({ ...superuser, isActive: false })).toBe(false);
    expect(hasPermission({ ...superuser, isActive: false }, "events.event.view")).toBe(false);

    // Lifetime-scoped actor (SF Inauta) only sees Evig SF:are
    const inauta: AuthActor = {
      ...baseActor,
      permissions: new Set<PermissionKey>([
        "members.member.view",
        "members.member.change",
        "members.member.manage_lifetime",
      ]),
    };
    expect(isLifetimeScopedActor(inauta)).toBe(true);
    expect(canActorAccessMemberByScope(inauta, LIFETIME_MEMBERSHIP_TYPE_NAME)).toBe(true);
    expect(canActorAccessMemberByScope(inauta, "Ordinarie medlem")).toBe(false);
    expect(canActorAccessMemberByScope(inauta, null)).toBe(false);
  });

  it("resolves admin audit log visibility scope fail-closed per actor permissions", () => {
    expect(resolveAdminAuditLogVisibilityScope(undefined)).toEqual({ kind: "all" });
    expect(resolveAdminAuditLogVisibilityScope(null)).toEqual({ kind: "none" });
    expect(
      resolveAdminAuditLogVisibilityScope({
        ...baseActor,
        isActive: false,
        isSuperuser: true,
      }),
    ).toEqual({ kind: "none" });

    // Superusers see everything unfiltered even if a narrowing scope key is present
    expect(
      resolveAdminAuditLogVisibilityScope({
        ...baseActor,
        isSuperuser: true,
        permissions: new Set<PermissionKey>(["members.member.manage_lifetime"]),
      }),
    ).toEqual({ kind: "all" });

    // Audit permission alone does not reveal any target types
    expect(
      resolveAdminAuditLogVisibilityScope({
        ...baseActor,
        permissions: new Set<PermissionKey>(["system.audit.view"]),
      }),
    ).toEqual({ kind: "none" });

    // Unrestricted member viewer sees member, gdpr_email, and bulk group entries
    expect(
      resolveAdminAuditLogVisibilityScope({
        ...baseActor,
        permissions: new Set<PermissionKey>(["system.audit.view", "members.member.view"]),
      }),
    ).toEqual({
      kind: "filtered",
      unrestrictedTargetTypes: ["member", "gdpr_email", "group"],
      includeLifetimeMembersOnly: false,
    });

    // Lifetime-scoped actor (SF Inauta) only sees lifetime member rows, never gdpr_email or group
    expect(
      resolveAdminAuditLogVisibilityScope({
        ...baseActor,
        permissions: new Set<PermissionKey>([
          "system.audit.view",
          "members.member.view",
          "members.member.manage_lifetime",
        ]),
      }),
    ).toEqual({
      kind: "filtered",
      unrestrictedTargetTypes: [],
      includeLifetimeMembersOnly: true,
    });

    // Domain-specific permissions map strictly to their own target types
    expect(
      resolveAdminAuditLogVisibilityScope({
        ...baseActor,
        permissions: new Set<PermissionKey>([
          "system.audit.view",
          "system.group.view",
          "events.event.view",
          "expenses.claim.view",
        ]),
      }),
    ).toEqual({
      kind: "filtered",
      unrestrictedTargetTypes: ["staff_group", "event", "expense_claim"],
      includeLifetimeMembersOnly: false,
    });

    expect(
      resolveAdminAuditLogVisibilityScope({
        ...baseActor,
        permissions: new Set<PermissionKey>([
          "system.audit.view",
          "events.registration.view",
          "expenses.signature.view",
        ]),
      }),
    ).toEqual({
      kind: "filtered",
      unrestrictedTargetTypes: ["event_attendee", "expense_signature"],
      includeLifetimeMembersOnly: false,
    });
  });
});
