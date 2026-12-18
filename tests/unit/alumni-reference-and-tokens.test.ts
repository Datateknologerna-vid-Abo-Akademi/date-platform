import { describe, expect, it } from "vitest";
import {
  collectAlumniSheetReferences,
  generateAlumniReferenceNumber,
  generateUnusedAlumniReference,
  MEMBER_COLUMNS,
} from "@/features/alumni/mapping";
import { isValidFinnishReferenceNumber } from "@/features/billing/reference";
import { sha256Hex } from "@/platform/security/encoding";

describe("Alumni reference collisions and update token hashing", () => {
  it("keeps the legacy Finnish reference format and skips collisions", () => {
    const generated = generateAlumniReferenceNumber();
    expect(generated).toMatch(/^\d+$/);
    expect(isValidFinnishReferenceNumber(generated)).toBe(true);

    const candidates = ["240000001", "240000001", "240000002"];
    let index = 0;
    const picked = generateUnusedAlumniReference(
      new Set(["240000001"]),
      () => candidates[index++] ?? "240000003",
    );
    expect(picked).toBe("240000002");
    expect(index).toBe(3);
  });

  it("returns null when every generated candidate collides", () => {
    const picked = generateUnusedAlumniReference(new Set(["240000001"]), () => "240000001", 5);
    expect(picked).toBeNull();
  });

  it("collects existing sheet references from the reference column only", () => {
    const rows = [
      ["id", "email"],
      ["1", "a@example.com"],
      ["2", "b@example.com"],
    ];
    const populated = rows.map((row) => {
      const next = [...row];
      next[MEMBER_COLUMNS.reference - 1] = "";
      return next;
    });
    const firstRow = populated[1];
    const secondRow = populated[2];
    if (firstRow) firstRow[MEMBER_COLUMNS.reference - 1] = " 240000001 ";
    if (secondRow) secondRow[MEMBER_COLUMNS.reference - 1] = "";
    const references = collectAlumniSheetReferences(populated);
    expect(Array.from(references)).toEqual(["240000001"]);
  });

  it("hashes alumni update tokens with SHA-256 hex and never returns the raw value", async () => {
    const raw = "token-value-for-hash-test";
    const hash = await sha256Hex(raw);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(raw);
    expect(await sha256Hex(raw)).toBe(hash);
    expect(await sha256Hex(`${raw}-other`)).not.toBe(hash);
  });
});
