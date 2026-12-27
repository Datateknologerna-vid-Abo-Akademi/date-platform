export type PermissionAction =
  | "view"
  | "add"
  | "change"
  | "delete"
  | "publish"
  | "review"
  | "sign"
  | "manage"
  | "manage_lifetime"
  | "manage_groups"
  | "disable_2fa"
  | "gdpr_export"
  | "gdpr_erase"
  | "revoke";

export type PermissionKind = "action" | "scope";

export type PermissionSpec = readonly [string, string] | readonly [string, string, PermissionKind];

export type PermissionKeyTemplate = `${string}.${string}.${PermissionAction}`;
