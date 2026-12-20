import type { AssociationFeatures } from "@associations/schema";

export type FeatureKey = keyof AssociationFeatures;

export type FeatureRegistryKind = "app" | "behavior";

export interface FeatureRegistryEntry {
  /**
   * "app" for toggleable product surfaces with routes or admin apps;
   * "behavior" for UI or policy flags without owned routes or permissions.
   */
  readonly kind: FeatureRegistryKind;
  /** Public route prefixes owned by this feature. Disabled features return 404 here. */
  readonly publicRoutes: readonly string[];
  /** Admin route prefixes owned by this feature. Disabled features redirect to /admin/feature-disabled. */
  readonly adminRoutes: readonly string[];
  /** Permission key prefixes owned by this feature (e.g. "events." or "pages.page."). */
  readonly permissionPrefixes: readonly string[];
}

/**
 * Single declarative registry mapping every `AssociationFeatures` flag to its
 * owned public routes, admin routes, and permission prefixes.
 *
 * Adding a new flag to `AssociationFeaturesSchema` requires adding an entry
 * here so public gating, admin gating, and permission-based feature checks
 * stay in sync automatically.
 */
export const FEATURE_REGISTRY = {
  news: {
    kind: "app",
    publicRoutes: ["/news"],
    adminRoutes: ["/admin/news"],
    permissionPrefixes: ["news."],
  },
  events: {
    kind: "app",
    publicRoutes: ["/events"],
    adminRoutes: ["/admin/events"],
    permissionPrefixes: ["events."],
  },
  registrationTerms: {
    kind: "app",
    publicRoutes: ["/registration-terms"],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  polls: {
    kind: "app",
    publicRoutes: ["/polls"],
    adminRoutes: ["/admin/polls"],
    permissionPrefixes: ["polls."],
  },
  pages: {
    kind: "app",
    publicRoutes: ["/pages"],
    adminRoutes: ["/admin/pages"],
    permissionPrefixes: ["pages.page."],
  },
  navigation: {
    kind: "app",
    publicRoutes: [],
    adminRoutes: ["/admin/navigation"],
    permissionPrefixes: ["pages.navigation."],
  },
  ads: {
    kind: "app",
    publicRoutes: [],
    adminRoutes: ["/admin/ads"],
    permissionPrefixes: ["ads."],
  },
  gallery: {
    kind: "app",
    publicRoutes: ["/gallery"],
    adminRoutes: ["/admin/gallery"],
    permissionPrefixes: ["gallery."],
  },
  exambank: {
    kind: "app",
    publicRoutes: ["/archive/exams"],
    adminRoutes: ["/admin/exams"],
    permissionPrefixes: ["exambank."],
  },
  archive: {
    kind: "app",
    publicRoutes: ["/archive/documents"],
    adminRoutes: ["/admin/archive"],
    permissionPrefixes: ["archive."],
  },
  publications: {
    kind: "app",
    publicRoutes: ["/publications"],
    adminRoutes: ["/admin/publications"],
    permissionPrefixes: ["publications."],
  },
  billing: {
    kind: "app",
    publicRoutes: [],
    adminRoutes: ["/admin/billing"],
    permissionPrefixes: ["billing."],
  },
  booking: {
    kind: "app",
    publicRoutes: ["/booking"],
    adminRoutes: ["/admin/booking"],
    permissionPrefixes: ["booking."],
  },
  expenses: {
    kind: "app",
    publicRoutes: ["/expenses"],
    adminRoutes: ["/admin/expenses"],
    permissionPrefixes: ["expenses."],
  },
  alumni: {
    kind: "app",
    publicRoutes: ["/alumni"],
    adminRoutes: ["/admin/alumni"],
    permissionPrefixes: ["alumni."],
  },
  attendance: {
    kind: "app",
    publicRoutes: ["/attendance"],
    adminRoutes: ["/admin/attendance"],
    permissionPrefixes: ["attendance."],
  },
  ctf: {
    kind: "app",
    publicRoutes: ["/ctf"],
    adminRoutes: ["/admin/ctf"],
    permissionPrefixes: ["ctf."],
  },
  klotterplanket: {
    kind: "app",
    publicRoutes: ["/klotterplanket"],
    adminRoutes: ["/admin/klotterplanket"],
    permissionPrefixes: ["klotterplanket."],
  },
  lucia: {
    kind: "app",
    publicRoutes: ["/lucia"],
    adminRoutes: ["/admin/lucia"],
    permissionPrefixes: ["lucia."],
  },
  harassment: {
    kind: "app",
    publicRoutes: ["/social/harassment"],
    adminRoutes: ["/admin/harassment"],
    permissionPrefixes: ["harassment."],
  },
  feedback: {
    kind: "app",
    publicRoutes: ["/forms"],
    adminRoutes: ["/admin/feedback"],
    permissionPrefixes: ["feedback."],
  },
  functionaries: {
    kind: "app",
    publicRoutes: ["/members/functionaries", "/members/funktionar"],
    adminRoutes: ["/admin/functionaries"],
    permissionPrefixes: ["functionaries."],
  },
  instagram: {
    kind: "app",
    publicRoutes: [],
    adminRoutes: ["/admin/instagram"],
    permissionPrefixes: ["instagram."],
  },
  membersSignup: {
    kind: "app",
    publicRoutes: ["/signup"],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  aprilFools: {
    kind: "app",
    publicRoutes: ["/april"],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  lunchWidget: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  titleShine: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  staticPageBodyBackground: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  archiveRequiresEligibility: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  functionariesAnonymousFilters: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
} as const satisfies Record<FeatureKey, FeatureRegistryEntry>;

export const FEATURE_REGISTRY_ENTRIES = Object.entries(FEATURE_REGISTRY) as ReadonlyArray<
  readonly [FeatureKey, FeatureRegistryEntry]
>;
