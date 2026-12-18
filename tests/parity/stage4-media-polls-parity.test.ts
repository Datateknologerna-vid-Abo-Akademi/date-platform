import { describe, expect, it } from "vitest";
import { getExamBankCopy } from "@/features/exambank/copy";
import { verifyExamBankPassword } from "@/features/exambank/password";
import { evaluateExamBankAccess, slugifyExamArchiveTitle } from "@/features/exambank/validation";
import { validatePollVote } from "@/features/polls/validation";
import {
  evaluatePublicationCollectionAccess,
  publicationPreview,
} from "@/features/publications/validation";
import { hashDjangoPbkdf2Sha256 } from "@/platform/auth/django-password";
import type { AuthActor } from "@/platform/permissions";
import { readCookieValue } from "@/platform/security/cookies";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const ordinaryMember: AuthActor = {
  id: "m1",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: false,
  twoFactorVerified: false,
};

const nonVotingMember: AuthActor = {
  ...ordinaryMember,
  id: "m2",
  permissionProfile: "non_voting",
};

describe("Stage 4 parity: exam bank, publications allowlist, and polls vote validation", () => {
  it("uses Django collection and issue word limits", () => {
    const text = Array.from({ length: 22 }, (_, i) => String(i + 1)).join(" ");
    expect(publicationPreview(text, 22)).toBe(text);
    expect(publicationPreview(text, 18)).toBe(`${text.split(" ").slice(0, 18).join(" ")}…`);
    expect(publicationPreview("  ", 18)).toBe("");
  });

  it("prevents SF public/password exam bank settings from bypassing archiveRequiresEligibility", () => {
    const publicPolicy = { requireSignIn: false, passwordHash: null };
    const passwordPolicy = { requireSignIn: false, passwordHash: "hashed-pw" };

    // On Pulterit, public/password exam bank works even though archive is disabled
    expect(
      evaluateExamBankAccess({
        actor: null,
        association: ASSOCIATIONS.pulterit,
        policy: publicPolicy,
      }),
    ).toEqual({ allowed: true });

    expect(
      evaluateExamBankAccess({
        actor: null,
        association: ASSOCIATIONS.pulterit,
        policy: passwordPolicy,
        sessionPasswordHash: "hashed-pw",
      }),
    ).toEqual({ allowed: true });

    // On SF, member without archiveAccessEligible is blocked even under public/password settings
    expect(
      evaluateExamBankAccess({
        actor: ordinaryMember,
        association: ASSOCIATIONS.sf,
        policy: publicPolicy,
      }),
    ).toEqual({ allowed: false, reason: "eligibility_required" });

    expect(
      evaluateExamBankAccess({
        actor: { ...ordinaryMember, archiveAccessEligible: true },
        association: ASSOCIATIONS.sf,
        policy: publicPolicy,
      }),
    ).toEqual({ allowed: true });
  });

  it("verifies a shared exam bank password against a Django hash", async () => {
    const hash = await hashDjangoPbkdf2Sha256("tentapass", "examSalt123", 10_000);
    await expect(verifyExamBankPassword(hash, "tentapass")).resolves.toBe(true);
    await expect(verifyExamBankPassword(hash, "wrong")).resolves.toBe(false);
    await expect(verifyExamBankPassword(null, "tentapass")).resolves.toBe(false);
  });

  it("derives readable exam archive slugs and parses the exam bank grant cookie", () => {
    expect(slugifyExamArchiveTitle("Inledande matematik 1")).toBe("inledande-matematik-1");
    expect(slugifyExamArchiveTitle("  Programmering med C++ / Java  ")).toBe(
      "programmering-med-c-java",
    );
    expect(slugifyExamArchiveTitle("!!!")).toBe("exam");
    expect(
      readCookieValue("theme=dark; exambank_unlock=abc%20def; other=1", "exambank_unlock"),
    ).toBe("abc def");
    expect(readCookieValue("theme=dark", "exambank_unlock")).toBeNull();
    expect(getExamBankCopy("sv").title).toBe("Tentarkiv");
    expect(getExamBankCopy("sv").addArchive).toBe("Lägg till arkiv");
    expect(getExamBankCopy("fi").uploadExam).toBe("Lisää tentti");
    expect(getExamBankCopy("en").uploadExam).toBe("Upload exam");
  });

  it("widens ordinary-profile publication allowlists to admit non_voting members (SF Extra medlem) and hides mismatches as 404", () => {
    const allowlist = [{ id: "mt_ord", permissionProfile: "ordinary" as const }];

    expect(
      evaluatePublicationCollectionAccess({
        actor: nonVotingMember,
        actorMembershipTypeId: "mt_extra",
        accessMode: "membership_types",
        allowedMembershipTypes: allowlist,
      }),
    ).toEqual({ allowed: true });

    expect(
      evaluatePublicationCollectionAccess({
        actor: { ...ordinaryMember, permissionProfile: "freshman" },
        actorMembershipTypeId: "mt_gulis",
        accessMode: "membership_types",
        allowedMembershipTypes: allowlist,
      }),
    ).toEqual({ allowed: false, reason: "not_found" });

    expect(
      evaluatePublicationCollectionAccess({
        actor: ordinaryMember,
        actorMembershipTypeId: "mt_ord",
        accessMode: "hidden",
        allowedMembershipTypes: allowlist,
      }),
    ).toEqual({ allowed: false, reason: "not_found" });

    // Inactive collection is always hidden even if mode is public and actor is superuser
    expect(
      evaluatePublicationCollectionAccess({
        actor: { ...ordinaryMember, isSuperuser: true },
        actorMembershipTypeId: "mt_ord",
        accessMode: "public",
        isActive: false,
        allowedMembershipTypes: [],
      }),
    ).toEqual({ allowed: false, reason: "not_found" });

    // Anonymous visitor to membership-restricted collection gets login_required (matching Django)
    expect(
      evaluatePublicationCollectionAccess({
        actor: null,
        actorMembershipTypeId: null,
        accessMode: "membership_types",
        allowedMembershipTypes: allowlist,
      }),
    ).toEqual({ allowed: false, reason: "login_required" });
  });

  it("enforces Django polls/vote.py validation order including duplicate choice rejection and room-presence last", () => {
    const question = {
      id: "q1",
      restriction: "ordinary_members",
      allowMultiple: true,
      requiredMultipleChoices: 2,
      ended: false,
      publishedAt: new Date("2026-01-01T00:00:00Z"),
      closesAt: null,
    };
    const validChoiceIds = new Set(["c1", "c2", "c3"]);

    // Duplicate choice ID rejected before count satisfaction
    expect(
      validatePollVote({
        question,
        validChoiceIds,
        selectedChoiceIds: ["c1", "c1"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
      }),
    ).toEqual({ ok: false, code: "invalid_choice" });

    // Foreign choice ID rejected
    expect(
      validatePollVote({
        question,
        validChoiceIds,
        selectedChoiceIds: ["c1", "foreign"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
      }),
    ).toEqual({ ok: false, code: "invalid_choice" });

    // non_voting member gets not_authorized BEFORE not_present (room check is deliberately last)
    expect(
      validatePollVote({
        question,
        validChoiceIds,
        selectedChoiceIds: ["c1", "c2"],
        actor: nonVotingMember,
        hasAlreadyVoted: false,
        requiresRoomPresence: true,
        isPresentInRoom: false,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });

    // Eligible ordinary member outside room gets not_present
    expect(
      validatePollVote({
        question,
        validChoiceIds,
        selectedChoiceIds: ["c1", "c2"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        requiresRoomPresence: true,
        isPresentInRoom: false,
      }),
    ).toEqual({ ok: false, code: "not_present" });

    // Present ordinary member succeeds
    expect(
      validatePollVote({
        question,
        validChoiceIds,
        selectedChoiceIds: ["c1", "c2"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        requiresRoomPresence: true,
        isPresentInRoom: true,
      }),
    ).toEqual({ ok: true, normalizedChoiceIds: ["c1", "c2"] });
  });
});
