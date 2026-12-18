# Members, Auth & Permissions Contract (`src/features/members` + `src/platform/auth`)

Derived from DaTe 2.0 `docs/dev/members.md` and `core/settings/*.py`.

## Core Invariants

1. **Zero-Reset Password Migration**:
   - Legacy Django `pbkdf2_sha256$<iterations>$<salt>$<digest>` hashes are imported verbatim into Better Auth's `account.password` column.
   - `src/platform/auth/django-password.ts` verifies them using Web Crypto PBKDF2-SHA256 (with `@noble/hashes` fallback above the 100k Web Crypto iteration limit) + timing-safe comparison.
   - Successful login transparently upgrades the hash to Better Auth's native scrypt format.
2. **Database-Backed Group and Permission Authorization**:
   - Staff access and capabilities are governed by database-backed staff groups (`staff_groups`, `staff_group_members`, `staff_group_permissions`), optional superuser direct grants (`member_permissions`), and `is_superuser` (never a standalone `is_staff` column). See [permissions-and-groups.md](./permissions-and-groups.md).
   - Association-specific object scopes are expressed as permission keys (for example, `members.member.manage_lifetime` restricts member administration to lifetime `Evig SF:are` accounts).
3. **Membership Permission Profiles**:
   - `ordinary`: full member access including voting in ordinary/voting polls.
   - `freshman` (`Gulnäbb`): member access, excluded from ordinary/voting polls.
   - `non_voting` (SF `Extra medlem`): identical to `ordinary` for events, archive, publications, and member pages, but excluded from `ordinary_members` and `voting_members` polls.
4. **Archive Eligibility**:
   - When `association.features.archiveRequiresEligibility` is enabled (`sf`), archive & exam bank require `member_profiles.archive_access_eligible = true`.
5. **Two-Factor Authentication & Passkeys**:
   - Better Auth `twoFactor` plugin provides TOTP + backup codes. The official `@better-auth/passkey` plugin provides browser registration and passwordless sign-in against the `passkey` table, with RP ID and origin derived from the association auth URL.
   - Password reset MUST NOT wipe 2FA credentials.
   - Login handles the Better Auth `twoFactorRedirect` response: the credential form is replaced by a TOTP or backup-code challenge, and no session exists until the challenge succeeds.
   - Members enable or disable TOTP from `/members/profile` with their current password. Setup renders the QR code locally and shows the secret, downloadable backup codes, and a confirmation code field. The account is only marked enabled after the first valid code.
   - Imported Django members whose TOTP devices cannot be decrypted are not silently treated as verified. They sign in without a second factor and should be prompted to re-enroll.
   - `/members/security` registers, lists, renames, and removes Better Auth passkeys with a last-login-method guard, regenerates Better Auth backup codes with password confirmation when 2FA is enabled, and links or unlinks GitHub.
   - A verified WebAuthn assertion updates the matching credential’s `last_used_at`, including for authenticators that keep a zero counter. Renaming and registering do not count as use. Preserve the newest timestamp on repeated Django imports.
   - `/login` offers passkey sign-in beside the password form. The legacy `passkey_credentials` table is retained for backward compatibility and GDPR export, but new browser passkeys use the plugin table.
6. **Account Lifecycle**:
   - Public signup requires register consent. D1 supplies membership types subject to association restrictions. HF and SF use the Hemort label. SF omits phone, street address, postal code and country.
   - Active certificates use the supporting permission profile for the orange banner and display expiry when available. The weekday icon follows Helsinki time.
   - Password reset requests flow through Better Auth `requestPasswordReset` to the shared email adapter; the emailed link resolves to `/reset-password?token=...`.
   - The token is single use and expires after one hour. Resetting a password changes only the credential hash.
   - A session whose `user.is_active` is false resolves as unauthenticated, so a pending or deactivated account cannot reach member or staff server functions.
   - Board approval of a pending account queues the activation email to the member.
7. **GDPR Parity**:
   - Case-insensitive export & erasure by email across `user`, `member_profiles`, `subscription_payments`, `event_attendees`, and `alumni` records, with `--dry-run` preview.
