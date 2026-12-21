# Security, Permissions, and Authorization

Overview of authentication boundaries, database-backed staff permissions, member entitlements, and platform security controls.

## Responsibility Boundary

| Layer | Owner | Covers |
| --- | --- | --- |
| Authentication | Better Auth (`src/platform/auth/`) | Passwords (scrypt + lazy Django `pbkdf2_sha256` upgrade), D1 sessions, reset tokens, username/email login, optional GitHub OAuth, TOTP 2FA, backup codes, WebAuthn passkeys, D1-backed auth rate limits |
| Staff authorization | Platform (`src/platform/permissions/`) | Typed permission catalogue, staff groups, direct grants, superuser bypass, object scopes, server guards, admin nav gating, audit log |
| Member entitlements | Platform (`membership_types`) | Permission profiles (`ordinary`, `freshman`, `non_voting`, `supporting`, `senior`), poll eligibility, archive eligibility |
| Agent / OAuth access | Platform (`src/features/agentaccess/`) | OAuth 2.1 + PKCE, hashed bearer tokens, scoped MCP tools, live actor permission reload, sanitized audit log |
| Public write protection | Platform (`src/platform/security/`) | Turnstile verification, atomic D1 lockouts (passcodes, passwords, room/attendance codes), Zod validation |
| Uploads & rich HTML | Platform + Backblaze B2 | Prefix-pinned presigned uploads, MIME/size allowlists, single-use finalize tokens, allowlisted rich HTML sanitizer |
| Transport & headers | Platform + Cloudflare | Explicit CSP, HSTS, `nosniff`, `DENY` framing, referrer/permissions/COOP headers, same-host WebSocket origin checks, log redaction |

## Staff Permissions and Groups

### Data Model (`src/platform/permissions/schema.ts`)

- `permissions`: Typed catalogue from `src/platform/permissions/catalogue.ts` using `<area>.<resource>.<action>` keys (`PermissionKey` union checked at compile time).
- `staff_groups`: Per-association named groups in D1 (`is_system = true` groups are protected against deletion and lockout).
- `staff_group_members`: Many-to-many link between `user` and `staff_groups` (single source of truth for group membership).
- `staff_group_permissions` / `member_permissions`: Group grants and superuser-managed direct grants.
- `admin_audit_log`: Append-only audit trail written atomically via `db.batch(...)` alongside group, permission, 2FA-disable, password-reset, and GDPR changes.
- `permission_seed_state`: Tracks one-time initial seeding so board edits in D1 stay authoritative unless `pnpm permissions:sync` is run with `--reset` or `--prune`.

### Resolution and Performance

1. Inactive users (`is_active = false`) have zero effective permissions and resolve as unauthenticated.
2. Effective permissions are the union of `staff_group_permissions` and `member_permissions`. Active superusers (`is_superuser = true`) bypass checks.
3. Admin access requires holding at least one action permission (excluding pure narrowing scopes) or `is_superuser`, plus an enrolled second factor when the association enables `requireStaffMfa` (opt-in, defaults off).
4. Every admin server function calls `requirePermission` or `requireAnyPermission` (`src/platform/auth/session.ts`), which also rejects permissions owned by disabled association feature flags.
5. Object scopes narrow authority without hardcoding group names (for example, `members.member.manage_lifetime` restricts member administration to lifetime accounts).
6. `getCurrentActor` loads user, profile, subscription, groups, and effective permissions in a single D1 `db.batch(...)` call against the D1 primary (never cached in KV/JWT/cookies so revocations take effect immediately). Individual `hasPermission` calls are in-memory `Set` lookups. Bearer-token endpoints reload live permissions on every request.

### Safety Invariants

- **CLI-only superuser elevation**: Superuser status can only be created, granted, or revoked via `pnpm createsuperuser` / `pnpm superuser`, never from the web UI.
- **Non-escalation**: Group managers cannot grant permissions they do not hold themselves (superusers excepted).
- **Lockout protection**: Atomic guards block removing or deactivating the last active superuser or the last active group manager.
- **Mechanical enforcement**: `tests/unit/guard-coverage.test.ts` checks that every admin server function calls a typed permission guard and that public `POST` server functions belong to the reviewed allowlist.

## Member Permission Profiles

Member entitlements live on `membership_types.permission_profile` (separate from staff permissions):

- `ordinary`: Full member access, including ordinary and voting polls.
- `freshman` (`Gulnäbb`): Member access; excluded from ordinary/voting polls and `hide_for_gulis` gallery/archive/exam content.
- `non_voting` (for example SF `Extra medlem`): Same as `ordinary` except excluded from ordinary/voting polls.
- `supporting`: Excluded from member-only polls and restricted gallery/exam content.
- `senior`: Member access aligned with legacy Django profile rules.

## Security Controls Summary

| Surface | Control | Implementation |
| --- | --- | --- |
| Credentials & sessions | Scrypt hashing, Django `pbkdf2_sha256` lazy upgrade, explicit trusted origins, secure/same-site cookies, `cf-connecting-ip`, atomic D1 auth rate limits | `src/platform/auth/{index,django-password,security-options,rate-limit}.ts` |
| MFA & passkeys | Better Auth TOTP + backup codes + WebAuthn passkeys; password reset preserves 2FA; opt-in `requireStaffMfa` redirects un-enrolled staff to `/members/security` | `src/platform/auth/{index,passkey,session}.ts` |
| HTTP headers | Explicit CSP, HSTS (HTTPS), `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, COOP | `src/platform/security/headers.ts`, `src/server.ts` |
| Uploads | Scope-pinned prefixes, traversal rejection, MIME/size allowlists, single-use owner-bound finalize tokens | `src/api/routes/uploads.ts`, `src/platform/storage/uploads.ts` |
| Rich HTML & logs | Allowlisted HTML sanitizer strips active tags/handlers/unsafe URLs; PII-scrubbed audit/error logs | `src/platform/security/{sanitize-html,redaction}.ts` |
| Caching & WebSockets | Authenticated/server-fn responses default to `private, no-store`; same-host origin check on WebSocket upgrades | `src/platform/cache/index.ts`, `src/server.ts` |
