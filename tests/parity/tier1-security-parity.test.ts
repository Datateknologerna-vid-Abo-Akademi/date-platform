import { resolveAssociationConfig } from "@associations/index";
import { describe, expect, it } from "vitest";
import {
  canActorUseAgentAccess,
  filterGrantableScopesForActor,
} from "@/features/agentaccess/policy";
import { evaluateExamBankAccess } from "@/features/exambank/validation";
import { canViewGalleryAlbum } from "@/features/gallery/policy";
import type { AuthActor } from "@/platform/permissions";

function makeActor(overrides: Partial<AuthActor> = {}): AuthActor {
  return {
    id: "u_1",
    isActive: true,
    isSuperuser: false,
    staffGroups: [],
    permissions: new Set(),
    permissionProfile: "ordinary",
    hasActiveSubscription: true,
    archiveAccessEligible: true,
    twoFactorVerified: true,
    ...overrides,
  };
}

describe("Tier 1 security and access-control parity", () => {
  it("restricts agentaccess to staff and intersects grantable scopes with actor permissions", () => {
    const dateAssoc = resolveAssociationConfig("date");
    const regularMember = makeActor();
    expect(canActorUseAgentAccess(regularMember)).toBe(false);
    expect(
      filterGrantableScopesForActor(["read:news", "delete:news"], regularMember, dateAssoc),
    ).toEqual([]);

    const scopeOnlyMember = makeActor({
      permissions: new Set(["members.member.manage_lifetime"]),
    });
    expect(canActorUseAgentAccess(scopeOnlyMember)).toBe(false);

    const newsEditor = makeActor({
      permissions: new Set(["news.post.view", "news.post.change"]),
    });
    expect(canActorUseAgentAccess(newsEditor)).toBe(true);
    expect(
      canActorUseAgentAccess(
        makeActor({
          permissions: new Set(["news.post.view"]),
          twoFactorEnabled: true,
          twoFactorVerified: false,
        }),
      ),
    ).toBe(false);
    expect(
      filterGrantableScopesForActor(
        ["read:news", "write:news", "delete:news", "write:members"],
        newsEditor,
        dateAssoc,
      ),
    ).toEqual(["read:news", "write:news"]);
  });

  it("enforces hideForGulis on SF and blocks supporting members on gallery albums", () => {
    const dateAssoc = resolveAssociationConfig("date");
    const sfAssoc = resolveAssociationConfig("sf");

    const supportingMember = makeActor({
      permissionProfile: "supporting",
      archiveAccessEligible: true,
    });
    expect(
      canViewGalleryAlbum(
        supportingMember,
        { membersOnly: true, hideForGulis: false, publishedAt: new Date() },
        dateAssoc,
      ),
    ).toBe(false);

    const sfFreshman = makeActor({
      permissionProfile: "freshman",
      archiveAccessEligible: true,
    });
    expect(
      canViewGalleryAlbum(
        sfFreshman,
        { membersOnly: true, hideForGulis: true, publishedAt: new Date() },
        sfAssoc,
      ),
    ).toBe(false);
    expect(
      canViewGalleryAlbum(
        sfFreshman,
        { membersOnly: true, hideForGulis: false, publishedAt: new Date() },
        sfAssoc,
      ),
    ).toBe(true);
  });

  it("returns login_required for anonymous SF exam bank visitors and blocks supporting SF members", () => {
    const sfAssoc = resolveAssociationConfig("sf");
    const policy = { requireSignIn: false, passwordHash: null };

    expect(
      evaluateExamBankAccess({
        actor: null,
        association: sfAssoc,
        policy,
      }),
    ).toEqual({ allowed: false, reason: "login_required" });

    expect(
      evaluateExamBankAccess({
        actor: makeActor({ permissionProfile: "supporting", archiveAccessEligible: true }),
        association: sfAssoc,
        policy,
      }),
    ).toEqual({ allowed: false, reason: "eligibility_required" });

    expect(
      evaluateExamBankAccess({
        actor: makeActor({ permissionProfile: "ordinary", archiveAccessEligible: true }),
        association: sfAssoc,
        policy,
      }),
    ).toEqual({ allowed: true });
  });
});
