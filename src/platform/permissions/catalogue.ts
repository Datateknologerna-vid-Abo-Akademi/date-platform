import { FEATURE_MANIFESTS, type FeaturePermissionKey } from "@/features/registry";
import type {
  PermissionAction,
  PermissionKeyTemplate,
  PermissionKind,
  PermissionSpec,
} from "./types";

export type { PermissionAction, PermissionKind } from "./types";

/**
 * Always-on core permissions not owned by a toggleable feature manifest
 * (member registry, agent access OAuth/tokens, and system RBAC/audit).
 *
 * Feature permissions live in each slice's `src/features/<name>/feature.ts`.
 */
const CORE_PERMISSION_MAP = {
  "members.member.view": ["View members", "View the member registry and member profiles."],
  "members.member.add": ["Add members", "Create member accounts in the admin."],
  "members.member.change": [
    "Edit members",
    "Edit member profiles, status, and membership details.",
  ],
  "members.member.manage_groups": [
    "Manage member groups",
    "Assign members to and remove members from staff groups.",
  ],
  "members.member.disable_2fa": [
    "Disable member 2FA",
    "Remove a member's 2FA TOTP device and backup codes for account recovery.",
  ],
  "members.member.gdpr_export": [
    "Export member GDPR data",
    "Download a GDPR data portability export for a member.",
  ],
  "members.member.gdpr_erase": [
    "Erase member GDPR data",
    "Anonymize and erase personal data for a member under GDPR.",
  ],
  "members.member.manage_lifetime": [
    "Scope: lifetime members only",
    "Narrows member viewing and editing to the association's configured lifetime membership type and blocks adding members or changing membership type.",
    "scope",
  ],
  "members.membership_type.view": [
    "View membership types",
    "View membership types and their permission profiles.",
  ],
  "members.membership_type.add": ["Add membership types", "Create new membership types."],
  "members.membership_type.change": [
    "Edit membership types",
    "Rename membership types and change their permission profiles.",
  ],
  "members.membership_type.delete": ["Delete membership types", "Delete unused membership types."],
  "members.subscription.view": ["View subscriptions", "View membership subscription plans."],
  "members.subscription.add": ["Add subscriptions", "Create membership subscription plans."],
  "members.subscription.change": [
    "Edit subscriptions",
    "Edit membership subscription plans and pricing.",
  ],
  "members.subscription.delete": [
    "Delete subscriptions",
    "Delete unused membership subscription plans.",
  ],
  "members.payment.view": [
    "View subscription payments",
    "View recorded member subscription payments.",
  ],
  "members.payment.add": ["Add subscription payments", "Record subscription payments for members."],
  "members.payment.change": [
    "Edit subscription payments",
    "Edit recorded member subscription payment dates.",
  ],
  "members.payment.delete": [
    "Delete subscription payments",
    "Delete recorded member subscription payments.",
  ],
  "agentaccess.client.view": [
    "View OAuth clients",
    "View registered OAuth 2.1 clients and dynamic client registration settings.",
  ],
  "agentaccess.client.add": [
    "Add OAuth clients",
    "Register new OAuth 2.1 clients for MCP / agent integrations.",
  ],
  "agentaccess.client.change": [
    "Edit OAuth clients",
    "Edit OAuth clients, redirect URIs, scopes, and dynamic client registration settings.",
  ],
  "agentaccess.client.delete": [
    "Delete OAuth clients",
    "Delete registered OAuth clients and revoke their issued tokens.",
  ],
  "agentaccess.token.view": [
    "View agent tokens",
    "View personal and OAuth agent access tokens issued across members.",
  ],
  "agentaccess.token.revoke": [
    "Revoke agent tokens",
    "Revoke active agent access tokens from the admin workbench.",
  ],
  "agentaccess.audit.view": [
    "View agent audit log",
    "Inspect MCP tool calls and agent token revocation logs.",
  ],
  "system.group.view": ["View staff groups", "View staff groups and their permission assignments."],
  "system.group.manage": [
    "Manage staff groups",
    "Create, edit, and delete staff groups and update group permissions.",
  ],
  "system.permission.view": [
    "View permission catalogue",
    "View the read-only permission catalogue.",
  ],
  "system.audit.view": [
    "View admin audit log",
    "View audit log entries for group, permission, and member changes.",
  ],
} as const satisfies Record<PermissionKeyTemplate, PermissionSpec>;

type CorePermissionKey = keyof typeof CORE_PERMISSION_MAP;

export type PermissionKey = FeaturePermissionKey | CorePermissionKey;

export interface PermissionDefinition {
  readonly key: PermissionKey;
  readonly area: string;
  readonly resource: string;
  readonly action: PermissionAction;
  readonly label: string;
  readonly description: string;
  readonly kind: PermissionKind;
}

function buildPermissionCatalogue(): readonly PermissionDefinition[] {
  const entries: PermissionDefinition[] = [];
  const seen = new Set<string>();
  const appendMap = (map: Readonly<Record<string, PermissionSpec>>) => {
    for (const [key, [label, description, kind]] of Object.entries(map)) {
      if (seen.has(key)) {
        throw new Error(`Duplicate permission key "${key}" in PERMISSION_CATALOGUE.`);
      }
      seen.add(key);
      const [area, resource, action] = key.split(".") as [string, string, PermissionAction];
      entries.push({
        key: key as PermissionKey,
        area,
        resource,
        action,
        label,
        description,
        kind: kind ?? "action",
      });
    }
  };

  for (const manifest of FEATURE_MANIFESTS) {
    if (manifest.permissions) {
      appendMap(manifest.permissions);
    }
  }
  appendMap(CORE_PERMISSION_MAP);

  return entries;
}

export const PERMISSION_CATALOGUE: readonly PermissionDefinition[] = buildPermissionCatalogue();

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_CATALOGUE.map(
  (entry) => entry.key,
);

export const PERMISSION_BY_KEY: ReadonlyMap<PermissionKey, PermissionDefinition> = new Map(
  PERMISSION_CATALOGUE.map((entry) => [entry.key, entry]),
);

const PERMISSION_KEY_SET: ReadonlySet<string> = new Set(ALL_PERMISSION_KEYS);

export function isPermissionKey(key: string): key is PermissionKey {
  return PERMISSION_KEY_SET.has(key);
}

export const ACTION_PERMISSION_KEYS: ReadonlySet<PermissionKey> = new Set(
  PERMISSION_CATALOGUE.filter((entry) => entry.kind === "action").map((entry) => entry.key),
);

/**
 * Returns true when `permissions` contains at least one action permission
 * (excluding pure narrowing scopes such as `members.member.manage_lifetime`).
 */
export function hasAnyActionPermission(
  permissions: Iterable<PermissionKey> | null | undefined,
): boolean {
  if (!permissions) return false;
  for (const key of permissions) {
    if (ACTION_PERMISSION_KEYS.has(key)) return true;
  }
  return false;
}

export function getAllStandardPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && entry.area !== "system",
  ).map((entry) => entry.key);
}

export function getAllExceptMembersPermissionKeys(): PermissionKey[] {
  return getAllStandardPermissionKeys().filter((key) => !key.startsWith("members."));
}

export function getGallerySeedPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && entry.area === "gallery",
  ).map((entry) => entry.key);
}

export function getVoteCounterSeedPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && (entry.area === "polls" || entry.area === "attendance"),
  ).map((entry) => entry.key);
}
