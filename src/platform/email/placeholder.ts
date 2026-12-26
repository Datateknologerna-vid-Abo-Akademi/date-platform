/**
 * Helpers for non-routable RFC 2606 `.invalid` placeholder email addresses.
 *
 * Better Auth requires `user.email` to be `NOT NULL UNIQUE`, whereas legacy
 * Django imports, GDPR anonymization, and admin-created email-less accounts
 * may have no real contact email. All placeholder addresses use the reserved
 * `.invalid` TLD so outbound email delivery can reliably block them.
 */

export const NO_EMAIL_PLACEHOLDER_DOMAIN = "no-email.invalid";

/**
 * Returns true when an email address is empty, malformed without a domain, or
 * uses the RFC 2606 reserved `.invalid` TLD (such as `@legacy.invalid`,
 * `@no-email.invalid`, or `@anonymized.invalid`).
 */
export function isPlaceholderEmail(email: string | null | undefined): boolean {
  if (!email) return true;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return true;
  const atIndex = normalized.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === normalized.length - 1) {
    return true;
  }
  const domain = normalized.slice(atIndex + 1).replace(/\.+$/, "");
  return domain === "invalid" || domain.endsWith(".invalid");
}

/**
 * Generates a unique, syntactically valid, non-routable placeholder address
 * under `@no-email.invalid` for admin-created accounts without an email.
 */
export function generatePlaceholderEmail(seed?: string): string {
  const sanitizedSeed = seed
    ? seed
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48)
    : "";
  const token = sanitizedSeed || crypto.randomUUID();
  return `no-email-${token}@${NO_EMAIL_PLACEHOLDER_DOMAIN}`;
}

/**
 * Returns the email address for display, or `null` when it is a placeholder.
 */
export function getDisplayEmail(email: string | null | undefined): string | null {
  if (!email || isPlaceholderEmail(email)) return null;
  return email;
}

const ROUTABLE_EMAIL_RE =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/**
 * Returns the trimmed, lowercased email address when it is syntactically valid
 * and non-placeholder (routable), or `null` when it is missing, malformed, or
 * uses the reserved `.invalid` TLD (e.g. `@no-email.invalid`, `@legacy.invalid`).
 */
export function getValidAccountEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || isPlaceholderEmail(normalized)) {
    return null;
  }
  return ROUTABLE_EMAIL_RE.test(normalized) ? normalized : null;
}
