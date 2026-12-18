import { describe, expect, it } from "vitest";
import { isSafeOauthRedirectUri } from "@/features/agentaccess/policy";
import { validateWebAuthnOrigin } from "@/platform/auth/passkey";
import {
  helsinkiDateAndMinutes,
  helsinkiDateKey,
  helsinkiLocalToIso,
} from "@/platform/i18n/helsinki-time";
import { escapeIcsText, foldIcsLine, formatIcsUtc } from "@/platform/ics";
import { hostnameFromHostHeader, isLocalHostname } from "@/platform/routing/local-host";
import { getCookieNames, parseCookiePairs, readCookieValue } from "@/platform/security/cookies";
import { escapeCsvCell } from "@/platform/security/csv";
import {
  base64ToBytes,
  bytesToBase64,
  constantTimeEqual,
  constantTimeEqualBytes,
  constantTimeEqualHashedStrings,
  fromBase64Url,
  fromBase64UrlSafe,
  hmacSha256,
  randomHex,
  sha256Hex,
  toBase64Url,
  toHex,
} from "@/platform/security/encoding";

describe("shared cookie helpers", () => {
  it("reads percent-decoded cookies and preserves equals signs in values", () => {
    expect(
      readCookieValue("theme=dark; exambank_unlock=abc%20def; other=1", "exambank_unlock"),
    ).toBe("abc def");
    expect(readCookieValue("token=a=b=c", "token")).toBe("a=b=c");
    expect(readCookieValue("empty=", "empty")).toBe("");
    expect(readCookieValue("theme=dark", "exambank_unlock")).toBeNull();
    expect(readCookieValue(null, "theme")).toBeNull();
  });

  it("returns null for malformed percent-encoding without throwing", () => {
    expect(readCookieValue("unlock=%E0%A4%A", "unlock")).toBeNull();
    expect(readCookieValue("broken=%E0%A4%A; theme=dark", "theme")).toBe("dark");
    expect(readCookieValue("novalue", "novalue")).toBeNull();
  });

  it("parses raw pairs and cookie names for cache and session checks", () => {
    expect(parseCookiePairs("a=1; b=x=y; empty=; =bad; novalue")).toEqual([
      { name: "a", rawValue: "1" },
      { name: "b", rawValue: "x=y" },
      { name: "empty", rawValue: "" },
    ]);
    expect(getCookieNames("PARAGLIDE_LOCALE=sv; malformed")).toEqual([
      "PARAGLIDE_LOCALE",
      "malformed",
    ]);
    expect(getCookieNames(null)).toEqual([]);
  });
});

describe("shared local host helper", () => {
  it("extracts hostnames from Host headers, including bracketed IPv6", () => {
    expect(hostnameFromHostHeader("LOCALHOST:5173")).toBe("localhost");
    expect(hostnameFromHostHeader("[::1]:8787")).toBe("[::1]");
    expect(hostnameFromHostHeader("localhost.evil.example")).toBe("localhost.evil.example");
    expect(hostnameFromHostHeader(null)).toBe("");
  });

  it("accepts loopback and reserved localhost names while rejecting spoofed names", () => {
    expect(isLocalHostname("localhost")).toBe(true);
    expect(isLocalHostname("127.0.0.1")).toBe(true);
    expect(isLocalHostname("[::1]")).toBe(true);
    expect(isLocalHostname("::1")).toBe(true);
    expect(isLocalHostname("preview.localhost")).toBe(true);
    expect(isLocalHostname("localhost.evil.com")).toBe(false);
    expect(isLocalHostname("127.0.0.1.evil.com")).toBe(false);
    expect(isLocalHostname("evil.com")).toBe(false);
    expect(isLocalHostname("")).toBe(false);
  });

  it("supports stricter loopback-only checks for auth and redirect surfaces", () => {
    expect(isLocalHostname("localhost", { allowSubdomains: false })).toBe(true);
    expect(isLocalHostname("[::1]", { allowSubdomains: false })).toBe(true);
    expect(isLocalHostname("preview.localhost", { allowSubdomains: false })).toBe(false);
    expect(isLocalHostname("[::1]", { allowSubdomains: false, allowIpv6Loopback: false })).toBe(
      false,
    );
    expect(isLocalHostname("localhost", { allowSubdomains: false, allowIpv6Loopback: false })).toBe(
      true,
    );

    expect(isSafeOauthRedirectUri("http://localhost:8788/callback")).toBe(true);
    expect(isSafeOauthRedirectUri("http://[::1]:8788/callback")).toBe(true);
    expect(isSafeOauthRedirectUri("http://localhost.evil.example/callback")).toBe(false);
    expect(isSafeOauthRedirectUri("http://preview.localhost/callback")).toBe(false);
    expect(isSafeOauthRedirectUri("http://evil.example/callback")).toBe(false);

    expect(
      validateWebAuthnOrigin("https://datateknologerna.org", "https://datateknologerna.org"),
    ).toEqual({
      ok: true,
      rpId: "datateknologerna.org",
    });
    expect(
      validateWebAuthnOrigin("http://localhost.evil.example", "http://localhost.evil.example"),
    ).toEqual({ ok: false, code: "insecure_origin" });
  });
});

describe("shared encoding and comparison helpers", () => {
  it("round-trips base64url and handles malformed input with strict and safe APIs", () => {
    const bytes = new Uint8Array([0, 1, 2, 251, 252, 253, 254, 255]);
    const encoded = toBase64Url(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(Array.from(fromBase64Url(encoded))).toEqual(Array.from(bytes));
    expect(toBase64Url(new TextEncoder().encode("hello"))).toBe("aGVsbG8");

    expect(() => fromBase64Url("!!!not-base64!!!")).toThrow();
    expect(fromBase64UrlSafe("!!!not-base64!!!")).toBeNull();
    expect(Array.from(fromBase64UrlSafe("aGVsbG8") ?? [])).toEqual([104, 101, 108, 108, 111]);

    expect(bytesToBase64(new Uint8Array([104, 105]))).toBe("aGk=");
    expect(Array.from(base64ToBytes("aGk=") ?? [])).toEqual([104, 105]);
    expect(base64ToBytes("!!!")).toBeNull();
  });

  it("formats hex, SHA-256, and HMAC-SHA256 vectors", async () => {
    expect(toHex(new Uint8Array([0, 15, 16, 255]))).toBe("000f10ff");
    expect(await sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(toHex(await hmacSha256("Jefe", "what do ya want for nothing?"))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("compares strings and bytes without leaking length-dependent equality", async () => {
    expect(constantTimeEqual("same", "same")).toBe(true);
    expect(constantTimeEqual("same", "different")).toBe(false);
    expect(constantTimeEqual("a", "ab")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
    expect(constantTimeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(
      false,
    );
    expect(constantTimeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
    expect(await constantTimeEqualHashedStrings("secret", "secret")).toBe(true);
    expect(await constantTimeEqualHashedStrings("secret", "secret-other")).toBe(false);
    expect(await constantTimeEqualHashedStrings("a", "much longer value")).toBe(false);
  });

  it("generates uppercase-free hex of the requested byte length", () => {
    expect(randomHex(8)).toMatch(/^[0-9a-f]{16}$/);
    expect(randomHex(0)).toBe("");
  });
});

describe("shared CSV escaping", () => {
  it("neutralizes formula prefixes and quotes special characters", () => {
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell("safe=1")).toBe("safe=1");
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
    expect(escapeCsvCell("@SUM")).toBe("'@SUM");
    expect(escapeCsvCell("\tleading-tab")).toBe("'\tleading-tab");
    expect(escapeCsvCell("\rleading-cr")).toBe('"\'\rleading-cr"');
    expect(escapeCsvCell("comma,value")).toBe('"comma,value"');
    expect(escapeCsvCell('quote"value')).toBe('"quote""value"');
    expect(escapeCsvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(escapeCsvCell("=1,2")).toBe('"\'=1,2"');
    expect(escapeCsvCell('=1"2')).toBe('"\'=1""2"');
  });
});

describe("shared ICS helpers", () => {
  it("escapes text, formats UTC timestamps, and folds lines at 75 octets", () => {
    expect(escapeIcsText("a\\b")).toBe("a\\\\b");
    expect(escapeIcsText("line1\r\nline2\nline3\rline4")).toBe("line1\\nline2\\nline3\\nline4");
    expect(escapeIcsText("a;b,c")).toBe("a\\;b\\,c");
    expect(formatIcsUtc(new Date("2026-12-12T18:00:00.123Z"))).toBe("20261212T180000Z");

    const shortLine = "SUMMARY:short";
    expect(foldIcsLine(shortLine)).toBe(shortLine);

    const longLine = `SUMMARY:${"a".repeat(100)}`;
    const folded = foldIcsLine(longLine);
    expect(folded).toContain("\r\n ");
    expect(folded.replace(/\r\n /g, "")).toBe(longLine);
    const encoder = new TextEncoder();
    for (const line of folded.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }

    const multibyte = `DESCRIPTION:${"é".repeat(60)}${"😀".repeat(10)}`;
    const foldedMultibyte = foldIcsLine(multibyte);
    expect(foldedMultibyte.replace(/\r\n /g, "")).toBe(multibyte);
    for (const line of foldedMultibyte.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});

describe("shared Helsinki time helpers", () => {
  it("converts wall-clock input and derives Helsinki date keys deterministically", () => {
    expect(helsinkiLocalToIso("2026-07-01T12:00")).toBe("2026-07-01T09:00:00.000Z");
    expect(helsinkiLocalToIso("2026-01-15T12:00")).toBe("2026-01-15T10:00:00.000Z");
    expect(helsinkiLocalToIso("2026-10-25T04:00")).toBe("2026-10-25T02:00:00.000Z");
    expect(helsinkiLocalToIso("")).toBe("");
    expect(helsinkiLocalToIso("2026-07-01")).toBe("");
    expect(helsinkiLocalToIso("not-a-date")).toBe("");

    expect(helsinkiDateKey(new Date("2026-07-01T21:30:00Z"))).toBe("2026-07-02");
    expect(helsinkiDateAndMinutes(new Date("2026-07-01T21:30:00Z"))).toEqual({
      dayKey: "2026-07-02",
      minutes: 30,
    });
  });
});
