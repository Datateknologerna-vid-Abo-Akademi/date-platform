import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import {
  type AdminAppIconName,
  type AdminGroupName,
  type AdminLocalizedLabel,
  normalizeAdminLabel,
} from "@/features/manifest";
import { FEATURE_MANIFESTS } from "@/features/registry";
import type { PermissionKey } from "@/platform/permissions";

export type { AdminAppIconName, AdminLocalizedLabel } from "@/features/manifest";

type FeatureKey = keyof AssociationConfig["features"];

export interface AdminAppDefinition {
  readonly to: string;
  readonly label: AdminLocalizedLabel;
  readonly icon: AdminAppIconName;
  readonly exact?: boolean;
  /** URL breadcrumb segment; defaults to the last path segment of `to`. */
  readonly segment?: string;
  /** Additional English lookup keys in `copy.nav` that resolve to this app's localized label. */
  readonly navAliases?: readonly string[];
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

interface CoreGroupDefinition {
  readonly name: AdminGroupName;
  readonly label: AdminLocalizedLabel;
  readonly coreItems: readonly AdminAppDefinition[];
}

/**
 * Always-on sidebar groups and core admin apps (Overview, Members, Settings).
 * Toggleable feature apps are appended into their declared `group` directly
 * from `FEATURE_MANIFESTS` (`src/features/registry.ts`).
 */
const CORE_ADMIN_GROUPS: readonly CoreGroupDefinition[] = [
  {
    name: "Workspace",
    label: { en: "Workspace", sv: "Arbetsyta", fi: "Työtila" },
    coreItems: [
      {
        to: "/admin",
        label: { en: "Overview", sv: "Översikt", fi: "Yleiskuva" },
        icon: "LayoutDashboard",
        exact: true,
        permissions: [],
      },
    ],
  },
  {
    name: "Content",
    label: { en: "Content", sv: "Innehåll", fi: "Sisältö" },
    coreItems: [],
  },
  {
    name: "Community",
    label: { en: "Community", sv: "Gemenskap", fi: "Yhteisö" },
    coreItems: [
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
    ],
  },
  {
    name: "Finance",
    label: { en: "Finance", sv: "Ekonomi", fi: "Talous" },
    coreItems: [],
  },
  {
    name: "Settings",
    label: { en: "Settings", sv: "Inställningar", fi: "Asetukset" },
    coreItems: [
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

function buildAdminAppGroups(): readonly AdminAppGroupDefinition[] {
  const byGroup = new Map<AdminGroupName, AdminAppDefinition[]>();
  for (const group of CORE_ADMIN_GROUPS) {
    byGroup.set(group.name, [...group.coreItems]);
  }

  for (const manifest of FEATURE_MANIFESTS) {
    const app = manifest.adminApp;
    if (!app) continue;
    const bucket = byGroup.get(app.group);
    if (!bucket) continue;
    bucket.push({
      to: app.to,
      label: normalizeAdminLabel(app.label),
      icon: app.icon,
      ...(app.exact !== undefined ? { exact: app.exact } : {}),
      ...(app.segment !== undefined ? { segment: app.segment } : {}),
      ...(app.navAliases !== undefined ? { navAliases: app.navAliases } : {}),
      permissions: app.permissions as readonly PermissionKey[],
      feature: manifest.key,
    });
  }

  return CORE_ADMIN_GROUPS.map((group) => ({
    label: group.label,
    items: byGroup.get(group.name) ?? [],
  }));
}

/**
 * Single derived registry of all admin sidebar groups, apps, trilingual
 * navigation labels, and top-level breadcrumb segments.
 *
 * `src/features/admin/nav.ts` and `src/features/admin/copy/shell.ts` both
 * derive from this file; toggleable feature apps come from `FEATURE_MANIFESTS`.
 */
export const ADMIN_APP_GROUPS: readonly AdminAppGroupDefinition[] = buildAdminAppGroups();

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
      const segment = item.segment ?? defaultSegmentForPath(item.to);
      out[segment] = item.label[locale];
    }
  }
  return out;
}
