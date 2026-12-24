import { describe, expect, it } from "vitest";
import {
  constantTimeEqualHashedStrings,
  sha256Hex,
  toBase64Url,
} from "@/platform/security/encoding";
import { signAccessGrantToken, verifyAccessGrantToken } from "@/platform/security/grants";

const TEST_ENV = {
  SIGNING_SECRET: "unit-test-signing-secret-for-access-grants",
  BETTER_AUTH_SECRET: "unit-test-fallback-better-auth-secret-32chars",
};

describe("stateless HMAC-SHA256 access grant cookies", () => {
  it("round-trips event_passcode, publication, and exambank tokens with compact size", async () => {
    const nowMs = 1_750_000_000_000;
    const passcodeHash = await sha256Hex("secret-passcode-1");

    const eventToken = await signAccessGrantToken(TEST_ENV, {
      scope: "event_passcode",
      resource: "annual-ball-2026",
      passwordHash: passcodeHash,
      ttlSeconds: 3600,
      nowMs,
    });
    expect(eventToken.startsWith("v1.")).toBe(true);
    expect(eventToken.split(".")).toHaveLength(3);
    expect(eventToken.length).toBeLessThan(300);
    expect(
      await verifyAccessGrantToken(TEST_ENV, eventToken, {
        scope: "event_passcode",
        resource: "annual-ball-2026",
        nowMs: nowMs + 1000,
      }),
    ).toBe(passcodeHash);

    const pubToken = await signAccessGrantToken(TEST_ENV, {
      scope: "publication",
      resource: "members-journal",
      passwordHash: "pbkdf2_sha256$600000$saltsalt$hashedvalue",
      ttlSeconds: 3600,
      nowMs,
    });
    expect(
      await verifyAccessGrantToken(TEST_ENV, pubToken, {
        scope: "publication",
        resource: "members-journal",
        nowMs: nowMs + 1000,
      }),
    ).toBe("pbkdf2_sha256$600000$saltsalt$hashedvalue");

    const examToken = await signAccessGrantToken(TEST_ENV, {
      scope: "exambank",
      resource: "default",
      passwordHash: "pbkdf2_sha256$600000$examsalt$examhash",
      ttlSeconds: 3600,
      nowMs,
    });
    expect(
      await verifyAccessGrantToken(TEST_ENV, examToken, {
        scope: "exambank",
        resource: "default",
        nowMs: nowMs + 1000,
      }),
    ).toBe("pbkdf2_sha256$600000$examsalt$examhash");
  });

  it("rejects tampered payload and tampered signature", async () => {
    const nowMs = 1_750_000_000_000;
    const token = await signAccessGrantToken(TEST_ENV, {
      scope: "event_passcode",
      resource: "sitz-2026",
      passwordHash: await sha256Hex("pass-1"),
      ttlSeconds: 3600,
      nowMs,
    });
    const [version, encodedPayload, encodedSignature] = token.split(".");
    expect(version).toBe("v1");
    expect(encodedPayload).toBeTruthy();
    expect(encodedSignature).toBeTruthy();

    // Tamper payload with valid base64url JSON pointing to a different resource/hash
    const forgedPayload = toBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          s: "event_passcode",
          r: "other-event",
          h: await sha256Hex("forged"),
          exp: nowMs + 999_999,
        }),
      ),
    );
    expect(
      await verifyAccessGrantToken(TEST_ENV, `${version}.${forgedPayload}.${encodedSignature}`, {
        scope: "event_passcode",
        resource: "other-event",
        nowMs: nowMs + 1000,
      }),
    ).toBeNull();

    // Flip a character in the signature
    const sig = encodedSignature ?? "";
    const flippedLast = sig.endsWith("A") ? "B" : "A";
    const tamperedSig = `${sig.slice(0, -1)}${flippedLast}`;
    expect(
      await verifyAccessGrantToken(TEST_ENV, `${version}.${encodedPayload}.${tamperedSig}`, {
        scope: "event_passcode",
        resource: "sitz-2026",
        nowMs: nowMs + 1000,
      }),
    ).toBeNull();

    // Wrong signing secret fails verification
    expect(
      await verifyAccessGrantToken({ SIGNING_SECRET: "different-secret" }, token, {
        scope: "event_passcode",
        resource: "sitz-2026",
        nowMs: nowMs + 1000,
      }),
    ).toBeNull();
  });

  it("rejects wrong scope and wrong resource/slug", async () => {
    const nowMs = 1_750_000_000_000;
    const token = await signAccessGrantToken(TEST_ENV, {
      scope: "publication",
      resource: "collection-a",
      passwordHash: "hash-a",
      ttlSeconds: 3600,
      nowMs,
    });

    expect(
      await verifyAccessGrantToken(TEST_ENV, token, {
        scope: "event_passcode",
        resource: "collection-a",
        nowMs: nowMs + 1000,
      }),
    ).toBeNull();

    expect(
      await verifyAccessGrantToken(TEST_ENV, token, {
        scope: "exambank",
        resource: "collection-a",
        nowMs: nowMs + 1000,
      }),
    ).toBeNull();

    expect(
      await verifyAccessGrantToken(TEST_ENV, token, {
        scope: "publication",
        resource: "collection-b",
        nowMs: nowMs + 1000,
      }),
    ).toBeNull();
  });

  it("rejects expired tokens at and past the exp boundary", async () => {
    const nowMs = 1_750_000_000_000;
    const token = await signAccessGrantToken(TEST_ENV, {
      scope: "event_passcode",
      resource: "expiry-event",
      passwordHash: "hash-1",
      ttlSeconds: 60,
      nowMs,
    });

    expect(
      await verifyAccessGrantToken(TEST_ENV, token, {
        scope: "event_passcode",
        resource: "expiry-event",
        nowMs: nowMs + 59_999,
      }),
    ).toBe("hash-1");

    // Exact boundary exp === nowMs must be rejected (exp <= nowMs)
    expect(
      await verifyAccessGrantToken(TEST_ENV, token, {
        scope: "event_passcode",
        resource: "expiry-event",
        nowMs: nowMs + 60_000,
      }),
    ).toBeNull();

    expect(
      await verifyAccessGrantToken(TEST_ENV, token, {
        scope: "event_passcode",
        resource: "expiry-event",
        nowMs: nowMs + 61_000,
      }),
    ).toBeNull();
  });

  it("rejects malformed inputs and missing secrets", async () => {
    const expected = {
      scope: "exambank" as const,
      resource: "default",
      nowMs: 1_750_000_000_000,
    };

    for (const bad of [
      null,
      undefined,
      "",
      "not-a-token",
      "v1.onlytwo",
      "v1.a.b.c",
      "v2.e30.abc",
      "v1..abc",
      "v1.abc.",
      "v1.bad+char.abc",
      "v1.abc.bad/char",
      "v1.abc.padded=",
      `v1.${"a".repeat(2100)}.sig`,
    ]) {
      expect(await verifyAccessGrantToken(TEST_ENV, bad, expected)).toBeNull();
    }

    // Missing secrets fail closed on verify and throw on sign
    await expect(
      signAccessGrantToken(
        {},
        {
          scope: "exambank",
          resource: "default",
          passwordHash: "h",
          ttlSeconds: 60,
        },
      ),
    ).rejects.toThrow("SIGNING_SECRET or BETTER_AUTH_SECRET");

    const fallbackToken = await signAccessGrantToken(
      { BETTER_AUTH_SECRET: TEST_ENV.BETTER_AUTH_SECRET },
      {
        scope: "exambank",
        resource: "default",
        passwordHash: "fallback-hash",
        ttlSeconds: 60,
        nowMs: expected.nowMs,
      },
    );
    expect(
      await verifyAccessGrantToken(
        { BETTER_AUTH_SECRET: TEST_ENV.BETTER_AUTH_SECRET },
        fallbackToken,
        { ...expected, nowMs: expected.nowMs + 1000 },
      ),
    ).toBe("fallback-hash");
    expect(await verifyAccessGrantToken({}, fallbackToken, expected)).toBeNull();
  });

  it("invalidates grants immediately when the underlying password or passcode rotates", async () => {
    const nowMs = 1_750_000_000_000;
    const originalHash = await sha256Hex("old-passcode");
    const rotatedHash = await sha256Hex("new-passcode");

    const token = await signAccessGrantToken(TEST_ENV, {
      scope: "event_passcode",
      resource: "rotating-event",
      passwordHash: originalHash,
      ttlSeconds: 3600,
      nowMs,
    });

    const embeddedHash = await verifyAccessGrantToken(TEST_ENV, token, {
      scope: "event_passcode",
      resource: "rotating-event",
      nowMs: nowMs + 1000,
    });
    expect(embeddedHash).toBe(originalHash);
    expect(await constantTimeEqualHashedStrings(embeddedHash ?? "", originalHash)).toBe(true);
    expect(await constantTimeEqualHashedStrings(embeddedHash ?? "", rotatedHash)).toBe(false);
  });
});
