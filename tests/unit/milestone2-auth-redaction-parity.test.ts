import { describe, expect, it } from "vitest";
import {
  canAdminManageMemberType,
  getAssociationSignupConfig,
  UsernameSchema,
} from "@/features/members/validation";
import {
  type AuthActor,
  canAccessAdmin,
  canAccessArchive,
  getAllExceptMembersPermissionKeys,
  hasPermission,
  type PermissionKey,
} from "@/platform/permissions";
import { TEST_ASSOCIATIONS } from "../fixtures/associations";

const { hf: hfConfig, pulterit: pulteritConfig, sf: sfConfig } = TEST_ASSOCIATIONS;

describe("Milestone 2 parity (HF/SF member rules and username validation)", () => {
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

  it("validates Django ASCII usernames", () => {
    expect(UsernameSchema.safeParse("ada.lovelace_99").success).toBe(true);
    expect(UsernameSchema.safeParse("åäö-user").success).toBe(false);
    expect(UsernameSchema.safeParse("a").success).toBe(false);
  });
});
