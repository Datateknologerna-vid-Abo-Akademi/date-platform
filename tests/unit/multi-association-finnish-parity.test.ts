import { defaultAssociationConfig } from "@associations/index";
import {
  AssociationConfigSchema,
  resolveAssociationAddressLine1,
  resolveAssociationFullName,
  resolveHeroAboutParagraphs,
  resolveHomepageVisibility,
} from "@associations/schema";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { detectSeasonalTheme } from "@/components/events/SeasonalEventShell";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { canAdminManageMemberType } from "@/features/members/validation";
import {
  type AuthActor,
  canActorAccessMemberByScope,
  getAllExceptMembersPermissionKeys,
  getRestrictedMembershipTypeName,
  LIFETIME_MEMBERSHIP_TYPE_NAME,
  type PermissionKey,
} from "@/platform/permissions";
import {
  getRegistrationTermsContent,
  REGISTRATION_TERMS_CONTENT,
} from "@/routes/registration-terms";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import { TEST_ASSOCIATIONS } from "../fixtures/associations";

describe("Multi-association and Finnish localization parity (Issue #96)", () => {
  describe("Homepage About Finnish localization and /registration-terms", () => {
    it("parses hero.aboutFi with empty array default and resolves per-locale fallbacks", () => {
      const legacyParsed = AssociationConfigSchema.parse({
        ...defaultAssociationConfig,
        hero: {
          title: "Legacy Assoc",
          aboutSv: ["Svensk text"],
          aboutEn: ["English text"],
        },
      });
      expect(legacyParsed.hero?.aboutFi).toEqual([]);
      expect(resolveHeroAboutParagraphs(legacyParsed.hero, "sv")).toEqual(["Svensk text"]);
      expect(resolveHeroAboutParagraphs(legacyParsed.hero, "en")).toEqual(["English text"]);
      // Falls back to Swedish when Finnish about paragraphs are empty
      expect(resolveHeroAboutParagraphs(legacyParsed.hero, "fi")).toEqual(["Svensk text"]);

      const trilingual = AssociationConfigSchema.parse({
        ...defaultAssociationConfig,
        hero: {
          title: "Pulterit",
          aboutSv: ["Geologförening i Åbo."],
          aboutEn: ["Geology student association in Turku."],
          aboutFi: ["Turun yliopiston geologian opiskelijoiden ainejärjestö."],
        },
      });
      expect(resolveHeroAboutParagraphs(trilingual.hero, "fi")).toEqual([
        "Turun yliopiston geologian opiskelijoiden ainejärjestö.",
      ]);
      expect(resolveHeroAboutParagraphs(trilingual.hero, "en")).toEqual([
        "Geology student association in Turku.",
      ]);
      expect(resolveHeroAboutParagraphs(trilingual.hero, "sv")).toEqual(["Geologförening i Åbo."]);

      // Finnish-only about paragraphs still keep the homepage about section visible
      const finnishOnly = AssociationConfigSchema.parse({
        ...defaultAssociationConfig,
        hero: {
          title: "Pulterit",
          aboutSv: [],
          aboutEn: [],
          aboutFi: ["Vain suomeksi."],
        },
      });
      expect(resolveHomepageVisibility(finnishOnly).showAbout).toBe(true);
      expect(resolveHeroAboutParagraphs(finnishOnly.hero, "fi")).toEqual(["Vain suomeksi."]);
    });

    it("provides natural Finnish content on /registration-terms alongside sv and en", () => {
      const fi = getRegistrationTermsContent("fi");
      const sv = getRegistrationTermsContent("sv");
      const en = getRegistrationTermsContent("en");

      expect(fi.title).toBe("Tapahtumien ilmoittautumisehdot");
      expect(fi.back).toBe("Takaisin");
      expect(fi.html).toContain("Varasijat ja sijaiset");
      expect(fi.html).toContain("klo 12.00");
      expect(fi.html).toContain("90 minuuttia");

      expect(sv.title).toBe("Anmälningsvillkor gällande evenemang");
      expect(en.title).toBe("Event registration terms");

      for (const entry of Object.values(REGISTRATION_TERMS_CONTENT)) {
        expect(entry.title).not.toMatch(/[\u2013\u2014]/);
        expect(entry.back).not.toMatch(/[\u2013\u2014]/);
        expect(entry.html).not.toMatch(/[\u2013\u2014]/);
      }
    });
  });

  describe("Localized footer overrides (Pulterit parity)", () => {
    it("resolves fullNameByLocale and address.line1ByLocale with backwards-compatible fallbacks", () => {
      const pulterit = AssociationConfigSchema.parse({
        ...TEST_ASSOCIATIONS.pulterit,
        fullName: "Pulterit ry",
        fullNameByLocale: {
          sv: "Pulterit rf",
        },
        address: {
          line1: "Geotalo / Geohuset / Geohouse",
          line1ByLocale: {
            sv: "Geohuset",
            fi: "Geotalo",
            en: "Geohouse",
          },
          line2: "Akatemiankatu 1",
          postalCode: "20500 Turku",
        },
        branding: {
          ...TEST_ASSOCIATIONS.pulterit.branding,
          footerLogoUrl: "/branding/pulterit-white.svg",
          partnerBadge: {
            label: "Geohouse",
            href: "https://geohouse.fi/",
            imageUrl: "/branding/geohouse.png",
          },
        },
      });

      expect(resolveAssociationFullName(pulterit, "sv")).toBe("Pulterit rf");
      expect(resolveAssociationFullName(pulterit, "fi")).toBe("Pulterit ry");
      expect(resolveAssociationFullName(pulterit, "en")).toBe("Pulterit ry");

      expect(resolveAssociationAddressLine1(pulterit.address, "sv")).toBe("Geohuset");
      expect(resolveAssociationAddressLine1(pulterit.address, "fi")).toBe("Geotalo");
      expect(resolveAssociationAddressLine1(pulterit.address, "en")).toBe("Geohouse");

      const svHtml = renderToStaticMarkup(
        createElement(SiteFooter, { association: pulterit, locale: "sv", year: 2026 }),
      );
      expect(svHtml).toContain("Pulterit rf");
      expect(svHtml).toContain("Geohuset");
      expect(svHtml).not.toContain("Geotalo");

      const fiHtml = renderToStaticMarkup(
        createElement(SiteFooter, { association: pulterit, locale: "fi", year: 2026 }),
      );
      expect(fiHtml).toContain("Pulterit ry");
      expect(fiHtml).toContain("Geotalo");
      expect(fiHtml).not.toContain("Geohuset");

      const enHtml = renderToStaticMarkup(
        createElement(SiteFooter, { association: pulterit, locale: "en", year: 2026 }),
      );
      expect(enHtml).toContain("Pulterit ry");
      expect(enHtml).toContain("Geohouse");
      expect(enHtml).not.toContain("Geotalo");

      // Backwards compatibility: configs without localized overrides keep fullName and address.line1
      expect(resolveAssociationFullName(defaultAssociationConfig, "sv")).toBe(
        defaultAssociationConfig.fullName,
      );
      expect(resolveAssociationFullName(defaultAssociationConfig, "fi")).toBe(
        defaultAssociationConfig.fullName,
      );
      expect(resolveAssociationAddressLine1(defaultAssociationConfig.address, "fi")).toBe(
        defaultAssociationConfig.address?.line1,
      );
    });
  });

  describe("Config-driven restricted lifetime membership type name", () => {
    const lifetimeScopedActor: AuthActor = {
      id: "scoped-admin",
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
      archiveAccessEligible: true,
      twoFactorVerified: true,
    };

    it("defaults to Evig SF:are when restrictedMembershipTypeName is unset", () => {
      expect(getRestrictedMembershipTypeName(undefined)).toBe(LIFETIME_MEMBERSHIP_TYPE_NAME);
      expect(getRestrictedMembershipTypeName(defaultAssociationConfig)).toBe("Evig SF:are");
      expect(canActorAccessMemberByScope(lifetimeScopedActor, "Evig SF:are")).toBe(true);
      expect(canActorAccessMemberByScope(lifetimeScopedActor, "Ordinarie medlem")).toBe(false);
    });

    it("honors a per-association restrictedMembershipTypeName override (e.g. HF)", () => {
      const hfWithCustomLifetime = AssociationConfigSchema.parse({
        ...TEST_ASSOCIATIONS.hf,
        restrictedMembershipTypeName: "Evig HF:are",
      });
      const restrictedType = getRestrictedMembershipTypeName(hfWithCustomLifetime);
      expect(restrictedType).toBe("Evig HF:are");

      expect(canActorAccessMemberByScope(lifetimeScopedActor, "Evig HF:are", restrictedType)).toBe(
        true,
      );
      expect(canActorAccessMemberByScope(lifetimeScopedActor, "Evig SF:are", restrictedType)).toBe(
        false,
      );
      expect(canAdminManageMemberType(lifetimeScopedActor, "Evig HF:are", restrictedType)).toBe(
        true,
      );
      expect(canAdminManageMemberType(lifetimeScopedActor, "Evig SF:are", restrictedType)).toBe(
        false,
      );
    });
  });

  describe("Seasonal event legacy title/slug detection and Django template migration", () => {
    it("matches all legacy EVENT_TEMPLATES_BY_TITLE and EVENT_TEMPLATES_BY_SLUG entries", () => {
      // Legacy EVENT_TEMPLATES_BY_TITLE entries from date-website/events/views.py
      expect(detectSeasonalTheme("custom-slug", undefined, null, "årsfest")).toBe("arsfest");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "Årsfest 2026")).toBe("arsfest");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "årsfest gäster")).toBe("arsfest");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "Årsfest gäster")).toBe("arsfest");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "Biologica VII")).toBe("arsfest");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "100 baal")).toBe("kk100");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "100 Baal")).toBe("kk100");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "baal")).toBe("baal");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "tomtejakt")).toBe("tomtejakt");
      expect(detectSeasonalTheme("custom-slug", undefined, null, "wappmiddag")).toBe("wappmiddag");

      // Legacy EVENT_TEMPLATES_BY_SLUG entries from date-website/events/views.py
      expect(detectSeasonalTheme("baal", undefined, null, "Ball")).toBe("baal");
      expect(detectSeasonalTheme("tomtejakt", undefined, null, "Hunt")).toBe("tomtejakt");
      expect(detectSeasonalTheme("wappmiddag", undefined, null, "Dinner")).toBe("wappmiddag");
      expect(detectSeasonalTheme("arsfest", undefined, null, "Gala")).toBe("arsfest");
      expect(detectSeasonalTheme("arsfest_stipendiater", undefined, null, "Stipendiater")).toBe(
        "arsfest",
      );
      expect(detectSeasonalTheme("arsfest26", undefined, null, "Gala 26")).toBe("arsfest");

      // False positives still stay default
      expect(detectSeasonalTheme("infor-arsfesten", undefined, null, "Inför årsfesten")).toBe(
        "default",
      );
      expect(detectSeasonalTheme("fotbaal-cup", undefined, null, "Fotbaal turnering")).toBe(
        "default",
      );
    });

    it("preserves event.template when migrating legacy Django dumps to D1 SQL", () => {
      const report = mapDjangoDumpToD1Sql(
        [
          {
            model: "events.event",
            pk: 101,
            fields: {
              slug: "gala-2026",
              title: "Årsfest gäster",
              template: "events/arsfest.html",
            },
          },
          {
            model: "events.event",
            pk: 102,
            fields: {
              slug: "kk-100",
              title: "100 baal",
              template: "events/kk100_detail.html",
            },
          },
          {
            model: "events.event",
            pk: 103,
            fields: {
              slug: "arsfest_stipendiater",
              title: "Stipendiater",
              template: "   ",
            },
          },
        ],
        "date",
        1_760_000_000_000,
      );

      const eventSql = report.statements
        .filter((stmt) => stmt.table === "events")
        .map((stmt) => stmt.sql);
      expect(eventSql).toHaveLength(3);
      expect(eventSql[0]).toContain("'events/arsfest.html'");
      expect(eventSql[1]).toContain("'events/kk100_detail.html'");
      expect(eventSql[2]).not.toContain("'   '");
    });
  });
});
