# Permissions and Groups Contract (`src/platform/permissions`)

Database-backed staff authorization contract for DaTe Platform 3.0. For the full security control map and verification inventory, see [permissions-and-security-map.md](./permissions-and-security-map.md).

## 1. Model

- **Permissions (`permissions`)**: Typed catalogue in [catalogue.ts](../src/platform/permissions/catalogue.ts) using `<area>.<resource>.<action>` keys (action permissions plus object scopes such as `members.member.manage_lifetime`). Unknown keys fail TypeScript checking via the `PermissionKey` union.
- **Staff groups (`staff_groups`)**: Per-association named groups stored in D1. System groups (`is_system = true`) are protected against deletion and accidental lockout.
- **Group memberships (`staff_group_members`)**: Many-to-many links between `user` and `staff_groups` (the single source of truth for staff group membership).
- **Group grants (`staff_group_permissions`)**: Permission keys granted to each staff group.
- **Direct member grants (`member_permissions`)**: Superuser-managed direct permission grants on individual members.
- **Audit log (`admin_audit_log`)**: Append-only record written atomically via `db.batch(...)` alongside every group, membership, permission, 2FA-disable, password-reset, and GDPR mutation.
- **Seed state (`permission_seed_state`)**: Tracks one-time initial association seeding so subsequent board edits in D1 remain authoritative.

## 2. Resolution Rules

1. Inactive users (`is_active = false`) have zero effective permissions and cannot access member or admin surfaces.
2. Effective permissions are the union of `staff_group_permissions` (across the user's `staff_group_members` rows) and `member_permissions`.
3. Active superusers (`is_superuser = true`) bypass permission checks.
4. Admin access is derived automatically from holding at least one action permission (excluding pure narrowing scopes) or `is_superuser`, plus an enrolled second factor when the association enables `requireStaffMfa`.
5. Every admin server function is guarded by `requirePermission` or `requireAnyPermission` from [session.ts](../src/platform/auth/session.ts), which also enforces the association's feature flags for the requested area.
6. Object scopes narrow authority without hardcoding group names in business logic (for example, `members.member.manage_lifetime` restricts member administration to lifetime `Evig SF:are` accounts unless full `members.member.view` without the scope applies).

## 3. Runtime Performance Contract

- `getCurrentActor` resolves the Better Auth session and then executes one `db.batch(...)` call fetching the user row, member profile, membership type, active subscription (`EXISTS`), staff group names, and effective permission keys into an in-memory `Set`.
- Individual `hasPermission` / `requirePermission` calls execute zero D1 queries.
- Permission reads always target the D1 primary so revocations take effect immediately.
- Bearer-token surfaces (Agent Access / OAuth MCP) reload live actor permissions on every request rather than trusting cached scopes.

## 4. Seeding and Django Migration

- `pnpm permissions:sync` ([seed.ts](../src/platform/permissions/seed.ts)) seeds each association's initial groups once from code definitions; subsequent runs do not overwrite board edits unless `--reset` or `--prune` is passed explicitly.
- Django imports map `auth.group`, `auth.permission`, `members.member_groups`, and `members.member_user_permissions` directly into `staff_groups`, `staff_group_members`, `staff_group_permissions`, and `member_permissions`, translating legacy Django codenames via the catalogue's alias map.

## 5. Member Permission Profiles

Member-facing entitlements remain separate from staff permissions and live on `membership_types.permission_profile`:

- `ordinary`: Full member access including ordinary and voting polls.
- `freshman` (`Gulnäbb`): Member access; excluded from ordinary/voting polls and `hide_for_gulis` gallery/archive/exam content.
- `non_voting` (SF `Extra medlem`): Same as `ordinary` except excluded from ordinary/voting polls.
- `supporting`: Excluded from member-only polls and gallery/exam bank content where restricted.
- `senior`: Member access aligned with legacy Django profile rules.

## 6. Safety Invariants

- Non-escalation: a group manager cannot grant permissions they do not hold themselves (superusers excepted).
- CLI-only superuser elevation: superuser status cannot be granted or revoked from the web admin UI or `updateAdminMemberFn`; operators use `pnpm createsuperuser` / `pnpm superuser <create|grant|revoke|list>` with explicit confirmation and audit logging.
- Last-superuser protection: atomic guards prevent deactivating, demoting, or revoking the last active superuser.
- Last-group-manager protection: atomic guards prevent removing the last active manager of `settings.group.*` / `members.member.manage_groups`.
- Static guard coverage: [guard-coverage.test.ts](../tests/unit/guard-coverage.test.ts) verifies that every admin server function calls a typed permission guard and that removed legacy helpers (`requireStaffActor`, `canManageResource`, `isStaffActor`) do not reappear.
