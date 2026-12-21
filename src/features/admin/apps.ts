import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import type { PermissionKey } from "@/platform/permissions";

type FeatureKey = keyof AssociationConfig["features"];

export type AdminLocalizedLabel = Readonly<Record<SupportedLocale, string>>;

export type AdminAppIconName =
  | "Archive"
  | "Award"
  | "BarChart3"
  | "BookOpen"
  | "Calendar"
  | "CalendarDays"
  | "Camera"
  | "ClipboardCheck"
  | "CreditCard"
  | "FileSpreadsheet"
  | "FileText"
  | "Flag"
  | "GraduationCap"
  | "IdCard"
  | "Images"
  | "KeyRound"
  | "LayoutDashboard"
  | "Megaphone"
  | "MessageSquare"
  | "Newspaper"
  | "Receipt"
  | "Repeat"
  | "ScrollText"
  | "Shield"
  | "ShieldAlert"
  | "ShieldCheck"
  | "Sparkles"
  | "StickyNote"
  | "Users";

export interface AdminAppSectionDefinition {
  readonly to: string;
  readonly label: AdminLocalizedLabel;
  /** URL breadcrumb segment; defaults to the last path segment of `to`. */
  readonly segment?: string;
  readonly permissions: readonly PermissionKey[];
  readonly feature?: FeatureKey;
}

export interface AdminAppDefinition {
  readonly to: string;
  readonly label: AdminLocalizedLabel;
  readonly icon: AdminAppIconName;
  readonly exact?: boolean;
  /** Route prefixes that highlight this sidebar item. Defaults to `[to]`. */
  readonly matchPrefixes?: readonly string[];
  /** URL breadcrumb segment; defaults to the last path segment of `to` (omitted when `sections` supplies per-section segments). */
  readonly segment?: string;
  /** Additional English lookup keys in `copy.nav` that resolve to this app's localized label. */
  readonly navAliases?: readonly string[];
  /**
   * Optional sub-sections combined under one sidebar item. When present, the item
   * is visible if any section is enabled & permitted, and links to the first
   * accessible section.
   */
  readonly sections?: readonly AdminAppSectionDefinition[];
  /**
   * At least one of these permissions must be granted for the app to appear.
   * When empty (Overview), any action permission makes the item visible.
   */
  readonly permissions: readonly PermissionKey[];
  /** The association feature flag that owns the app, when it has one. */
  readonly feature?: FeatureKey;
}

export interface AdminAppGroupDefinition {
  readonly label: AdminLocalizedLabel;
  readonly items: readonly AdminAppDefinition[];
}

/**
 * Single declarative registry of all admin sidebar groups, apps, trilingual
 * navigation labels, and top-level breadcrumb segments.
 *
 * `src/features/admin/nav.ts` and `src/features/admin/copy/shell.ts` both
 * derive from this file so adding or renaming an admin app requires updating
 * only one entry here instead of four separate dictionaries.
 */
export const ADMIN_APP_GROUPS: readonly AdminAppGroupDefinition[] = [
  {
    label: { en: "Workspace", sv: "Arbetsyta", fi: "Työtila" },
    items: [
      {
        to: "/admin",
        label: { en: "Overview", sv: "Översikt", fi: "Yleiskuva" },
        icon: "LayoutDashboard",
        exact: true,
        permissions: [],
      },
      {
        to: "/admin/events",
        label: { en: "Events", sv: "Evenemang", fi: "Tapahtumat" },
        icon: "Calendar",
        permissions: ["events.event.view"],
        feature: "events",
      },
      {
        to: "/admin/booking",
        label: { en: "Booking", sv: "Bokning", fi: "Tilavaraus" },
        icon: "CalendarDays",
        permissions: ["booking.room.view", "booking.closure.view", "booking.booking.view"],
        feature: "booking",
      },
      {
        to: "/admin/attendance",
        label: { en: "Attendance", sv: "Närvaro", fi: "Läsnäolo" },
        icon: "ClipboardCheck",
        permissions: ["attendance.event.view"],
        feature: "attendance",
      },
    ],
  },
  {
    label: { en: "Content", sv: "Innehåll", fi: "Sisältö" },
    items: [
      {
        to: "/admin/news",
        label: { en: "News", sv: "Nyheter", fi: "Uutiset" },
        icon: "Newspaper",
        permissions: ["news.post.view"],
        feature: "news",
      },
      {
        to: "/admin/pages",
        label: { en: "Pages & menu", sv: "Sidor & meny", fi: "Sivut & valikko" },
        icon: "FileText",
        matchPrefixes: ["/admin/pages", "/admin/navigation"],
        permissions: ["pages.page.view", "pages.navigation.view"],
        sections: [
          {
            to: "/admin/pages",
            label: { en: "Pages", sv: "Sidor", fi: "Sivut" },
            permissions: ["pages.page.view"],
            feature: "pages",
          },
          {
            to: "/admin/navigation",
            label: { en: "Navigation", sv: "Navigering", fi: "Navigaatio" },
            permissions: ["pages.navigation.view"],
            feature: "navigation",
          },
        ],
      },
      {
        to: "/admin/ads",
        label: { en: "Sponsors", sv: "Sponsorer", fi: "Sponsorit" },
        icon: "Megaphone",
        navAliases: ["Ad banners"],
        permissions: ["ads.banner.view"],
        feature: "ads",
      },
      {
        to: "/admin/instagram",
        label: { en: "Instagram", sv: "Instagram", fi: "Instagram" },
        icon: "Camera",
        permissions: ["instagram.embed.view"],
        feature: "instagram",
      },
      {
        to: "/admin/gallery",
        label: { en: "Gallery", sv: "Galleri", fi: "Galleria" },
        icon: "Images",
        permissions: ["gallery.album.view"],
        feature: "gallery",
      },
      {
        to: "/admin/archive",
        label: { en: "Archive", sv: "Arkiv", fi: "Arkisto" },
        icon: "Archive",
        permissions: ["archive.collection.view"],
        feature: "archive",
      },
      {
        to: "/admin/exams",
        label: { en: "Exam bank", sv: "Tentbank", fi: "Tenttipankki" },
        icon: "FileText",
        permissions: ["exambank.archive.view"],
        feature: "exambank",
      },
      {
        to: "/admin/publications",
        label: { en: "Publications", sv: "Publikationer", fi: "Julkaisut" },
        icon: "BookOpen",
        permissions: ["publications.collection.view"],
        feature: "publications",
      },
      {
        to: "/admin/ctf",
        label: { en: "CTF", sv: "CTF", fi: "CTF" },
        icon: "Flag",
        permissions: ["ctf.event.view", "ctf.post_mortem.view"],
        feature: "ctf",
      },
      {
        to: "/admin/polls",
        label: { en: "Polls", sv: "Omröstningar", fi: "Äänestykset" },
        icon: "BarChart3",
        permissions: ["polls.poll.view"],
        feature: "polls",
      },
    ],
  },
  {
    label: { en: "Community", sv: "Gemenskap", fi: "Yhteisö" },
    items: [
      {
        to: "/admin/members",
        label: { en: "Members", sv: "Medlemmar", fi: "Jäsenet" },
        icon: "Users",
        permissions: ["members.member.view"],
      },
      {
        to: "/admin/membership-types",
        label: { en: "Membership types", sv: "Medlemstyper", fi: "Jäsenyystyypit" },
        icon: "IdCard",
        permissions: ["members.membership_type.view"],
      },
      {
        to: "/admin/subscriptions",
        label: { en: "Subscriptions", sv: "Prenumerationer", fi: "Tilaukset" },
        icon: "Repeat",
        permissions: ["members.subscription.view"],
      },
      {
        to: "/admin/payments",
        label: { en: "Payments", sv: "Betalningar", fi: "Maksut" },
        icon: "CreditCard",
        permissions: ["members.payment.view"],
      },
      {
        to: "/admin/functionaries",
        label: { en: "Functionaries", sv: "Funktionärer", fi: "Toimihenkilöt" },
        icon: "Award",
        permissions: ["functionaries.role.view", "functionaries.assignment.view"],
        feature: "functionaries",
      },
      {
        to: "/admin/alumni",
        label: { en: "Alumni", sv: "Alumner", fi: "Alumnit" },
        icon: "GraduationCap",
        permissions: ["alumni.recipient.view", "alumni.submission.view"],
        feature: "alumni",
      },
      {
        to: "/admin/feedback",
        label: { en: "Feedback", sv: "Feedback", fi: "Palaute" },
        icon: "MessageSquare",
        permissions: ["feedback.submission.view", "feedback.settings.change"],
        feature: "feedback",
      },
      {
        to: "/admin/harassment",
        label: { en: "Harassment", sv: "Trakasserier", fi: "Häirintä" },
        icon: "ShieldAlert",
        permissions: ["harassment.report.view", "harassment.recipient.change"],
        feature: "harassment",
      },
      {
        to: "/admin/klotterplanket",
        label: { en: "Klotterplanket", sv: "Klotterplanket", fi: "Klotterplanket" },
        icon: "StickyNote",
        permissions: ["klotterplanket.post.view"],
        feature: "klotterplanket",
      },
      {
        to: "/admin/lucia",
        label: { en: "Lucia", sv: "Lucia", fi: "Lucia" },
        icon: "Sparkles",
        permissions: ["lucia.candidate.view"],
        feature: "lucia",
      },
    ],
  },
  {
    label: { en: "Finance", sv: "Ekonomi", fi: "Talous" },
    items: [
      {
        to: "/admin/expenses",
        label: { en: "Expenses", sv: "Utlägg", fi: "Kulukorvaukset" },
        icon: "Receipt",
        permissions: ["expenses.claim.view", "expenses.signature.view"],
        feature: "expenses",
      },
      {
        to: "/admin/billing",
        label: { en: "Billing", sv: "Fakturering", fi: "Laskutus" },
        icon: "FileSpreadsheet",
        permissions: ["billing.config.view", "billing.invoice.view"],
        feature: "billing",
      },
    ],
  },
  {
    label: { en: "Settings", sv: "Inställningar", fi: "Asetukset" },
    items: [
      {
        to: "/admin/settings/groups",
        label: { en: "Groups", sv: "Grupper", fi: "Ryhmät" },
        icon: "Shield",
        permissions: ["system.group.view"],
      },
      {
        to: "/admin/settings/permissions",
        label: { en: "Permissions", sv: "Behörigheter", fi: "Oikeudet" },
        icon: "ShieldCheck",
        permissions: ["system.permission.view"],
      },
      {
        to: "/admin/settings/audit",
        label: { en: "Audit log", sv: "Ändringslogg", fi: "Tarkastusloki" },
        icon: "ScrollText",
        permissions: ["system.audit.view"],
      },
      {
        to: "/admin/settings/agent-access",
        label: { en: "Agent access", sv: "Agentåtkomst", fi: "Agenttipääsy" },
        icon: "KeyRound",
        permissions: [
          "agentaccess.client.view",
          "agentaccess.token.view",
          "agentaccess.audit.view",
        ],
      },
    ],
  },
];

/**
 * Extra eyebrow group labels used on page headers (not top-level sidebar groups).
 */
const EXTRA_ADMIN_GROUP_LABELS: Readonly<Record<string, AdminLocalizedLabel>> = {
  Booking: { en: "Booking", sv: "Bokning", fi: "Tilavaraus" },
  CTF: { en: "CTF", sv: "CTF", fi: "CTF" },
};

function defaultSegmentForPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  const lastSlash = trimmed.lastIndexOf("/");
  return lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
}

export function deriveAdminGroupLabels(locale: SupportedLocale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const group of ADMIN_APP_GROUPS) {
    out[group.label.en] = group.label[locale];
  }
  for (const [key, label] of Object.entries(EXTRA_ADMIN_GROUP_LABELS)) {
    out[key] = label[locale];
  }
  return out;
}

export function deriveAdminNavLabels(locale: SupportedLocale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const group of ADMIN_APP_GROUPS) {
    for (const item of group.items) {
      out[item.label.en] = item.label[locale];
      if (item.sections) {
        for (const section of item.sections) {
          out[section.label.en] = section.label[locale];
        }
      }
      if (item.navAliases) {
        for (const alias of item.navAliases) {
          out[alias] = item.label[locale];
        }
      }
    }
  }
  return out;
}

export function deriveAdminAppSegmentLabels(locale: SupportedLocale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const group of ADMIN_APP_GROUPS) {
    for (const item of group.items) {
      if (item.sections && item.sections.length > 0) {
        for (const section of item.sections) {
          const segment = section.segment ?? defaultSegmentForPath(section.to);
          out[segment] = section.label[locale];
        }
      } else {
        const segment = item.segment ?? defaultSegmentForPath(item.to);
        out[segment] = item.label[locale];
      }
    }
  }
  return out;
}
