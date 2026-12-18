import { describe, expect, it } from "vitest";
import {
  bytesToBase32NoPad,
  bytesToBase64,
  bytesToBase64UrlNoPad,
  decodeLegacyBinaryField,
  djangoTotpHexKeyToBetterAuthPlainSecret,
  hexToBytes,
  normalizeWebAuthnTransports,
} from "../../scripts/migrate-from-django/auth-factors";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";

describe("Django 2FA & WebAuthn passkey migration helpers", () => {
  it("converts RFC 6238 Django hex TOTP key into Better Auth base32:<secret>", () => {
    // RFC 6238 test key ASCII "12345678901234567890"
    const hexKey = "3132333435363738393031323334353637383930";
    const bytes = hexToBytes(hexKey);
    expect(bytes).not.toBeNull();
    if (!bytes) return;
    expect(bytesToBase32NoPad(bytes)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(djangoTotpHexKeyToBetterAuthPlainSecret(hexKey)).toBe(
      "base32:GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    );
    expect(djangoTotpHexKeyToBetterAuthPlainSecret("not-hex!")).toBeNull();
  });

  it("decodes Django BinaryField values from both dumpdata Base64 and Postgres hex bytea", () => {
    const raw = new Uint8Array([0x01, 0x02, 0xfe, 0xff, 0xab]);
    const b64 = bytesToBase64(raw);
    const pgHex = "\\x0102feffab";

    expect(Array.from(decodeLegacyBinaryField(b64) ?? [])).toEqual([1, 2, 254, 255, 171]);
    expect(Array.from(decodeLegacyBinaryField(pgHex) ?? [])).toEqual([1, 2, 254, 255, 171]);
    expect(bytesToBase64UrlNoPad(raw)).toBe("AQL-_6s");
    expect(normalizeWebAuthnTransports(["internal", "hybrid"])).toBe("internal,hybrid");
    expect(normalizeWebAuthnTransports('["usb", "nfc"]')).toBe("usb,nfc");
  });

  it("imports confirmed passkeys synchronously and warns when TOTP devices lack BETTER_AUTH_SECRET", () => {
    const dump: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 501,
        fields: { email: "mfa@example.org", username: "mfauser", is_active: true },
      },
      {
        model: "otp_totp.totpdevice",
        pk: 1,
        fields: {
          user: 501,
          name: "default",
          confirmed: true,
          key: "3132333435363738393031323334353637383930",
          step: 30,
          digits: 6,
          t0: 0,
        },
      },
      {
        model: "django_otp_webauthn.webauthncredential",
        pk: 10,
        fields: {
          user: 501,
          name: "MacBook Touch ID",
          confirmed: true,
          credential_id: "AQIDBA==",
          public_key: "pQECAyYgASFYIA==",
          sign_count: 7,
          backup_eligible: true,
          backup_state: true,
          transports: ["internal", "hybrid"],
          aaguid: "00000000-0000-0000-0000-000000000000",
          created_at: "2026-01-10T10:00:00Z",
        },
      },
      {
        model: "django_otp_webauthn.webauthncredential",
        pk: 11,
        fields: {
          user: 501,
          name: "Unconfirmed Passkey",
          confirmed: false,
          credential_id: "BQYHCA==",
          public_key: "pQECAyYgASFYIA==",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(dump, "date", 1_760_000_000_000);
    expect(report.counts.passkeys).toBe(1);
    expect(report.counts.twoFactorDevices).toBe(0);
    expect(report.warnings.some((w) => w.includes("BETTER_AUTH_SECRET"))).toBe(true);
    const passkeyStmt = report.statements.find((s) => s.table === "passkey");
    expect(passkeyStmt?.sql).toContain("'AQIDBA'");
    expect(passkeyStmt?.sql).toContain("'pQECAyYgASFYIA=='");
    expect(passkeyStmt?.sql).toContain("'multiDevice'");
    expect(passkeyStmt?.sql).toContain("'internal,hybrid'");
  });
});
