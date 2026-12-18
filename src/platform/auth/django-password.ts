/**
 * Web Crypto verifier for Django's `pbkdf2_sha256$<iterations>$<salt>$<hash>` format.
 *
 * Allows migrating existing Django `members.Member` password hashes straight into
 * Better Auth's `account.password` column without forcing members to reset passwords.
 * On successful sign-in, callers can upgrade the stored hash to Better Auth's native
 * format via `hashPassword`.
 */
import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64ToBytes, bytesToBase64, constantTimeEqualBytes } from "@/platform/security/encoding";

const DJANGO_PBKDF2_PREFIX = "pbkdf2_sha256$";
const MAX_PBKDF2_ITERATIONS = 1_500_000;
/**
 * Cloudflare Workers' Web Crypto rejects PBKDF2 iteration counts above 100,000
 * with `NotSupportedError`. Django 5 and 6 default to 600,000-1,500,000, so a
 * legacy hash from a current Django deployment is above the limit. Derive those
 * with the pure-JS implementation instead: it takes roughly 1-2 seconds at 1.5M
 * iterations, which is acceptable for a one-time legacy sign-in.
 */
const WORKERS_PBKDF2_ITERATION_LIMIT = 100_000;

export interface ParsedDjangoPbkdf2Hash {
  algorithm: "pbkdf2_sha256";
  iterations: number;
  salt: string;
  digestBase64: string;
}

export function isDjangoPbkdf2Sha256Hash(encoded: string): boolean {
  return encoded.startsWith(DJANGO_PBKDF2_PREFIX);
}

export function parseDjangoPbkdf2Sha256Hash(encoded: string): ParsedDjangoPbkdf2Hash | null {
  if (!isDjangoPbkdf2Sha256Hash(encoded)) {
    return null;
  }

  const parts = encoded.split("$");
  if (parts.length !== 4) {
    return null;
  }

  const [algorithm, iterationsRaw, salt, digestBase64] = parts;
  if (algorithm !== "pbkdf2_sha256" || !iterationsRaw || !salt || !digestBase64) {
    return null;
  }

  const iterations = Number.parseInt(iterationsRaw, 10);
  if (!Number.isSafeInteger(iterations) || iterations <= 0 || iterations > MAX_PBKDF2_ITERATIONS) {
    return null;
  }

  return {
    algorithm: "pbkdf2_sha256",
    iterations,
    salt,
    digestBase64,
  };
}

/**
 * Encodes a password using Django's exact `pbkdf2_sha256` format.
 * Primarily useful for parity tests and deterministic migration fixtures.
 */
export async function hashDjangoPbkdf2Sha256(
  password: string,
  salt: string,
  iterations = 100_000,
): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: encoder.encode(salt),
      iterations,
    },
    keyMaterial,
    256,
  );

  return `pbkdf2_sha256$${iterations}$${salt}$${bytesToBase64(new Uint8Array(derivedBits))}`;
}

/**
 * Verifies a plaintext password against a Django `pbkdf2_sha256$<iter>$<salt>$<hash>` string.
 */
export async function verifyDjangoPbkdf2Sha256(
  password: string,
  encodedHash: string,
): Promise<boolean> {
  const parsed = parseDjangoPbkdf2Sha256Hash(encodedHash);
  if (!parsed) {
    return false;
  }

  const expectedDigest = base64ToBytes(parsed.digestBase64);
  if (expectedDigest?.byteLength !== 32) {
    return false;
  }

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  if (parsed.iterations <= WORKERS_PBKDF2_ITERATION_LIMIT) {
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: encoder.encode(parsed.salt),
        iterations: parsed.iterations,
      },
      keyMaterial,
      256,
    );
    return constantTimeEqualBytes(new Uint8Array(derivedBits), expectedDigest);
  }

  const derived = pbkdf2(sha256, encoder.encode(password), encoder.encode(parsed.salt), {
    c: parsed.iterations,
    dkLen: 32,
  });
  return constantTimeEqualBytes(derived, expectedDigest);
}
