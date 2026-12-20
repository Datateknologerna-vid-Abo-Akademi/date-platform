import type { AssociationConfig } from "@associations/schema";
import {
  type AuthActor,
  canAccessAdmin,
  hasAnyPermission,
  type PermissionKey,
} from "@/platform/permissions";

export const MCP_SUPPORTED_VERSIONS = ["2025-06-18", "2026-07-28"] as const;
export const MCP_MAX_BODY_BYTES = 256 * 1024;

/**
 * Permanently excluded apps that NEVER expose MCP scopes or tools
 * (parity with `agentaccess/tests/test_scopes_and_privacy.py`).
 */
export const FORBIDDEN_MCP_APPS = new Set([
  "harassment",
  "feedback",
  "alumni",
  "admin",
  "auth",
  "sessions",
  "oauth2_provider",
  "agentaccess",
]);

export type ScopeAction = "read" | "write" | "delete";

export interface ExposedAppDefinition {
  app: string;
  featureFlag?: keyof AssociationConfig["features"];
  actions: ScopeAction[];
}

const EXPOSED_APP_DEFINITIONS: ExposedAppDefinition[] = [
  { app: "news", featureFlag: "news", actions: ["read", "write", "delete"] },
  { app: "staticpages", featureFlag: "pages", actions: ["read", "write", "delete"] },
  { app: "events", featureFlag: "events", actions: ["read"] },
  { app: "polls", featureFlag: "polls", actions: ["read"] },
  { app: "booking", featureFlag: "booking", actions: ["read"] },
  { app: "expenses", featureFlag: "expenses", actions: ["read"] },
  { app: "attendance", featureFlag: "attendance", actions: ["read"] },
  { app: "ctf", featureFlag: "ctf", actions: ["read", "write", "delete"] },
  { app: "gallery", featureFlag: "gallery", actions: ["read"] },
  { app: "publications", featureFlag: "publications", actions: ["read"] },
  { app: "members", actions: ["read", "write"] },
  { app: "ads", featureFlag: "ads", actions: ["read", "write", "delete"] },
  { app: "archive", featureFlag: "archive", actions: ["read"] },
  { app: "billing", featureFlag: "billing", actions: ["read"] },
  { app: "exambank", featureFlag: "exambank", actions: ["read"] },
  { app: "functionaries", featureFlag: "functionaries", actions: ["read", "write"] },
  { app: "instagram", featureFlag: "instagram", actions: ["read", "write", "delete"] },
  { app: "lucia", featureFlag: "lucia", actions: ["read", "write"] },
];

export function getExposedAppLabels(association: AssociationConfig): string[] {
  return EXPOSED_APP_DEFINITIONS.filter((def) => {
    if (FORBIDDEN_MCP_APPS.has(def.app)) return false;
    if (def.featureFlag && !association.features[def.featureFlag]) return false;
    return true;
  }).map((def) => def.app);
}

export function getAllScopeDescriptions(association: AssociationConfig): Record<string, string> {
  const exposed = new Set(getExposedAppLabels(association));
  const out: Record<string, string> = {};
  for (const def of EXPOSED_APP_DEFINITIONS) {
    if (!exposed.has(def.app)) continue;
    for (const action of def.actions) {
      out[`${action}:${def.app}`] = `${action} access to ${def.app}`;
    }
  }
  return out;
}

const SCOPE_REQUIRED_PERMISSIONS: Record<string, readonly PermissionKey[]> = {
  "read:news": ["news.post.view"],
  "write:news": ["news.post.add", "news.post.change"],
  "delete:news": ["news.post.delete"],
  "read:staticpages": ["pages.page.view", "pages.navigation.view"],
  "write:staticpages": ["pages.page.add", "pages.page.change"],
  "delete:staticpages": ["pages.page.delete"],
  "read:events": ["events.event.view", "events.registration.view"],
  "read:polls": ["polls.poll.view"],
  "read:booking": ["booking.booking.view", "booking.room.view"],
  "read:expenses": ["expenses.claim.view"],
  "read:attendance": ["attendance.event.view"],
  "read:ctf": ["ctf.event.view", "ctf.flag.view"],
  "write:ctf": ["ctf.event.add", "ctf.event.change", "ctf.flag.add"],
  "delete:ctf": ["ctf.flag.delete"],
  "read:gallery": ["gallery.album.view"],
  "read:publications": ["publications.collection.view", "publications.file.view"],
  "read:members": ["members.member.view"],
  "write:members": ["members.member.change"],
  "read:ads": ["ads.banner.view"],
  "write:ads": ["ads.banner.change"],
  "delete:ads": ["ads.banner.change"],
  "read:archive": ["archive.collection.view", "archive.document.view"],
  "read:billing": ["billing.config.view", "billing.invoice.view"],
  "read:exambank": ["exambank.archive.view", "exambank.file.view"],
  "read:functionaries": ["functionaries.role.view", "functionaries.assignment.view"],
  "write:functionaries": [
    "functionaries.role.add",
    "functionaries.role.change",
    "functionaries.assignment.add",
  ],
  "read:instagram": ["instagram.embed.view"],
  "write:instagram": ["instagram.embed.change"],
  "delete:instagram": ["instagram.embed.change"],
  "read:lucia": ["lucia.candidate.view"],
  "write:lucia": ["lucia.candidate.change"],
};

export function canActorUseAgentAccess(actor: AuthActor | null): boolean {
  if (!actor?.isActive) return false;
  if (!canAccessAdmin(actor)) return false;
  if (actor.twoFactorEnabled && !actor.twoFactorVerified) return false;
  return true;
}

export function getGrantableScopeDescriptionsForActor(
  actor: AuthActor | null,
  association: AssociationConfig,
): Record<string, string> {
  if (!canActorUseAgentAccess(actor)) {
    return {};
  }
  const all = getAllScopeDescriptions(association);
  const out: Record<string, string> = {};
  for (const [scope, description] of Object.entries(all)) {
    const required = SCOPE_REQUIRED_PERMISSIONS[scope];
    if (!required || hasAnyPermission(actor, required)) {
      out[scope] = description;
    }
  }
  return out;
}

export function filterGrantableScopesForActor(
  scopes: readonly string[],
  actor: AuthActor | null,
  association: AssociationConfig,
): string[] {
  const grantable = getGrantableScopeDescriptionsForActor(actor, association);
  return Array.from(new Set(scopes.filter((scope) => scope in grantable)));
}

export function hasScopePermissionForActor(actor: AuthActor | null, scope: string): boolean {
  if (!canActorUseAgentAccess(actor)) return false;
  const required = SCOPE_REQUIRED_PERMISSIONS[scope];
  if (!required) return false;
  return hasAnyPermission(actor, required);
}

export function parseAgentScope(
  rawScope: string,
  association: AssociationConfig,
): { action: ScopeAction; app: string } | null {
  const parts = rawScope.trim().split(":");
  if (parts.length !== 2) return null;
  const [action, app] = parts;
  if (!action || !app) return null;
  if (action !== "read" && action !== "write" && action !== "delete") return null;
  if (FORBIDDEN_MCP_APPS.has(app)) return null;

  const def = EXPOSED_APP_DEFINITIONS.find((d) => d.app === app);
  if (!def) return null;
  if (def.featureFlag && !association.features[def.featureFlag]) return null;
  if (!def.actions.includes(action)) return null;
  return { action, app };
}

export interface ScopeGroup {
  app: string;
  scopes: string[];
}

export function groupScopesByApp(scopes: readonly string[]): ScopeGroup[] {
  const groups = new Map<string, string[]>();
  for (const scope of scopes) {
    const parts = scope.split(":");
    const app = parts.length === 2 && parts[1] ? parts[1] : "other";
    const list = groups.get(app);
    if (list) {
      if (!list.includes(scope)) list.push(scope);
    } else {
      groups.set(app, [scope]);
    }
  }
  const actionRank = (scope: string): number => {
    if (scope.startsWith("read:")) return 0;
    if (scope.startsWith("write:")) return 1;
    if (scope.startsWith("delete:")) return 2;
    return 3;
  };
  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([app, appScopes]) => ({
      app,
      scopes: [...appScopes].sort((a, b) => actionRank(a) - actionRank(b) || a.localeCompare(b)),
    }));
}
