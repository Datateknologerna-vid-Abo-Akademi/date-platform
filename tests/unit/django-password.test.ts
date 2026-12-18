import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { describe, expect, it } from "vitest";
import {
  hashDjangoPbkdf2Sha256,
  isDjangoPbkdf2Sha256Hash,
  parseDjangoPbkdf2Sha256Hash,
  verifyDjangoPbkdf2Sha256,
} from "@/platform/auth/django-password";

describe("Django pbkdf2_sha256 password migration verifier", () => {
  it("verifies a Django-formatted pbkdf2_sha256 hash", async () => {
    const encoded = await hashDjangoPbkdf2Sha256(
      "correct-horse-battery-staple",
      "aBcDeFgHiJkL",
      10_000,
    );
    expect(isDjangoPbkdf2Sha256Hash(encoded)).toBe(true);

    const parsed = parseDjangoPbkdf2Sha256Hash(encoded);
    expect(parsed).toMatchObject({
      algorithm: "pbkdf2_sha256",
      iterations: 10_000,
      salt: "aBcDeFgHiJkL",
    });

    await expect(verifyDjangoPbkdf2Sha256("correct-horse-battery-staple", encoded)).resolves.toBe(
      true,
    );
    await expect(verifyDjangoPbkdf2Sha256("wrong-password", encoded)).resolves.toBe(false);
  });

  it("verifies a modern Django hash above the Workers Web Crypto iteration cap", async () => {
    const salt = "modernDjangoSalt";
    const iterations = 100_001;
    const digest = pbkdf2(
      sha256,
      new TextEncoder().encode("modern-django-password"),
      new TextEncoder().encode(salt),
      { c: iterations, dkLen: 32 },
    );
    const encoded = `pbkdf2_sha256$${iterations}$${salt}$${Buffer.from(digest).toString("base64")}`;

    await expect(verifyDjangoPbkdf2Sha256("modern-django-password", encoded)).resolves.toBe(true);
    await expect(verifyDjangoPbkdf2Sha256("wrong-password", encoded)).resolves.toBe(false);
  });

  it("rejects malformed or non-Django hashes safely", async () => {
    expect(isDjangoPbkdf2Sha256Hash("scrypt$abc$def")).toBe(false);
    await expect(verifyDjangoPbkdf2Sha256("secret", "pbkdf2_sha256$0$salt$bad")).resolves.toBe(
      false,
    );
    await expect(
      verifyDjangoPbkdf2Sha256("secret", "pbkdf2_sha256$notanumber$salt$abc"),
    ).resolves.toBe(false);
    await expect(verifyDjangoPbkdf2Sha256("secret", "not-a-hash")).resolves.toBe(false);
  });
});
