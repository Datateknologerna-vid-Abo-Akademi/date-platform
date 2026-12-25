import { defaultAssociationConfig } from "@associations/index";
import { AssociationConfigSchema, resolveHeaderVisibility } from "@associations/schema";
import { describe, expect, it } from "vitest";
import {
  resolveHeaderBrandAriaLabel,
  resolveHeaderControlVisibility,
  resolveHoverMenuTriggerClick,
} from "@/components/layout/site-chrome-helpers";

describe("Association header button opt-out configuration", () => {
  it("enables all navbar account/staff buttons by default when header is omitted", () => {
    const parsed = AssociationConfigSchema.parse({
      ...defaultAssociationConfig,
      header: undefined,
    });

    expect(parsed.header).toEqual({
      showActions: true,
      actions: {
        login: true,
        profile: true,
        pageAdminEdit: true,
        admin: true,
        logout: true,
      },
    });

    expect(resolveHeaderVisibility(parsed)).toEqual({
      showLogin: true,
      showProfile: true,
      showPageAdminEdit: true,
      showAdmin: true,
      showLogout: true,
    });
  });

  it("supports opting out of individual navbar buttons via partial header.actions overrides", () => {
    const parsed = AssociationConfigSchema.parse({
      ...defaultAssociationConfig,
      header: {
        actions: {
          login: false,
          pageAdminEdit: false,
        },
      },
    });

    expect(resolveHeaderVisibility(parsed)).toEqual({
      showLogin: false,
      showProfile: true,
      showPageAdminEdit: false,
      showAdmin: true,
      showLogout: true,
    });
  });

  it("supports opting out of all account/staff buttons with header.showActions = false", () => {
    const parsed = AssociationConfigSchema.parse({
      ...defaultAssociationConfig,
      header: {
        showActions: false,
      },
    });

    expect(resolveHeaderVisibility(parsed)).toEqual({
      showLogin: false,
      showProfile: false,
      showPageAdminEdit: false,
      showAdmin: false,
      showLogout: false,
    });
  });

  it("keeps the language switcher driven solely by whether multiple active locales exist", () => {
    const legacyParity = AssociationConfigSchema.parse({
      ...defaultAssociationConfig,
      header: { showActions: false },
    });

    // Multiple locales enabled: language switcher stays visible even when header.showActions is false
    expect(
      resolveHeaderControlVisibility({
        association: legacyParity,
        currentUser: { isStaff: true },
        hasPageAdminTarget: true,
        availableLocalesCount: 2,
        hasNavigation: true,
      }),
    ).toEqual({
      showLogin: false,
      showProfile: false,
      showPageAdminEdit: false,
      showAdmin: false,
      showLogout: false,
      hasVisibleActions: false,
      showLocaleSwitcher: true,
      hasDesktopRightControls: true,
      hasRightControls: true,
    });

    // Single locale: language switcher is hidden and desktop right controls collapse completely
    expect(
      resolveHeaderControlVisibility({
        association: legacyParity,
        currentUser: null,
        hasPageAdminTarget: false,
        availableLocalesCount: 1,
        hasNavigation: true,
      }),
    ).toEqual({
      showLogin: false,
      showProfile: false,
      showPageAdminEdit: false,
      showAdmin: false,
      showLogout: false,
      hasVisibleActions: false,
      showLocaleSwitcher: false,
      hasDesktopRightControls: false,
      hasRightControls: true,
    });

    // Without navigation items or any visible controls, the right-side wrapper collapses entirely
    expect(
      resolveHeaderControlVisibility({
        association: legacyParity,
        currentUser: null,
        hasPageAdminTarget: false,
        availableLocalesCount: 1,
        hasNavigation: false,
      }),
    ).toMatchObject({
      hasVisibleActions: false,
      showLocaleSwitcher: false,
      hasDesktopRightControls: false,
      hasRightControls: false,
    });
  });

  it("resolves partial staff-only navbar configurations accurately across visitor states", () => {
    const staffOnly = AssociationConfigSchema.parse({
      ...defaultAssociationConfig,
      header: {
        actions: {
          login: false,
          profile: false,
          logout: false,
        },
      },
    });

    expect(
      resolveHeaderControlVisibility({
        association: staffOnly,
        currentUser: null,
        hasPageAdminTarget: false,
        availableLocalesCount: 2,
        hasNavigation: true,
      }),
    ).toMatchObject({
      showLogin: false,
      hasVisibleActions: false,
      showLocaleSwitcher: true,
    });

    expect(
      resolveHeaderControlVisibility({
        association: staffOnly,
        currentUser: { isStaff: false },
        hasPageAdminTarget: false,
        availableLocalesCount: 2,
        hasNavigation: true,
      }),
    ).toMatchObject({
      showProfile: false,
      showAdmin: false,
      showLogout: false,
      hasVisibleActions: false,
      showLocaleSwitcher: true,
    });

    expect(
      resolveHeaderControlVisibility({
        association: staffOnly,
        currentUser: { isStaff: true },
        hasPageAdminTarget: true,
        availableLocalesCount: 2,
        hasNavigation: true,
      }),
    ).toMatchObject({
      showProfile: false,
      showPageAdminEdit: true,
      showAdmin: true,
      showLogout: false,
      hasVisibleActions: true,
      showLocaleSwitcher: true,
    });
  });

  it("pins hover-opened menus on first click and closes on deliberate second click", () => {
    // Closed, not hovered (keyboard or mobile tap) -> opens
    expect(resolveHoverMenuTriggerClick(false, false)).toEqual({
      nextOpen: true,
      openedByHover: false,
    });
    // Mouseenter fired in the same tick before React committed open=true -> still opens
    expect(resolveHoverMenuTriggerClick(false, true)).toEqual({
      nextOpen: true,
      openedByHover: false,
    });
    // Mouseenter already committed open=true -> first click pins open instead of collapsing
    expect(resolveHoverMenuTriggerClick(true, true)).toEqual({
      nextOpen: true,
      openedByHover: false,
    });
    // Already open and pinned (or opened by keyboard / mobile tap) -> closes
    expect(resolveHoverMenuTriggerClick(true, false)).toEqual({
      nextOpen: false,
      openedByHover: false,
    });
  });

  it("includes visible text-only brand labels inside the header link aria-label", () => {
    expect(resolveHeaderBrandAriaLabel(defaultAssociationConfig)).toBe(
      "DaTe Platform, Example Student Association",
    );

    expect(
      resolveHeaderBrandAriaLabel({
        ...defaultAssociationConfig,
        branding: {
          ...defaultAssociationConfig.branding,
          headerLogoText: undefined,
        },
      }),
    ).toBe("Example Student Association");

    expect(
      resolveHeaderBrandAriaLabel({
        ...defaultAssociationConfig,
        branding: {
          ...defaultAssociationConfig.branding,
          headerLogoUrl: "/branding/logo.svg",
          headerLogoText: "DaTe Platform",
        },
      }),
    ).toBe("Example Student Association");
  });
});
