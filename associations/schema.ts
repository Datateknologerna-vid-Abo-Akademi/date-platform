import { z } from "zod";
import {
  type AssociationHomepage,
  AssociationHomepageSchema,
  type HomepageSectionPlacement,
  resolveHomepageConfig,
} from "./homepage-templates.ts";

export * from "./homepage-templates.ts";

export const SupportedLocaleSchema = z.enum(["sv", "en", "fi"]);
export type SupportedLocale = z.infer<typeof SupportedLocaleSchema>;

export const AssociationIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "Association id must be a lowercase alphanumeric slug");
export type AssociationId = z.infer<typeof AssociationIdSchema>;

export const SeedStaffGroupPresetSchema = z.enum([
  "all",
  "all-except-members",
  "gallery",
  "vote-counter",
  "lifetime-members",
]);
export type SeedStaffGroupPreset = z.infer<typeof SeedStaffGroupPresetSchema>;

export const SeedStaffGroupSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  isSystem: z.boolean().default(true),
  permissionPreset: SeedStaffGroupPresetSchema,
});
export type SeedStaffGroupConfig = z.infer<typeof SeedStaffGroupSchema>;

export const HeroVariantSchema = z.enum([
  "standard",
  "classic-emblem",
  "crest",
  "botanical-crest",
  "centered-crest",
  "editorial-badge",
  "gradient-emblem",
  "minimal-pattern",
]);
export type HeroVariant = z.infer<typeof HeroVariantSchema>;

export const HeroAnimationSchema = z.enum(["none", "hf-trace", "sf-trace"]);
export type HeroAnimation = z.infer<typeof HeroAnimationSchema>;

export const ArsfestPaletteSchema = z.enum(["default", "forest-gold", "emerald", "crimson"]);
export type ArsfestPaletteVariant = z.infer<typeof ArsfestPaletteSchema>;

export const PermissionProfileSchema = z.enum([
  "freshman",
  "ordinary",
  "supporting",
  "senior",
  "non_voting",
]);
export type PermissionProfile = z.infer<typeof PermissionProfileSchema>;

export const AssociationFeaturesSchema = z.object({
  news: z.boolean().default(true),
  events: z.boolean().default(true),
  registrationTerms: z.boolean().default(false),
  polls: z.boolean().default(true),
  pages: z.boolean().default(true),
  /** Site header navigation items and their admin app. */
  navigation: z.boolean().default(true),
  /** Homepage sponsor banners and their admin app. */
  ads: z.boolean().default(true),
  gallery: z.boolean().default(true),
  exambank: z.boolean().default(true),
  archive: z.boolean().default(true),
  publications: z.boolean().default(true),
  billing: z.boolean().default(true),
  booking: z.boolean().default(false),
  expenses: z.boolean().default(false),
  alumni: z.boolean().default(false),
  attendance: z.boolean().default(false),
  ctf: z.boolean().default(false),
  klotterplanket: z.boolean().default(false),
  lucia: z.boolean().default(false),
  harassment: z.boolean().default(true),
  feedback: z.boolean().default(true),
  functionaries: z.boolean().default(true),
  /** Instagram embeds app. Off unless the association uses Instagram posts. */
  instagram: z.boolean().default(false),
  lunchWidget: z.boolean().default(false),
  membersSignup: z.boolean().default(true),
  titleShine: z.boolean().default(false),
  /** Enable April Fools homepage takeover & `/april` route. */
  aprilFools: z.boolean().default(false),
  /** Apply static page background images to `document.body` instead of only the page card. */
  staticPageBodyBackground: z.boolean().default(false),
  archiveRequiresEligibility: z.boolean().default(false),
  functionariesAnonymousFilters: z.boolean().default(false),
});

export type AssociationFeatures = z.infer<typeof AssociationFeaturesSchema>;

export const AssociationPaletteSchema = z.object({
  primary: z.string(),
  primaryLight: z.string(),
  primaryMid: z.string().optional(),
  primaryLighter: z.string().optional(),
  primaryTransparent: z.string().optional(),
  primaryTransparenter: z.string().optional(),
  primaryForeground: z.string(),
  canvasBg: z.string().optional(),
  canvasForeground: z.string().optional(),
  isLightCanvas: z.boolean().default(false),
  isDarkSurface: z.boolean().default(false),
  accent: z.string(),
  accentForeground: z.string(),
  link: z.string(),
  linkHover: z.string(),
  surfaceLink: z.string().optional(),
  surfaceLinkHover: z.string().optional(),
  surface: z.string().default("#ffffff"),
  surfaceForeground: z.string().optional(),
  surfaceMuted: z.string().default("#f4f4f5"),
  surfaceMutedForeground: z.string().optional(),
  surfaceBorder: z.string().optional(),
  cardBg: z.string().optional(),
  cardForeground: z.string().optional(),
  inputBg: z.string().optional(),
  buttonBg: z.string().optional(),
  buttonFg: z.string().optional(),
  newsGradientFrom: z.string().optional(),
  newsGradientTo: z.string().optional(),
  eventCardBorder: z.string().optional(),
  eventCardLink: z.string().optional(),
  eventCardLinkHover: z.string().optional(),
  adminAccent: z.string().optional(),
  adminAccentHover: z.string().optional(),
  adminAccentForeground: z.string().optional(),
});

export const AssociationBrandingSchema = z.object({
  headerLogoUrl: z.string().optional(),
  headerLogoText: z.string().optional(),
  headerLogoRounded: z.boolean().default(false),
  invertHeaderLogo: z.boolean().default(false),
  footerLogoUrl: z.string().optional(),
  invertFooterLogo: z.boolean().default(false),
  faviconUrl: z.string().optional(),
  partnerBadge: z
    .object({
      label: z.string(),
      href: z.string(),
      imageUrl: z.string(),
    })
    .optional(),
  /** Optional full-page background image applied on `/members/functionaries`. */
  functionariesBackgroundUrl: z.string().optional(),
  /** Optional category-specific banner badges rendered on news listings/articles. */
  newsCategoryBadges: z
    .array(
      z.object({
        categoryName: z.string(),
        imageUrl: z.string(),
        alt: z.string(),
      }),
    )
    .default([]),
  showDateCredit: z.boolean().default(false),
  /** Optional small mark shown under the platform credit footer when `showDateCredit` is enabled. */
  creditBadgeUrl: z.string().optional(),
  /** Optional hero image displayed on `/lucia` when `features.lucia` is enabled. */
  luciaImageUrl: z.string().optional(),
  /** Optional seasonal event theme assets (annual ball crest, spring gala balloons). */
  seasonalAssets: z
    .object({
      arsfestLogoUrl: z.string().optional(),
      arsfestLogoAlt: z.string().optional(),
      arsfestLargeLogo: z.boolean().default(false),
      wappBalloonUrl: z.string().optional(),
    })
    .optional(),
  /** Palette preset for the annual ball (`events/arsfest.html`) seasonal shell. */
  arsfestPalette: ArsfestPaletteSchema.default("default"),
});

export const AssociationTypographySchema = z.object({
  bodyFont: z.string().default("'Josefin Sans', system-ui, sans-serif"),
  headingFont: z.string().default("'Josefin Sans', system-ui, sans-serif"),
  heroDisplayFont: z.string().default("'Josefin Sans', system-ui, sans-serif"),
  headerLogoFont: z.string().optional(),
  googleFontsUrl: z
    .string()
    .default(
      "https://fonts.googleapis.com/css2?family=Josefin+Sans:ital,wght@0,300;0,400;0,600;0,700;1,400&family=Chakra+Petch:wght@500;600&display=swap",
    ),
});

export const AssociationHeroSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  variant: HeroVariantSchema.default("standard"),
  animation: HeroAnimationSchema.default("none"),
  /** Filename inside the association's external assets directory, embedded as `svgMarkup` at deploy/dev load time. */
  svgFile: z.string().optional(),
  /** Inline SVG artwork injected at deploy/dev load time (or provided directly). */
  svgMarkup: z.string().optional(),
  /** Fallback image URL when inline SVG artwork is not configured. */
  logoUrl: z.string().optional(),
  /** Accessible alt label for the hero emblem. */
  logoAlt: z.string().optional(),
  aboutSv: z.array(z.string()).default([]),
  aboutEn: z.array(z.string()).default([]),
});

export const MemberSignupConfigSchema = z.object({
  /** Omit phone, street address, postal code, and country from public signup (e.g. SF). */
  omitAddressFields: z.boolean().default(false),
  /** Label used for the city/hometown field ("Stad" or "Hemort"). */
  cityLabel: z.string().default("Stad"),
  /** Label used for the archive eligibility flag ("Arkivbehörighet" or "Gulispass"). */
  archiveEligibilityLabel: z.string().default("Arkivbehörighet"),
});

export const DEFAULT_HEADER_ACTIONS = {
  login: true,
  profile: true,
  pageAdminEdit: true,
  admin: true,
  logout: true,
} as const;

export const HeaderActionsSchema = z.object({
  /** Sign-in button shown in the navbar when signed out. */
  login: z.boolean().default(true),
  /** Member profile link shown in the navbar when signed in. */
  profile: z.boolean().default(true),
  /** Contextual admin edit/manage shortcut shown to staff on editable public pages. */
  pageAdminEdit: z.boolean().default(true),
  /** Admin panel shortcut shown in the navbar when signed in as staff. */
  admin: z.boolean().default(true),
  /** Sign-out button shown in the navbar when signed in. */
  logout: z.boolean().default(true),
});
export type HeaderActions = z.infer<typeof HeaderActionsSchema>;

export interface AssociationHeader {
  /**
   * Master switch for the navbar account and staff action buttons (login, profile,
   * pageAdminEdit, admin, logout). Set to `false` to opt out of all of them
   * (legacy header parity). The language switcher is controlled separately by
   * whether the association has more than one active locale.
   */
  showActions: boolean;
  /** Per-button opt-out toggles for the navbar account and staff action buttons. */
  actions: HeaderActions;
}

const AssociationHeaderInputSchema = z.object({
  showActions: z.boolean().optional(),
  actions: HeaderActionsSchema.partial().optional(),
});
export type AssociationHeaderInput = z.input<typeof AssociationHeaderInputSchema>;

/**
 * Resolves partial `header` overrides merged with opt-out defaults (all account
 * and staff action buttons enabled by default).
 */
export function resolveHeaderConfig(input: AssociationHeaderInput = {}): AssociationHeader {
  return {
    showActions: input.showActions ?? true,
    actions: {
      ...DEFAULT_HEADER_ACTIONS,
      ...(input.actions ?? {}),
    },
  };
}

export const AssociationHeaderSchema = AssociationHeaderInputSchema.transform(
  (input): AssociationHeader => resolveHeaderConfig(input),
);

export const EventTemplateOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});

export const EqualityPlanConfigSchema = z.object({
  rawUrl: z.string().url(),
  sourceUrl: z.string().url(),
  title: z.string().default("Jämlikhetsplan"),
});

export const ExpensePdfTextSchema = z.object({
  title: z.string().optional(),
  recipient: z.string().optional(),
  description: z.string().optional(),
  amount: z.string().optional(),
  payment: z.string().optional(),
  cash: z.string().optional(),
  bank: z.string().optional(),
  decisionDate: z.string().optional(),
  signature: z.string().optional(),
  date: z.string().optional(),
});
export type ExpensePdfTextOverrides = z.infer<typeof ExpensePdfTextSchema>;

export const ExpensePdfConfigSchema = z.object({
  /** Association-specific mark drawn in the reimbursement PDF header. */
  formLogoUrl: z.string().optional(),
  /** Filename inside the association's external assets directory, embedded as base64 at deploy/dev load time. */
  formLogoFile: z.string().optional(),
  /** Base64-encoded PNG/JPEG mark embedded at deploy/dev load time so PDF generation works with zero network fetches. */
  formLogoBase64: z.string().optional(),
  formLogoMimeType: z.enum(["image/png", "image/jpeg"]).optional(),
  formLogoVisibleBounds: z
    .object({
      left: z.number(),
      top: z.number(),
      right: z.number(),
      bottom: z.number(),
    })
    .optional(),
  /** Optional wording overrides for the printed reimbursement form labels. */
  text: ExpensePdfTextSchema.optional(),
});
export type ExpensePdfConfig = z.infer<typeof ExpensePdfConfigSchema>;

export const AssociationConfigSchema = z.object({
  id: AssociationIdSchema,
  name: z.string(),
  fullName: z.string(),
  shortName: z.string(),
  siteUrl: z.string().url(),
  email: z.string().email(),
  address: z.object({
    line1: z.string(),
    line2: z.string().optional(),
    postalCode: z.string(),
    officeHours: z.string().optional(),
  }),
  defaultLocale: SupportedLocaleSchema.default("sv"),
  locales: z.array(SupportedLocaleSchema).min(1),
  staffGroups: z.array(z.string()).min(1),
  /** Optional explicit system staff group definitions for `permissions:sync`. Defaults to standard admin/styrelse/fotograf/rösträknare. */
  seedStaffGroups: z.array(SeedStaffGroupSchema).optional(),
  /** Association-owned policy: require staff to enroll a second factor before using admin or agent access. */
  requireStaffMfa: z.boolean().default(false),
  /**
   * Association-owned strict session MFA policy: when enabled together with `requireStaffMfa`,
   * admin access requires the current session itself to have verified MFA (TOTP/backup code
   * or WebAuthn passkey) rather than password-only or unchallenged social OAuth. Defaults to
   * false so associations can opt in without unexpectedly adding friction for admins.
   */
  requireStaffMfaVerifiedSession: z.boolean().default(false),
  membershipTypes: z
    .array(
      z.object({
        name: z.string(),
        permissionProfile: PermissionProfileSchema,
        isDefaultForSignup: z.boolean().default(false),
      }),
    )
    .optional(),
  alumni: z
    .object({
      name: z.string(),
      shortName: z.string(),
      email: z.string().email(),
      feeEur: z.number().nonnegative().optional(),
      paymentRecipient: z.string().optional(),
      iban: z.string().optional(),
      bic: z.string().optional(),
    })
    .optional(),
  billing: z
    .object({
      recipient: z.string().optional(),
      iban: z.string().optional(),
      bic: z.string().optional(),
    })
    .optional(),
  lunch: z
    .object({
      lat: z.number(),
      lng: z.number(),
      count: z.number().int().positive().default(5),
      accent: z.string().optional(),
      includeRestaurants: z
        .array(z.union([z.number().int().positive(), z.string().trim().min(1)]))
        .max(20)
        .optional(),
      excludeRestaurants: z
        .array(z.union([z.number().int().positive(), z.string().trim().min(1)]))
        .max(20)
        .optional(),
    })
    .optional(),
  socialLinks: z
    .array(
      z.object({
        platform: z.enum([
          "facebook",
          "instagram",
          "linkedin",
          "github",
          "tiktok",
          "x",
          "linktree",
        ]),
        url: z.string().url(),
      }),
    )
    .default([]),
  palette: AssociationPaletteSchema,
  branding: AssociationBrandingSchema.default({
    headerLogoRounded: false,
    invertHeaderLogo: false,
    invertFooterLogo: false,
    newsCategoryBadges: [],
    showDateCredit: false,
    arsfestPalette: "default",
  }),
  typography: AssociationTypographySchema.default({
    bodyFont: "'Josefin Sans', system-ui, sans-serif",
    headingFont: "'Josefin Sans', system-ui, sans-serif",
    heroDisplayFont: "'Josefin Sans', system-ui, sans-serif",
    googleFontsUrl:
      "https://fonts.googleapis.com/css2?family=Josefin+Sans:ital,wght@0,300;0,400;0,600;1,400&family=Chakra+Petch:wght@400;600&display=swap",
  }),
  hero: AssociationHeroSchema.optional(),
  homepage: AssociationHomepageSchema.default((): AssociationHomepage => resolveHomepageConfig()),
  /** Per-association opt-out controls for public navbar account and staff action buttons. */
  header: AssociationHeaderSchema.default((): AssociationHeader => resolveHeaderConfig()),
  /** Per-association public signup field/label customization. */
  memberSignup: MemberSignupConfigSchema.default({
    omitAddressFields: false,
    cityLabel: "Stad",
    archiveEligibilityLabel: "Arkivbehörighet",
  }),
  /** Seasonal/gala event detail templates selectable in event admin. */
  eventTemplates: z
    .array(EventTemplateOptionSchema)
    .default([{ value: "events/arsfest.html", label: "Årsfest" }]),
  /** Optional hosted equality plan markdown document (e.g. GitHub raw + source links). */
  equalityPlan: EqualityPlanConfigSchema.optional(),
  /** Copy variant used on the public harassment reporting page. */
  harassmentCopyVariant: z.enum(["default", "impuls"]).default("default"),
  /** Optional printed reimbursement form customization (header mark and Swedish/Finnish labels). */
  expensesPdf: ExpensePdfConfigSchema.optional(),
  features: AssociationFeaturesSchema,
});

export type AssociationConfig = z.infer<typeof AssociationConfigSchema>;

export interface ResolvedHeaderVisibility {
  showLogin: boolean;
  showProfile: boolean;
  showPageAdminEdit: boolean;
  showAdmin: boolean;
  showLogout: boolean;
}

/**
 * Resolves effective public navbar action button visibility from `association.header`.
 * Shared by the root server loader, `resolvePublicPageAdminTarget`, `SiteHeader`,
 * and `MobileDrawer`.
 */
export function resolveHeaderVisibility(
  association: Pick<AssociationConfig, "header">,
): ResolvedHeaderVisibility {
  const { showActions, actions } = association.header;
  return {
    showLogin: showActions && actions.login,
    showProfile: showActions && actions.profile,
    showPageAdminEdit: showActions && actions.pageAdminEdit,
    showAdmin: showActions && actions.admin,
    showLogout: showActions && actions.logout,
  };
}

export interface ResolvedHomepageVisibility {
  showHero: boolean;
  showAbout: boolean;
  showNews: boolean;
  showSidebar: boolean;
  showEvents: boolean;
  showCalendar: boolean;
  showBookings: boolean;
  partnersPlacement: HomepageSectionPlacement;
  instagramPlacement: HomepageSectionPlacement;
  lunchPlacement: HomepageSectionPlacement;
  extrasPlacement: HomepageSectionPlacement;
}

/**
 * Resolves effective homepage section visibility by combining association feature flags
 * with `homepage.sections` and section placement settings. Shared by both the homepage
 * server loader (to skip unused D1 queries) and homepage layout components.
 */
export function resolveHomepageVisibility(
  association: AssociationConfig,
): ResolvedHomepageVisibility {
  const { features, homepage, hero } = association;
  const { sections } = homepage;

  const showHero = sections.hero;
  const showAbout =
    sections.about && ((hero?.aboutSv.length ?? 0) > 0 || (hero?.aboutEn.length ?? 0) > 0);
  const showNews = features.news && sections.news;
  const showEvents = features.events && sections.sidebar && sections.events;
  const showCalendar = showEvents && sections.calendar;
  const showBookings = features.booking && sections.sidebar && sections.bookings;

  const partnersPlacement: HomepageSectionPlacement =
    !features.ads || homepage.partners.placement === "none"
      ? "none"
      : homepage.partners.placement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.partners.placement;

  const instagramPlacement: HomepageSectionPlacement =
    !features.instagram || homepage.instagram.placement === "none"
      ? "none"
      : homepage.instagram.placement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.instagram.placement;

  const lunchPlacement: HomepageSectionPlacement =
    !features.lunchWidget || homepage.lunchPlacement === "none"
      ? "none"
      : homepage.lunchPlacement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.lunchPlacement;

  const extrasPlacement: HomepageSectionPlacement =
    homepage.extrasPlacement === "none"
      ? "none"
      : homepage.extrasPlacement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.extrasPlacement;

  const showSidebar =
    sections.sidebar &&
    (showEvents ||
      showBookings ||
      lunchPlacement === "sidebar" ||
      extrasPlacement === "sidebar" ||
      partnersPlacement === "sidebar" ||
      instagramPlacement === "sidebar");

  return {
    showHero,
    showAbout,
    showNews,
    showSidebar,
    showEvents,
    showCalendar,
    showBookings,
    partnersPlacement,
    instagramPlacement,
    lunchPlacement,
    extrasPlacement,
  };
}
