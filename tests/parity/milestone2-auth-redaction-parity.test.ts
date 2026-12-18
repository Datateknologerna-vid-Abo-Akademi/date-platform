import { TEST_ASSOCIATIONS } from "../fixtures/associations";

const { hf: hfConfig, pulterit: pulteritConfig, sf: sfConfig } = TEST_ASSOCIATIONS;

import { describe, expect, it } from "vitest";
import {
  canAdminManageMemberType,
  getAssociationSignupConfig,
  UsernameSchema,
} from "@/features/members/validation";
import { isValidSignCounter, validateWebAuthnOrigin } from "@/platform/auth/passkey";
import {
  type AuthActor,
  canAccessAdmin,
  canAccessArchive,
  getAllExceptMembersPermissionKeys,
  hasPermission,
  type PermissionKey,
} from "@/platform/permissions";
import {
  buildRedactedSubmissionAuditEntry,
  REDACTED,
  redactStructuredObject,
  redactText,
} from "@/platform/security/redaction";

describe("Milestone 2 parity (HF/SF member rules, WebAuthn origin/counter, PII & secret redaction)", () => {
  it("enforces HF signup membership types, default selection, and styrelse scope", () => {
    const cfg = getAssociationSignupConfig(hfConfig);
    expect(cfg.cityLabel).toBe("Hemort");
    expect(cfg.fields).toContain("country");
    expect(cfg.enabled).toBe(true);
    expect(cfg.membershipTypes.map((m) => m.name)).toEqual(["Gulnäbb", "Ordinarie medlem"]);
    expect(cfg.defaultMembershipTypeName).toBe("Ordinarie medlem");
    expect(cfg.membershipTypes).toEqual([
      { name: "Gulnäbb", permissionProfile: "freshman" },
      { name: "Ordinarie medlem", permissionProfile: "ordinary" },
    ]);

    const hfBoard: AuthActor = {
      id: "hf-board",
      isActive: true,
      isSuperuser: false,
      staffGroups: ["styrelse"],
      permissions: new Set<PermissionKey>(getAllExceptMembersPermissionKeys()),
      permissionProfile: "ordinary",
      hasActiveSubscription: true,
      archiveAccessEligible: true,
      twoFactorVerified: false,
    };
    expect(canAccessAdmin(hfBoard)).toBe(true);
    expect(hasPermission(hfBoard, "events.event.change")).toBe(true);
    expect(hasPermission(hfBoard, "members.member.view")).toBe(false);
    expect(canAdminManageMemberType(hfBoard, "Ordinarie medlem")).toBe(false);
  });

  it("enforces SF public signup fields, Hemort/Gulispass labels, Inauta lifetime scope, and archive eligibility", () => {
    const cfg = getAssociationSignupConfig(sfConfig);
    expect(cfg.enabled).toBe(true);
    expect(cfg.fields).toEqual([
      "username",
      "email",
      "first_name",
      "last_name",
      "city",
      "membership_type",
      "year_of_admission",
      "password",
    ]);
    expect(cfg.cityLabel).toBe("Hemort");
    expect(cfg.exposesArchiveEligibilityFlag).toBe(true);
    expect(cfg.archiveEligibilityLabel).toBe("Gulispass");
    expect(cfg.membershipTypes.map((m) => m.name)).toEqual([
      "Ordinarie medlem",
      "Evig SF:are",
      "Extra medlem",
    ]);
    expect(cfg.defaultMembershipTypeName).toBe("Ordinarie medlem");

    // Pulterit disables signup
    expect(getAssociationSignupConfig(pulteritConfig).enabled).toBe(false);

    const sfInauta: AuthActor = {
      id: "sf-inauta",
      isActive: true,
      isSuperuser: false,
      staffGroups: ["Inauta"],
      permissions: new Set<PermissionKey>([
        ...getAllExceptMembersPermissionKeys(),
        "members.member.view",
        "members.member.change",
        "members.member.manage_lifetime",
      ]),
      permissionProfile: "ordinary",
      hasActiveSubscription: true,
      archiveAccessEligible: false,
      twoFactorVerified: false,
    };
    // Inauta can manage Evig SF:are lifetime members, but not Ordinarie medlem
    expect(canAdminManageMemberType(sfInauta, "Evig SF:are")).toBe(true);
    expect(canAdminManageMemberType(sfInauta, "Ordinarie medlem")).toBe(false);

    // SF archive access requires archiveAccessEligible (Gulispass)
    expect(canAccessArchive(sfInauta, sfConfig)).toBe(false);
    expect(canAccessArchive({ ...sfInauta, archiveAccessEligible: true }, sfConfig)).toBe(true);
  });

  it("validates Django ASCII usernames and WebAuthn origins/sign counters", () => {
    expect(UsernameSchema.safeParse("ada.lovelace_99").success).toBe(true);
    expect(UsernameSchema.safeParse("åäö-user").success).toBe(false);
    expect(UsernameSchema.safeParse("a").success).toBe(false);

    expect(
      validateWebAuthnOrigin("https://datateknologerna.org", "https://datateknologerna.org"),
    ).toEqual({ ok: true, rpId: "datateknologerna.org" });
    expect(validateWebAuthnOrigin("http://localhost:5173", "http://localhost:5173")).toEqual({
      ok: true,
      rpId: "localhost",
    });
    expect(
      validateWebAuthnOrigin("http://datateknologerna.org", "http://datateknologerna.org"),
    ).toEqual({ ok: false, code: "insecure_origin" });
    expect(validateWebAuthnOrigin("https://evil.example", "https://datateknologerna.org")).toEqual({
      ok: false,
      code: "origin_mismatch",
    });

    // Counter monotonicity (0 -> 0 allowed for counterless authenticators, otherwise strictly increasing)
    expect(isValidSignCounter(0, 0)).toBe(true);
    expect(isValidSignCounter(0, 1)).toBe(true);
    expect(isValidSignCounter(5, 6)).toBe(true);
    expect(isValidSignCounter(5, 5)).toBe(false);
    expect(isValidSignCounter(5, 4)).toBe(false);
  });

  it("redacts secrets, service-account keys, bearer tokens, and harassment/feedback PII", () => {
    const rawLog =
      'ALUMNI_SETTINGS={"private_key":"secret-key","client_email":"svc@example.com"} Authorization: Bearer supersecrettoken123';
    const cleaned = redactText(rawLog);
    expect(cleaned).toContain(REDACTED);
    expect(cleaned).not.toContain("secret-key");
    expect(cleaned).not.toContain("svc@example.com");
    expect(cleaned).not.toContain("supersecrettoken123");

    const structured = redactStructuredObject({
      GOOGLE_SETTINGS: {
        client_email: "sa@example.com",
        client_id: "123456",
        regular_setting: "visible",
      },
      normal: {
        bank_account: "FI2112345600000785",
        harassment_message: "Private report text",
        title: "Safe title",
      },
    });
    expect(structured.GOOGLE_SETTINGS).toBe(REDACTED);
    expect(structured.normal.bank_account).toBe(REDACTED);
    expect(structured.normal.harassment_message).toBe(REDACTED);
    expect(structured.normal.title).toBe("Safe title");

    const audit = buildRedactedSubmissionAuditEntry("harassment", "rep-99", "created");
    expect(audit).toEqual({
      kind: "harassment",
      label: "Harassment report #rep-99",
      action: "created",
    });
  });
});
