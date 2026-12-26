import { z } from "zod";

export const HomepageLayoutVariantSchema = z.enum(["editorial"]);
export type HomepageLayoutVariant = z.infer<typeof HomepageLayoutVariantSchema>;

export const HomepageSectionPlacementSchema = z.enum(["sidebar", "bottom", "none"]);
export type HomepageSectionPlacement = z.infer<typeof HomepageSectionPlacementSchema>;

export const PartnersDisplayStyleSchema = z.enum(["grid", "carousel"]);
export type PartnersDisplayStyle = z.infer<typeof PartnersDisplayStyleSchema>;

export const InstagramDisplayStyleSchema = z.enum(["conveyor", "grid"]);
export type InstagramDisplayStyle = z.infer<typeof InstagramDisplayStyleSchema>;

export const HomepageSidebarSectionKeySchema = z.enum([
  "events",
  "bookings",
  "lunch",
  "extras",
  "partners",
  "instagram",
]);
export type HomepageSidebarSectionKey = z.infer<typeof HomepageSidebarSectionKeySchema>;

export const HomepageBottomSectionKeySchema = z.enum(["lunch", "extras", "instagram", "partners"]);
export type HomepageBottomSectionKey = z.infer<typeof HomepageBottomSectionKeySchema>;

export const HomepageTemplateIdSchema = z.enum([
  "bottom-partners",
  "sidebar-carousel",
  "sidebar-partners",
  "instagram-showcase",
  "minimal",
]);
export type HomepageTemplateId = z.infer<typeof HomepageTemplateIdSchema>;

export const DEFAULT_HOMEPAGE_SECTIONS = {
  hero: true,
  about: true,
  news: true,
  sidebar: true,
  events: true,
  calendar: true,
  bookings: true,
} as const;

export const DEFAULT_SIDEBAR_ORDER: HomepageSidebarSectionKey[] = [
  "events",
  "bookings",
  "lunch",
  "extras",
  "partners",
  "instagram",
];

export const DEFAULT_BOTTOM_ORDER: HomepageBottomSectionKey[] = [
  "lunch",
  "extras",
  "instagram",
  "partners",
];

export const HomepageSectionsSchema = z.object({
  /** Top association hero banner with logo/title animation. */
  hero: z.boolean().default(true),
  /** Optional "About us / Om oss" intro panel below the hero. */
  about: z.boolean().default(true),
  /** Main news feed column on the homepage (independent of `features.news`). */
  news: z.boolean().default(true),
  /** Entire right sidebar column; when false, the main column expands full width. */
  sidebar: z.boolean().default(true),
  /** Upcoming events block in the sidebar (independent of `features.events`). */
  events: z.boolean().default(true),
  /** Interactive monthly calendar inside the upcoming events block. */
  calendar: z.boolean().default(true),
  /** Quick room-booking card on the homepage (independent of `features.booking`). */
  bookings: z.boolean().default(true),
});
export type HomepageSections = z.infer<typeof HomepageSectionsSchema>;

export const HomepagePartnerCtaSchema = z.object({
  href: z.string(),
  labelSv: z.string(),
  labelEn: z.string().optional(),
  labelFi: z.string().optional(),
});
export type HomepagePartnerCta = z.infer<typeof HomepagePartnerCtaSchema>;

export interface HomepageTemplateDefinition {
  layout: HomepageLayoutVariant;
  sections: HomepageSections;
  sidebarOrder: HomepageSidebarSectionKey[];
  bottomOrder: HomepageBottomSectionKey[];
  newsCount: number;
  eventsCount: number;
  partners: {
    placement: HomepageSectionPlacement;
    style: PartnersDisplayStyle;
    cta?: HomepagePartnerCta;
  };
  instagram: {
    placement: HomepageSectionPlacement;
    style: InstagramDisplayStyle;
    showTitle: boolean;
    limit: number;
  };
  lunchPlacement: HomepageSectionPlacement;
  extrasPlacement: HomepageSectionPlacement;
}

const BASE_TEMPLATE: HomepageTemplateDefinition = {
  layout: "editorial",
  sections: { ...DEFAULT_HOMEPAGE_SECTIONS },
  sidebarOrder: [...DEFAULT_SIDEBAR_ORDER],
  bottomOrder: [...DEFAULT_BOTTOM_ORDER],
  newsCount: 3,
  eventsCount: 4,
  partners: { placement: "bottom", style: "grid" },
  instagram: { placement: "none", style: "conveyor", showTitle: true, limit: 16 },
  lunchPlacement: "sidebar",
  extrasPlacement: "sidebar",
};

/**
 * Reusable homepage templates shared across associations.
 * Pick a template via `homepage: { template: "..." }` and override only what differs.
 */
export const HOMEPAGE_TEMPLATES: Record<HomepageTemplateId, HomepageTemplateDefinition> = {
  /** Editorial 2-column layout with full-width partner logos below the feed (DaTe, Pulterit). */
  "bottom-partners": {
    ...BASE_TEMPLATE,
    partners: { placement: "bottom", style: "grid" },
  },
  /** Editorial 2-column layout with a vertical looping partner carousel in the sidebar (KK, Biocum). */
  "sidebar-carousel": {
    ...BASE_TEMPLATE,
    partners: { placement: "sidebar", style: "carousel" },
  },
  /** Editorial 2-column layout with a static partner logo grid in the sidebar (HF, SF). */
  "sidebar-partners": {
    ...BASE_TEMPLATE,
    partners: { placement: "sidebar", style: "grid" },
  },
  /** Editorial 2-column layout with a titled horizontal Instagram photo conveyor and no partner ads (Impuls). */
  "instagram-showcase": {
    ...BASE_TEMPLATE,
    partners: { placement: "none", style: "grid" },
    instagram: { placement: "bottom", style: "conveyor", showTitle: true, limit: 16 },
  },
  /** Clean minimal preset: news + events only, with partners, Instagram, lunch, and extras hidden. */
  minimal: {
    ...BASE_TEMPLATE,
    partners: { placement: "none", style: "grid" },
    instagram: { placement: "none", style: "conveyor", showTitle: true, limit: 16 },
    lunchPlacement: "none",
    extrasPlacement: "none",
  },
};

export interface AssociationHomepage extends HomepageTemplateDefinition {
  template?: HomepageTemplateId;
  /**
   * Optional internal non-root path (e.g. `"/events"` or `"/ctf"`) to redirect `/`
   * to when an association runs without an editorial homepage.
   */
  redirectTo?: string;
}

/**
 * Validates that `homepage.redirectTo` is a safe, non-root internal path
 * (starts with a single `/`, has no `..`, backslashes, query/fragment, or
 * control characters, and is not `"/"` itself to prevent redirect loops).
 */
export function isSafeHomepageRedirectTarget(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;
  if (trimmed.includes("\\") || trimmed.includes("?") || trimmed.includes("#")) return false;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  const normalized = trimmed.replace(/\/+$/, "");
  if (!normalized || normalized === "/") return false;
  const segments = normalized.slice(1).split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return false;
  }
  const lower = normalized.toLowerCase();
  if (lower === "/admin" || lower.startsWith("/admin/")) {
    return false;
  }
  try {
    const decodedLower = decodeURIComponent(normalized).toLowerCase();
    if (decodedLower === "/admin" || decodedLower.startsWith("/admin/")) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

export function normalizeHomepageRedirectTarget(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim().replace(/\/+$/, "");
  return trimmed && isSafeHomepageRedirectTarget(trimmed) ? trimmed : undefined;
}

const AssociationHomepageInputSchema = z.object({
  /** Optional named template from `HOMEPAGE_TEMPLATES`; any fields below override the template defaults. */
  template: HomepageTemplateIdSchema.optional(),
  /** Optional internal non-root route (e.g. `"/events"`, `"/ctf"`) that `/` redirects to when no homepage is used. */
  redirectTo: z
    .string()
    .trim()
    .refine(
      isSafeHomepageRedirectTarget,
      "homepage.redirectTo must be a safe non-root internal path such as /events or /ctf",
    )
    .optional(),
  layout: HomepageLayoutVariantSchema.optional(),
  sections: HomepageSectionsSchema.partial().optional(),
  sidebarOrder: z.array(HomepageSidebarSectionKeySchema).optional(),
  bottomOrder: z.array(HomepageBottomSectionKeySchema).optional(),
  newsCount: z.number().int().min(1).max(20).optional(),
  eventsCount: z.number().int().min(1).max(20).optional(),
  partners: z
    .object({
      placement: HomepageSectionPlacementSchema.optional(),
      style: PartnersDisplayStyleSchema.optional(),
      cta: HomepagePartnerCtaSchema.optional(),
    })
    .optional(),
  instagram: z
    .object({
      placement: HomepageSectionPlacementSchema.optional(),
      style: InstagramDisplayStyleSchema.optional(),
      showTitle: z.boolean().optional(),
      limit: z.number().int().min(1).max(32).optional(),
    })
    .optional(),
  lunchPlacement: HomepageSectionPlacementSchema.optional(),
  extrasPlacement: HomepageSectionPlacementSchema.optional(),
});

export type AssociationHomepageInput = z.input<typeof AssociationHomepageInputSchema>;

/**
 * Resolves a named template (or base defaults) merged with any partial overrides
 * into a concrete `AssociationHomepage`.
 */
export function resolveHomepageConfig(input: AssociationHomepageInput = {}): AssociationHomepage {
  const base = input.template ? HOMEPAGE_TEMPLATES[input.template] : BASE_TEMPLATE;
  const redirectTo = normalizeHomepageRedirectTarget(input.redirectTo);
  return {
    ...(input.template ? { template: input.template } : {}),
    ...(redirectTo ? { redirectTo } : {}),
    layout: input.layout ?? base.layout,
    sections: {
      ...base.sections,
      ...(input.sections ?? {}),
    },
    sidebarOrder: input.sidebarOrder ? [...input.sidebarOrder] : [...base.sidebarOrder],
    bottomOrder: input.bottomOrder ? [...input.bottomOrder] : [...base.bottomOrder],
    newsCount: input.newsCount ?? base.newsCount,
    eventsCount: input.eventsCount ?? base.eventsCount,
    partners: {
      placement: input.partners?.placement ?? base.partners.placement,
      style: input.partners?.style ?? base.partners.style,
      ...(input.partners?.cta !== undefined
        ? { cta: input.partners.cta }
        : base.partners.cta
          ? { cta: base.partners.cta }
          : {}),
    },
    instagram: {
      placement: input.instagram?.placement ?? base.instagram.placement,
      style: input.instagram?.style ?? base.instagram.style,
      showTitle: input.instagram?.showTitle ?? base.instagram.showTitle,
      limit: input.instagram?.limit ?? base.instagram.limit,
    },
    lunchPlacement: input.lunchPlacement ?? base.lunchPlacement,
    extrasPlacement: input.extrasPlacement ?? base.extrasPlacement,
  };
}

export const AssociationHomepageSchema = AssociationHomepageInputSchema.transform(
  (input): AssociationHomepage => resolveHomepageConfig(input),
);
