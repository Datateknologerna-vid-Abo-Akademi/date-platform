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
import { ADMIN_APP_GROUPS, type AdminAppIconName } from "./apps";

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

const ADMIN_APP_ICONS = {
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
} as const satisfies Record<AdminAppIconName, LucideIcon>;

/**
 * The admin sidebar catalog, derived from `ADMIN_APP_GROUPS` in `./apps.ts`.
 * An app is visible only when the actor holds one of its permissions and, when
 * declared, the association enables its feature.
 */
export const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = ADMIN_APP_GROUPS.map((group) => ({
  label: group.label.en,
  items: group.items.map((item) => ({
    to: item.to,
    label: item.label.en,
    icon: ADMIN_APP_ICONS[item.icon],
    ...(item.exact !== undefined ? { exact: item.exact } : {}),
    ...(item.matchPrefixes !== undefined ? { matchPrefixes: item.matchPrefixes } : {}),
    ...(item.sections !== undefined
      ? {
          sections: item.sections.map((section) => ({
            to: section.to,
            permissions: section.permissions,
            ...(section.feature !== undefined ? { feature: section.feature } : {}),
          })),
        }
      : {}),
    permissions: item.permissions,
    ...(item.feature !== undefined ? { feature: item.feature } : {}),
  })),
}));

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
