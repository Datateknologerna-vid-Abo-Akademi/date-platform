import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { resolveHeaderVisibility } from "@associations/visibility";
import { type LocalizedLabelTuple, normalizePublicAdminLinkLabels } from "@/features/manifest";
import { FEATURE_MANIFESTS } from "@/features/registry";
import type { PermissionKey } from "@/platform/permissions";

type FeatureKey = keyof AssociationConfig["features"];
type PermissionClause = PermissionKey | readonly PermissionKey[];

export interface PublicRouteMatchLike {
  routeId: string;
  pathname?: string;
  params?: Record<string, unknown>;
  loaderData?: unknown;
}

export interface PublicPageAdminTarget {
  to: string;
  label: string;
  title: string;
}

interface AdminLinkRule {
  routeIds: readonly string[];
  feature?: FeatureKey;
  /** Every clause must match: a string requires that exact permission; an array requires any one of its keys. */
  require: readonly PermissionClause[];
  to: string;
  idPath?: readonly string[];
  paramKey?: string;
  labels: Readonly<Record<SupportedLocale, LocalizedLabelTuple>>;
}

const CORE_PUBLIC_ADMIN_LINK_RULES: readonly AdminLinkRule[] = [
  {
    routeIds: ["/members/agent-access", "/members/agent-access_/handles"],
    require: ["agentaccess.client.view", ["agentaccess.client.add", "agentaccess.client.change"]],
    to: "/admin/settings/agent-access/clients",
    labels: {
      en: ["Manage agent access", "Open Agent access in admin"],
      sv: ["Hantera agentåtkomst", "Öppna Agentåtkomst i admin"],
      fi: ["Hallitse agenttipääsyä", "Avaa Agenttipääsy hallinnassa"],
    },
  },
];

function buildPublicAdminLinkRules(): readonly AdminLinkRule[] {
  const rules: AdminLinkRule[] = [];
  for (const manifest of FEATURE_MANIFESTS) {
    if (!manifest.publicAdminLinks) continue;
    for (const link of manifest.publicAdminLinks) {
      rules.push({
        routeIds: link.routeIds,
        feature: manifest.key,
        require: link.require as readonly PermissionClause[],
        to: link.to,
        ...(link.idPath !== undefined ? { idPath: link.idPath } : {}),
        ...(link.paramKey !== undefined ? { paramKey: link.paramKey } : {}),
        labels: normalizePublicAdminLinkLabels(link.labels),
      });
    }
  }
  rules.push(...CORE_PUBLIC_ADMIN_LINK_RULES);
  return rules;
}

const PUBLIC_ADMIN_LINK_RULES: readonly AdminLinkRule[] = buildPublicAdminLinkRules();

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readNestedId(loaderData: unknown, path: readonly string[]): string | null {
  let cursor: unknown = loaderData;
  for (const key of path) {
    if (!cursor || typeof cursor !== "object") return null;
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return readNonEmptyString(cursor);
}

function matchesPermissions(
  granted: ReadonlySet<PermissionKey>,
  clauses: readonly PermissionClause[],
): boolean {
  return clauses.every((clause) =>
    typeof clause === "string" ? granted.has(clause) : clause.some((key) => granted.has(key)),
  );
}

/**
 * Resolves the contextual admin destination for the currently active public
 * frontend route, strictly bound to the signed-in user's edit/manage
 * permissions and the association's enabled feature flags.
 */
export function resolvePublicPageAdminTarget(params: {
  matches: readonly PublicRouteMatchLike[];
  pathname: string;
  permissions: readonly PermissionKey[];
  association: Pick<AssociationConfig, "features"> & Partial<Pick<AssociationConfig, "header">>;
  locale: SupportedLocale;
}): PublicPageAdminTarget | null {
  const { matches, pathname, permissions, association, locale } = params;
  if (
    association.header &&
    !resolveHeaderVisibility({ header: association.header }).showPageAdminEdit
  ) {
    return null;
  }
  if (permissions.length === 0) return null;

  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  if (
    normalizedPath === "/" ||
    normalizedPath === "/admin" ||
    normalizedPath.startsWith("/admin/")
  ) {
    return null;
  }

  const granted = new Set(permissions);
  const leaf = matches[matches.length - 1];
  const routeId = leaf?.routeId ?? "";

  for (const rule of PUBLIC_ADMIN_LINK_RULES) {
    if (!rule.routeIds.includes(routeId)) continue;
    if (rule.feature !== undefined && !association.features[rule.feature]) continue;
    if (!matchesPermissions(granted, rule.require)) continue;

    let to = rule.to;
    if (rule.idPath || rule.paramKey) {
      const recordId =
        (rule.idPath ? readNestedId(leaf?.loaderData, rule.idPath) : null) ??
        (rule.paramKey ? readNonEmptyString(leaf?.params?.[rule.paramKey]) : null);
      if (!recordId) continue;
      to = `${rule.to}/${encodeURIComponent(recordId)}`;
    }

    const [label, title] = rule.labels[locale];
    return { to, label, title };
  }

  return null;
}
