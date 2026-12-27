import { describe, expect, it } from "vitest";
import {
  ACTION_PERMISSION_KEYS,
  ALL_PERMISSION_KEYS,
  isPermissionKey,
  PERMISSION_BY_KEY,
  PERMISSION_CATALOGUE,
  type PermissionKey,
} from "@/platform/permissions/catalogue";
import {
  LEGACY_CODENAME_TO_PERMISSION,
  resolveLegacyCodename,
} from "../../scripts/migrate-from-django/legacy-permissions";

type AssertTrue<T extends true> = T;
type _PermissionKeyNotString = AssertTrue<string extends PermissionKey ? false : true>;
type _PermissionKeyNotGenericTemplate = AssertTrue<
  `${string}.${string}.${string}` extends PermissionKey ? false : true
>;

describe("PERMISSION_CATALOGUE integrity and literal type narrowing", () => {
  it("preserves key formatting, uniqueness, and lookup map consistency", () => {
    expect(PERMISSION_CATALOGUE.length).toBeGreaterThanOrEqual(162);
    expect(ALL_PERMISSION_KEYS).toHaveLength(PERMISSION_CATALOGUE.length);
    expect(PERMISSION_BY_KEY.size).toBe(PERMISSION_CATALOGUE.length);

    const seenKeys = new Set<string>();

    for (const entry of PERMISSION_CATALOGUE) {
      expect(entry.key).toBe(`${entry.area}.${entry.resource}.${entry.action}`);
      expect(seenKeys.has(entry.key)).toBe(false);
      seenKeys.add(entry.key);

      expect(entry.area.length).toBeGreaterThan(0);
      expect(entry.resource.length).toBeGreaterThan(0);
      expect(entry.label.trim().length).toBeGreaterThan(0);
      expect(entry.description.trim().length).toBeGreaterThan(0);
      expect(["action", "scope"]).toContain(entry.kind);

      expect(isPermissionKey(entry.key)).toBe(true);
      expect(PERMISSION_BY_KEY.get(entry.key)).toBe(entry);

      if (entry.kind === "action") {
        expect(ACTION_PERMISSION_KEYS.has(entry.key)).toBe(true);
      } else {
        expect(ACTION_PERMISSION_KEYS.has(entry.key)).toBe(false);
      }
    }

    expect(LEGACY_CODENAME_TO_PERMISSION.size).toBe(268);
    for (const [codename, key] of LEGACY_CODENAME_TO_PERMISSION) {
      expect(isPermissionKey(key)).toBe(true);
      expect(resolveLegacyCodename(codename)).toBe(key);
    }

    expect(isPermissionKey("events.event.nonexistent")).toBe(false);
    expect(resolveLegacyCodename("unknown.codename")).toBeNull();
  });

  it("narrows PermissionKey to the exact union of literal catalogue keys", () => {
    const validEventKey: PermissionKey = "events.event.view";
    const validScopeKey: PermissionKey = "members.member.manage_lifetime";
    const validSingleKey: PermissionKey = "system.audit.view";
    const validArrayShorthandKey: PermissionKey = "ctf.event.change";

    // @ts-expect-error unknown action on a real resource must be rejected at compile time
    const invalidAction: PermissionKey = "events.event.nonexistent";
    // @ts-expect-error arbitrary three-segment string must not match PermissionKey
    const invalidResource: PermissionKey = "foo.bar.view";
    // @ts-expect-error arbitrary string must not match PermissionKey
    const invalidRaw: PermissionKey = "not-a-permission";

    const typeAssertions: [_PermissionKeyNotString, _PermissionKeyNotGenericTemplate] = [
      true,
      true,
    ];
    expect(typeAssertions).toEqual([true, true]);
    expect([validEventKey, validScopeKey, validSingleKey, validArrayShorthandKey]).toEqual([
      "events.event.view",
      "members.member.manage_lifetime",
      "system.audit.view",
      "ctf.event.change",
    ]);
    expect([invalidAction, invalidResource, invalidRaw]).toHaveLength(3);
  });
});
