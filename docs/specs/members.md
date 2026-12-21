# Members & Authentication Spec (`src/features/members`, `src/platform/auth`)

For staff groups, permission resolution, and member permission profiles, see [docs/security.md](../security.md).

## Legacy Password Migration

- Imported Django `pbkdf2_sha256$<iterations>$<salt>$<digest>` hashes live in Better Auth `account.password` and verify via `src/platform/auth/django-password.ts` (Web Crypto PBKDF2-SHA256, with `@noble/hashes` fallback above the 100k Web Crypto iteration limit, and timing-safe comparison).
- Successful sign-in transparently upgrades the hash to Better Auth native scrypt.

## Two-Factor Authentication & Passkeys

- Better Auth `twoFactor` provides TOTP + backup codes; `@better-auth/passkey` provides browser registration and passwordless sign-in against `passkey` (RP ID and origin derived from the association auth URL).
- Password reset must never wipe 2FA credentials.
- Login handles `twoFactorRedirect` by replacing the credential form with a TOTP/backup-code challenge; no session exists until the challenge succeeds.
- TOTP enrollment on `/members/profile` requires the current password and only activates after verifying a valid code. Imported Django TOTP devices that fail decryption are never silently marked verified.
- `/members/security` manages passkeys (with a last-login-method guard), backup code regeneration (requiring password), and GitHub linking. Verified WebAuthn assertions update `last_used_at` (including zero-counter authenticators); renaming and registering do not.

## Account Lifecycle & GDPR

- Public signup requires register consent and uses D1 membership types plus association-configured contact fields.
- Active sessions whose `user.is_active` is false resolve as unauthenticated. Board approval of a pending account queues the activation email.
- Password reset links (`/reset-password?token=...`) are single-use with a 1-hour expiry and update only the credential hash.
- Member certificates follow Europe/Helsinki time for the weekday icon and use the supporting permission profile for the orange banner.
- GDPR export and erasure operate case-insensitively by email across all PII-bearing tables tracked in `GDPR_TABLE_MANIFEST` (`tests/unit/gdpr-coverage.test.ts`), with dry-run preview support.
