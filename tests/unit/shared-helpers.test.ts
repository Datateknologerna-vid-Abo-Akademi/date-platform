import { describe, expect, it, vi } from "vitest";
import { chunkArray, runChunkedBatch } from "@/platform/database/batch";
import { parseHelsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import { getClientIp, getClientIpOrNull } from "@/platform/security/headers";
import {
  hasControlChar,
  isSafeOptionalHttpOrRelativeUrl,
  isSafePathSlug,
  slugifyTitle,
} from "@/platform/security/safe-input";
import { type B2StorageConfig, extractPublicMediaStorageKey } from "@/platform/storage";

const TEST_B2_CONFIG: B2StorageConfig = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-public",
  B2_PRIVATE_BUCKET: "date-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/media",
  B2_PUBLIC_CUSTOM_DOMAIN: "https://media.date.example.org/",
};

describe("shared platform security, storage, time, and database helpers", () => {
  it("extracts client IP consistently from cf-connecting-ip and x-forwarded-for", () => {
    expect(
      getClientIp(
        new Headers({ "cf-connecting-ip": " 203.0.113.5 ", "x-forwarded-for": "198.51.100.1" }),
      ),
    ).toBe("203.0.113.5");
    expect(getClientIp(new Headers({ "x-forwarded-for": " 198.51.100.7, 10.0.0.1 " }))).toBe(
      "198.51.100.7",
    );
    expect(getClientIp(new Headers())).toBe("unknown");
    expect(getClientIp(new Headers(), "local")).toBe("local");
    expect(getClientIpOrNull(new Headers())).toBeNull();
  });

  it("validates control chars, path slugs, optional URLs, and title slugs", () => {
    expect(hasControlChar("clean-value")).toBe(false);
    expect(hasControlChar("bad\nvalue")).toBe(true);
    expect(hasControlChar("bad\x7fvalue")).toBe(true);

    expect(isSafePathSlug("spring-2026")).toBe(true);
    expect(isSafePathSlug("../etc")).toBe(false);
    expect(isSafePathSlug("a%2fb")).toBe(false);
    expect(isSafePathSlug("bad\x00slug")).toBe(false);
    expect(isSafePathSlug("a".repeat(101))).toBe(false);

    expect(isSafeOptionalHttpOrRelativeUrl("")).toBe(true);
    expect(isSafeOptionalHttpOrRelativeUrl("/events/ball")).toBe(true);
    expect(isSafeOptionalHttpOrRelativeUrl("https://date.example.org/p")).toBe(true);
    expect(isSafeOptionalHttpOrRelativeUrl("//evil.example")).toBe(false);
    expect(isSafeOptionalHttpOrRelativeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeOptionalHttpOrRelativeUrl("/bad\\path")).toBe(false);
    expect(isSafeOptionalHttpOrRelativeUrl("https://date.example.org/\r\n")).toBe(false);

    expect(slugifyTitle("Årsfest 2026: Datateknologerna!", "exam")).toBe(
      "arsfest-2026-datateknologerna",
    );
    expect(slugifyTitle("!!!", "album")).toBe("album");
  });

  it("extracts public media storage keys from scheme-prefixed custom domains and S3 URLs", () => {
    expect(
      extractPublicMediaStorageKey(
        TEST_B2_CONFIG,
        "https://media.date.example.org/date/public/editor/lucia-2026.jpg",
        "editor/lucia-",
      ),
    ).toBe("editor/lucia-2026.jpg");
    expect(
      extractPublicMediaStorageKey(
        TEST_B2_CONFIG,
        "https://s3.eu-central-003.backblazeb2.com/date-public/date/public/pages/hero.webp",
        "pages/",
      ),
    ).toBe("pages/hero.webp");
    expect(
      extractPublicMediaStorageKey(
        TEST_B2_CONFIG,
        "https://evil.example.org/date/public/pages/hero.webp",
        "pages/",
      ),
    ).toBeNull();
    expect(
      extractPublicMediaStorageKey(TEST_B2_CONFIG, "pages/../../secret.pdf", "pages/"),
    ).toBeNull();
  });

  it("parses Helsinki datetime-local inputs into UTC ISO or null", () => {
    expect(parseHelsinkiLocalToIso("2026-06-15T18:30")).toBe("2026-06-15T15:30:00.000Z");
    expect(parseHelsinkiLocalToIso("")).toBeNull();
    expect(parseHelsinkiLocalToIso("not-a-date")).toBeNull();
  });

  it("chunks arrays and executes chunked D1 batches safely", async () => {
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkArray([], 5)).toEqual([]);

    const batch = vi.fn(async (_stmts: readonly unknown[]) => []);
    await runChunkedBatch({ batch } as never, [], 2);
    expect(batch).not.toHaveBeenCalled();

    const stmts = [1, 2, 3, 4, 5].map((n) => ({ n }) as never);
    await runChunkedBatch({ batch } as never, stmts, 2);
    expect(batch).toHaveBeenCalledTimes(3);
    expect(batch.mock.calls.map((call) => call[0]?.length)).toEqual([2, 2, 1]);
  });
});
