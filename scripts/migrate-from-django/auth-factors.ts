import { symmetricEncrypt } from "better-auth/crypto";
import type { DjangoDumpObject } from "./types";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function hexToBytes(rawHex: string): Uint8Array<ArrayBuffer> | null {
  const cleaned = rawHex.trim().replace(/^\\?x/i, "");
  if (cleaned.length === 0 || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return null;
  }
  const out = new Uint8Array(new ArrayBuffer(cleaned.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase32NoPad(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/**
 * Converts a Django `otp_totp.TOTPDevice.key` hex string into Better Auth's
 * imported-secret format (`base32:<RFC4648_BASE32>`). Better Auth strips the
 * `base32:` prefix and decodes the exact raw bytes for RFC 6238 HMAC-SHA1.
 */
export function djangoTotpHexKeyToBetterAuthPlainSecret(hexKey: string): string | null {
  const rawBytes = hexToBytes(hexKey);
  if (!rawBytes || rawBytes.length === 0) {
    return null;
  }
  return `base32:${bytesToBase32NoPad(rawBytes)}`;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

export function bytesToBase64UrlNoPad(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Decodes a Django `BinaryField` value from either `manage.py dumpdata` JSON
 * (standard Base64) or a PostgreSQL bytea hex string (`\x...`).
 */
export function decodeLegacyBinaryField(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) {
    return raw.length > 0 ? raw : null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\\?x[0-9a-fA-F]+$/i.test(trimmed)) {
    return hexToBytes(trimmed);
  }
  try {
    const standard = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const padded = standard + "=".repeat((4 - (standard.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

export function normalizeWebAuthnTransports(raw: unknown): string {
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim())
      .join(",");
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return normalizeWebAuthnTransports(parsed);
      } catch {
        return "";
      }
    }
    return trimmed
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .join(",");
  }
  return "";
}

export interface EncryptedTwoFactorEntry {
  devicePk: number | string;
  encryptedSecret: string;
  encryptedBackupCodes: string;
  backupCodeCount: number;
}

function asIntField(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asBoolField(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Encrypts confirmed Django `otp_totp.totpdevice` secrets and `otp_static.statictoken`
 * backup codes using Better Auth's `symmetricEncrypt` (`BETTER_AUTH_SECRET`) so
 * migrated authenticator apps and backup codes verify with zero re-enrollment.
 */
export async function encryptTwoFactorPayloadsForDump(
  objects: DjangoDumpObject[],
  betterAuthSecret: string,
): Promise<{
  byUserPk: Map<string, EncryptedTwoFactorEntry>;
  warnings: string[];
}> {
  const byUserPk = new Map<string, EncryptedTwoFactorEntry>();
  const warnings: string[] = [];

  if (!betterAuthSecret.trim()) {
    return { byUserPk, warnings };
  }

  // 1. Collect confirmed StaticDevice -> user PK mapping and StaticToken codes
  const confirmedStaticDeviceUser = new Map<string, string>();
  for (const obj of objects) {
    if (obj.model !== "otp_static.staticdevice") continue;
    if (!asBoolField(obj.fields.confirmed, false)) continue;
    const userPk = obj.fields.user;
    if (userPk === null || userPk === undefined) continue;
    confirmedStaticDeviceUser.set(String(obj.pk), String(userPk));
  }

  const backupCodesByUser = new Map<string, string[]>();
  for (const obj of objects) {
    if (obj.model !== "otp_static.statictoken") continue;
    const devicePk = obj.fields.device;
    const token = typeof obj.fields.token === "string" ? obj.fields.token.trim() : "";
    if (!token || devicePk === null || devicePk === undefined) continue;
    const userPk = confirmedStaticDeviceUser.get(String(devicePk));
    if (!userPk) continue;
    const list = backupCodesByUser.get(userPk) ?? [];
    if (!list.includes(token)) {
      list.push(token);
    }
    backupCodesByUser.set(userPk, list);
  }

  // 2. Collect confirmed TOTPDevice per user (latest standard 6-digit / 30s / t0=0 device wins)
  const totpByUser = new Map<string, { pk: number | string; plainSecret: string }>();
  for (const obj of objects) {
    if (obj.model !== "otp_totp.totpdevice") continue;
    if (!asBoolField(obj.fields.confirmed, false)) continue;
    const userPk = obj.fields.user;
    if (userPk === null || userPk === undefined) continue;

    const step = asIntField(obj.fields.step, 30);
    const digits = asIntField(obj.fields.digits, 6);
    const t0 = asIntField(obj.fields.t0, 0);
    if (step !== 30 || digits !== 6 || t0 !== 0) {
      warnings.push(
        `Skipped otp_totp.totpdevice pk=${obj.pk} for user pk=${String(userPk)}: non-standard TOTP parameters (step=${step}, digits=${digits}, t0=${t0}).`,
      );
      continue;
    }

    const rawKey = typeof obj.fields.key === "string" ? obj.fields.key : "";
    const plainSecret = djangoTotpHexKeyToBetterAuthPlainSecret(rawKey);
    if (!plainSecret) {
      warnings.push(
        `Skipped otp_totp.totpdevice pk=${obj.pk} for user pk=${String(userPk)}: invalid hex key.`,
      );
      continue;
    }

    const userKey = String(userPk);
    if (totpByUser.has(userKey)) {
      warnings.push(
        `Multiple confirmed otp_totp.totpdevice records found for user pk=${userKey}; keeping latest device pk=${obj.pk}.`,
      );
    }
    totpByUser.set(userKey, { pk: obj.pk, plainSecret });
  }

  for (const [userKey, totp] of totpByUser.entries()) {
    const codes = backupCodesByUser.get(userKey) ?? [];
    const [encryptedSecret, encryptedBackupCodes] = await Promise.all([
      symmetricEncrypt({ key: betterAuthSecret, data: totp.plainSecret }),
      symmetricEncrypt({ key: betterAuthSecret, data: JSON.stringify(codes) }),
    ]);
    byUserPk.set(userKey, {
      devicePk: totp.pk,
      encryptedSecret,
      encryptedBackupCodes,
      backupCodeCount: codes.length,
    });
  }

  return { byUserPk, warnings };
}
