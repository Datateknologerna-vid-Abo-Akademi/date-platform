import type { AssociationConfig } from "@associations/schema";
import {
  Archive,
  Award,
  BarChart3,
  BookOpen,
  Calendar,
  CalendarDays,
  Camera,
  ClipboardCheck,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Flag,
  GraduationCap,
  IdCard,
  Images,
  KeyRound,
  LayoutDashboard,
  type LucideIcon,
  Megaphone,
  MessageSquare,
  Newspaper,
  Receipt,
  Repeat,
  ScrollText,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Users,
} from "lucide-react";
import { hasAnyActionPermission, type PermissionKey } from "@/platform/permissions";

type FeatureKey = keyof AssociationConfig["features"];

export interface AdminNavSection {
  to: string;
  permissions: readonly PermissionKey[];
  feature?: FeatureKey;
}

export interface AdminNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  /**
   * Route prefixes that should highlight this sidebar item. Defaults to `[to]`.
   */
  matchPrefixes?: readonly string[];
  /**
   * Optional sub-sections combined under one sidebar item. When present, the item
   * is visible if any section is enabled & permitted, and links to the first
   * accessible section.
   */
  sections?: readonly AdminNavSection[];
  /**
   * At least one of these permissions must be granted for the app to appear.
   * When empty (e.g. Overview), any action permission makes the item visible.
   */
  permissions: readonly PermissionKey[];
  /** The association feature that owns the app, when it has one. */
  feature?: FeatureKey;
}

export interface AdminNavGroup {
  label: string;
  items: AdminNavItem[];
}

export type VisibleAdminNavItem = AdminNavItem & { visible: boolean };
export type VisibleAdminNavGroup = { label: string; items: VisibleAdminNavItem[] };

/**
 * The admin sidebar catalog. An app is visible only when the actor holds one of
 * its permissions and, when declared, the association enables its feature.
 */
export const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        to: "/admin",
        label: "Overview",
        icon: LayoutDashboard,
        exact: true,
        permissions: [],
      },
      {
        to: "/admin/events",
        label: "Events",
        icon: Calendar,
        permissions: ["events.event.view"],
        feature: "events",
      },
      {
        to: "/admin/booking",
        label: "Booking",
        icon: CalendarDays,
        permissions: ["booking.room.view", "booking.closure.view", "booking.booking.view"],
        feature: "booking",
      },
      {
        to: "/admin/attendance",
        label: "Attendance",
        icon: ClipboardCheck,
        permissions: ["attendance.event.view"],
        feature: "attendance",
      },
    ],
  },
  {
    label: "Content",
    items: [
      {
        to: "/admin/news",
        label: "News",
        icon: Newspaper,
        permissions: ["news.post.view"],
        feature: "news",
      },
      {
        to: "/admin/pages",
        label: "Pages & menu",
        icon: FileText,
        matchPrefixes: ["/admin/pages", "/admin/navigation"],
        permissions: ["pages.page.view", "pages.navigation.view"],
        sections: [
          {
            to: "/admin/pages",
            permissions: ["pages.page.view"],
            feature: "pages",
          },
          {
            to: "/admin/navigation",
            permissions: ["pages.navigation.view"],
            feature: "navigation",
          },
        ],
      },
      {
        to: "/admin/ads",
        label: "Sponsors",
        icon: Megaphone,
        permissions: ["ads.banner.view"],
        feature: "ads",
      },
      {
        to: "/admin/instagram",
        label: "Instagram",
        icon: Camera,
        permissions: ["instagram.embed.view"],
        feature: "instagram",
      },
      {
        to: "/admin/gallery",
        label: "Gallery",
        icon: Images,
        permissions: ["gallery.album.view"],
        feature: "gallery",
      },
      {
        to: "/admin/archive",
        label: "Archive",
        icon: Archive,
        permissions: ["archive.collection.view"],
        feature: "archive",
      },
      {
        to: "/admin/exams",
        label: "Exam bank",
        icon: FileText,
        permissions: ["exambank.archive.view"],
        feature: "exambank",
      },
      {
        to: "/admin/publications",
        label: "Publications",
        icon: BookOpen,
        permissions: ["publications.collection.view"],
        feature: "publications",
      },
      {
        to: "/admin/ctf",
        label: "CTF",
        icon: Flag,
        permissions: ["ctf.event.view", "ctf.post_mortem.view"],
        feature: "ctf",
      },
      {
        to: "/admin/polls",
        label: "Polls",
        icon: BarChart3,
        permissions: ["polls.poll.view"],
        feature: "polls",
      },
    ],
  },
  {
    label: "Community",
    items: [
      {
        to: "/admin/members",
        label: "Members",
        icon: Users,
        permissions: ["members.member.view"],
      },
      {
        to: "/admin/membership-types",
        label: "Membership types",
        icon: IdCard,
        permissions: ["members.membership_type.view"],
      },
      {
        to: "/admin/subscriptions",
        label: "Subscriptions",
        icon: Repeat,
        permissions: ["members.subscription.view"],
      },
      {
        to: "/admin/payments",
        label: "Payments",
        icon: CreditCard,
        permissions: ["members.payment.view"],
      },
      {
        to: "/admin/functionaries",
        label: "Functionaries",
        icon: Award,
        permissions: ["functionaries.role.view", "functionaries.assignment.view"],
        feature: "functionaries",
      },
      {
        to: "/admin/alumni",
        label: "Alumni",
        icon: GraduationCap,
        permissions: ["alumni.recipient.view", "alumni.submission.view"],
        feature: "alumni",
      },
      {
        to: "/admin/feedback",
        label: "Feedback",
        icon: MessageSquare,
        permissions: ["feedback.submission.view", "feedback.settings.change"],
        feature: "feedback",
      },
      {
        to: "/admin/harassment",
        label: "Harassment",
        icon: ShieldAlert,
        permissions: ["harassment.report.view", "harassment.recipient.change"],
        feature: "harassment",
      },
      {
        to: "/admin/klotterplanket",
        label: "Klotterplanket",
        icon: StickyNote,
        permissions: ["klotterplanket.post.view"],
        feature: "klotterplanket",
      },
      {
        to: "/admin/lucia",
        label: "Lucia",
        icon: Sparkles,
        permissions: ["lucia.candidate.view"],
        feature: "lucia",
      },
    ],
  },
  {
    label: "Finance",
    items: [
      {
        to: "/admin/expenses",
        label: "Expenses",
        icon: Receipt,
        permissions: ["expenses.claim.view", "expenses.signature.view"],
        feature: "expenses",
      },
      {
        to: "/admin/billing",
        label: "Billing",
        icon: FileSpreadsheet,
        permissions: ["billing.config.view", "billing.invoice.view"],
        feature: "billing",
      },
    ],
  },
  {
    label: "Settings",
    items: [
      {
        to: "/admin/settings/groups",
        label: "Groups",
        icon: Shield,
        permissions: ["system.group.view"],
      },
      {
        to: "/admin/settings/permissions",
        label: "Permissions",
        icon: ShieldCheck,
        permissions: ["system.permission.view"],
      },
      {
        to: "/admin/settings/audit",
        label: "Audit log",
        icon: ScrollText,
        permissions: ["system.audit.view"],
      },
      {
        to: "/admin/settings/agent-access",
        label: "Agent access",
        icon: KeyRound,
        permissions: [
          "agentaccess.client.view",
          "agentaccess.token.view",
          "agentaccess.audit.view",
        ],
      },
    ],
  },
];

export function buildAdminNavGroups(
  permissions: readonly PermissionKey[],
  association: Pick<AssociationConfig, "features">,
): VisibleAdminNavGroup[] {
  const granted = new Set(permissions);
  const hasAdmin = hasAnyActionPermission(granted);
  return ADMIN_NAV_GROUPS.map((group) => ({
    label: group.label,
    items: group.items.map((item) => {
      if (item.sections && item.sections.length > 0) {
        const firstAccessible = item.sections.find(
          (section) =>
            (section.feature === undefined || association.features[section.feature]) &&
            section.permissions.some((key) => granted.has(key)),
        );
        return {
          ...item,
          to: firstAccessible?.to ?? item.to,
          visible: Boolean(firstAccessible),
        };
      }
      return {
        ...item,
        visible:
          (item.feature === undefined || association.features[item.feature]) &&
          (item.permissions.length === 0
            ? hasAdmin
            : item.permissions.some((key) => granted.has(key))),
      };
    }),
  }));
}
