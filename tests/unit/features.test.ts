import { describe, expect, it } from "vitest";
import {
  assertFeatureEnabled,
  FeatureDisabledError,
  getAdminFeatureForPath,
  getFeatureForPermissionKey,
  getPublicFeatureForPath,
  isPublicFeaturePathEnabled,
} from "@/platform/features";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

describe("association feature routing", () => {
  it("maps public app routes to owning features", () => {
    expect(getPublicFeatureForPath("/events/foo")).toBe("events");
    expect(getPublicFeatureForPath("/news/author/alice")).toBe("news");
    expect(getPublicFeatureForPath("/archive/documents/a")).toBe("archive");
    expect(getPublicFeatureForPath("/archive/exams/a/upload")).toBe("exambank");
    expect(getPublicFeatureForPath("/booking/mine")).toBe("booking");
    expect(getPublicFeatureForPath("/pages/contact")).toBe("pages");
    expect(getPublicFeatureForPath("/forms")).toBe("feedback");
    expect(getPublicFeatureForPath("/social/harassment")).toBe("harassment");
    expect(getPublicFeatureForPath("/registration-terms")).toBe("registrationTerms");
    expect(getPublicFeatureForPath("/signup")).toBe("membersSignup");
    expect(getPublicFeatureForPath("/april")).toBe("aprilFools");
    expect(getPublicFeatureForPath("/lucia")).toBe("lucia");
    expect(getPublicFeatureForPath("/lucia/candidates")).toBe("lucia");
    expect(getPublicFeatureForPath("/archive")).toBeNull();
    expect(getPublicFeatureForPath("/admin/events")).toBeNull();
  });

  it("maps admin app routes to owning features", () => {
    expect(getAdminFeatureForPath("/admin/events/one")).toBe("events");
    expect(getAdminFeatureForPath("/admin/news/123")).toBe("news");
    expect(getAdminFeatureForPath("/admin/ads/new")).toBe("ads");
    expect(getAdminFeatureForPath("/admin/navigation")).toBe("navigation");
    expect(getAdminFeatureForPath("/admin/feature-disabled")).toBeNull();
    expect(getAdminFeatureForPath("/admin/settings/groups")).toBeNull();
  });

  it("maps feature permissions to their owning feature", () => {
    expect(getFeatureForPermissionKey("news.post.view")).toBe("news");
    expect(getFeatureForPermissionKey("pages.navigation.view")).toBe("navigation");
    expect(getFeatureForPermissionKey("pages.page.view")).toBe("pages");
    expect(getFeatureForPermissionKey("ads.banner.view")).toBe("ads");
    expect(getFeatureForPermissionKey("members.member.view")).toBeNull();
    expect(getFeatureForPermissionKey("system.group.manage")).toBeNull();
  });

  it("keeps disabled public feature routes unavailable", () => {
    const association = {
      features: { ...ASSOCIATIONS.date.features, booking: false },
    };
    expect(isPublicFeaturePathEnabled(association, "/booking/mine")).toBe(false);
    expect(isPublicFeaturePathEnabled(association, "/lucia")).toBe(false);
    expect(isPublicFeaturePathEnabled(association, "/april")).toBe(false);
    expect(isPublicFeaturePathEnabled(association, "/events")).toBe(true);
    expect(isPublicFeaturePathEnabled(association, "/archive")).toBe(true);

    const noArchiveHub = {
      features: {
        ...ASSOCIATIONS.date.features,
        archive: false,
        exambank: false,
        gallery: false,
      },
    };
    expect(isPublicFeaturePathEnabled(noArchiveHub, "/archive")).toBe(false);
    expect(isPublicFeaturePathEnabled(ASSOCIATIONS.kk, "/lucia")).toBe(true);
    expect(isPublicFeaturePathEnabled(ASSOCIATIONS.kk, "/april")).toBe(true);
  });

  it("throws a 404 feature-disabled error for disabled associations", () => {
    const association = {
      features: { ...ASSOCIATIONS.date.features, news: false },
    };
    expect(() => assertFeatureEnabled(association, "news")).toThrow(FeatureDisabledError);
    expect(() => assertFeatureEnabled(association, "events")).not.toThrow();
  });
});
