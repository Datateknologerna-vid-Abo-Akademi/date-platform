import { describe, expect, it } from "vitest";
import {
  definePermission,
  defineResourcePermissions,
  type ResourceActionsMap,
} from "@/platform/permissions/builders";
import {
  ACTION_PERMISSION_KEYS,
  ALL_PERMISSION_KEYS,
  isPermissionKey,
  LEGACY_CODENAME_TO_PERMISSION,
  PERMISSION_BY_KEY,
  PERMISSION_CATALOGUE,
  type PermissionKey,
  resolveLegacyCodename,
} from "@/platform/permissions/catalogue";

type AssertTrue<T extends true> = T;
type _PermissionKeyNotString = AssertTrue<string extends PermissionKey ? false : true>;
type _PermissionKeyNotGenericTemplate = AssertTrue<
  `${string}.${string}.${string}` extends PermissionKey ? false : true
>;

describe("Permission catalogue builders", () => {
  it("builds a single permission with default kind and empty legacy codenames", () => {
    const entry = definePermission({
      area: "billing",
      resource: "invoice",
      action: "view",
      label: "View event invoices",
      description: "View and export event billing invoices.",
    });

    expect(entry).toEqual({
      key: "billing.invoice.view",
      area: "billing",
      resource: "invoice",
      action: "view",
      label: "View event invoices",
      description: "View and export event billing invoices.",
      kind: "action",
      legacyCodenames: [],
    });

    const exactKey: "billing.invoice.view" = entry.key;
    const exactKind: "action" = entry.kind;
    expect(exactKey).toBe("billing.invoice.view");
    expect(exactKind).toBe("action");
  });

  it("builds a single scope permission with explicit legacy codenames", () => {
    const entry = definePermission({
      area: "members",
      resource: "member",
      action: "manage_lifetime",
      label: "Scope: lifetime members only",
      description: "Narrows member management to lifetime members.",
      kind: "scope",
      legacyCodenames: ["members.manage_lifetime"],
    });

    expect(entry).toEqual({
      key: "members.member.manage_lifetime",
      area: "members",
      resource: "member",
      action: "manage_lifetime",
      label: "Scope: lifetime members only",
      description: "Narrows member management to lifetime members.",
      kind: "scope",
      legacyCodenames: ["members.manage_lifetime"],
    });

    const exactKind: "scope" = entry.kind;
    expect(exactKind).toBe("scope");
  });

  it("generates default CRUD labels, descriptions, and legacy codenames from array shorthand", () => {
    const entries = defineResourcePermissions({
      area: "widgets",
      resource: "widget",
      legacyModels: ["widgets.widget", "legacy.gadget"],
      actions: ["view", "add", "change", "publish", "delete"],
    });

    expect(entries).toEqual([
      {
        key: "widgets.widget.view",
        area: "widgets",
        resource: "widget",
        action: "view",
        label: "View widgets",
        description: "View widgets in the admin workbench.",
        kind: "action",
        legacyCodenames: ["widgets.view_widget", "legacy.view_gadget"],
      },
      {
        key: "widgets.widget.add",
        area: "widgets",
        resource: "widget",
        action: "add",
        label: "Add widgets",
        description: "Create new widgets.",
        kind: "action",
        legacyCodenames: ["widgets.add_widget", "legacy.add_gadget"],
      },
      {
        key: "widgets.widget.change",
        area: "widgets",
        resource: "widget",
        action: "change",
        label: "Edit widgets",
        description: "Edit widgets.",
        kind: "action",
        legacyCodenames: ["widgets.change_widget", "legacy.change_gadget"],
      },
      {
        key: "widgets.widget.publish",
        area: "widgets",
        resource: "widget",
        action: "publish",
        label: "Publish widgets",
        description: "Publish and unpublish widgets.",
        kind: "action",
        legacyCodenames: [],
      },
      {
        key: "widgets.widget.delete",
        area: "widgets",
        resource: "widget",
        action: "delete",
        label: "Delete widgets",
        description: "Delete widgets.",
        kind: "action",
        legacyCodenames: ["widgets.delete_widget", "legacy.delete_gadget"],
      },
    ]);

    type WidgetKey = (typeof entries)[number]["key"];
    const validWidgetKey: WidgetKey = "widgets.widget.publish";
    // @ts-expect-error invalid action key must not be assignable to narrowed builder key union
    const invalidWidgetKey: WidgetKey = "widgets.widget.manage";
    expect(validWidgetKey).toBe("widgets.widget.publish");
    expect(invalidWidgetKey).toBe("widgets.widget.manage");
  });

  it("supports custom plural, per-action overrides, custom actions, scope kind, and legacy overrides", () => {
    const entries = defineResourcePermissions({
      area: "expenses",
      resource: "claim",
      plural: "expense claims",
      legacyModels: ["expenses.expenseclaim"],
      actions: {
        view: true,
        change: {
          label: "Manage expense claims",
          description: "Edit expense claim records.",
          legacyCodenames: ["expenses.change_expenseclaim", "expenses.change_expensereceipt"],
        },
        review: {
          label: "Review expense claims",
          description: "Approve or reject expense claims.",
        },
        manage_lifetime: {
          label: "Scope: limited claims",
          description: "Restricts claim access to a specific subset.",
          kind: "scope",
          legacyCodenames: ["expenses.scope_limited"],
        },
      },
    });

    expect(entries).toEqual([
      {
        key: "expenses.claim.view",
        area: "expenses",
        resource: "claim",
        action: "view",
        label: "View expense claims",
        description: "View expense claims in the admin workbench.",
        kind: "action",
        legacyCodenames: ["expenses.view_expenseclaim"],
      },
      {
        key: "expenses.claim.change",
        area: "expenses",
        resource: "claim",
        action: "change",
        label: "Manage expense claims",
        description: "Edit expense claim records.",
        kind: "action",
        legacyCodenames: ["expenses.change_expenseclaim", "expenses.change_expensereceipt"],
      },
      {
        key: "expenses.claim.review",
        area: "expenses",
        resource: "claim",
        action: "review",
        label: "Review expense claims",
        description: "Approve or reject expense claims.",
        kind: "action",
        legacyCodenames: [],
      },
      {
        key: "expenses.claim.manage_lifetime",
        area: "expenses",
        resource: "claim",
        action: "manage_lifetime",
        label: "Scope: limited claims",
        description: "Restricts claim access to a specific subset.",
        kind: "scope",
        legacyCodenames: ["expenses.scope_limited"],
      },
    ]);

    type ClaimKey = (typeof entries)[number]["key"];
    const validClaimKey: ClaimKey = "expenses.claim.review";
    // @ts-expect-error omitted action must not appear in inferred key union
    const invalidClaimKey: ClaimKey = "expenses.claim.delete";
    expect(validClaimKey).toBe("expenses.claim.review");
    expect(invalidClaimKey).toBe("expenses.claim.delete");
  });

  it("rejects malformed legacy model references and missing custom action metadata at runtime", () => {
    expect(() =>
      defineResourcePermissions({
        area: "demo",
        resource: "item",
        legacyModels: ["missingdot" as `${string}.${string}`],
        actions: ["view"],
      }),
    ).toThrow(/Invalid legacy model reference/);

    expect(() =>
      defineResourcePermissions({
        area: "demo",
        resource: "item",
        actions: {
          review: { label: "", description: "Missing label" },
        } as unknown as ResourceActionsMap,
      }),
    ).toThrow(/requires explicit label and description/);
  });
});

describe("PERMISSION_CATALOGUE integrity and literal type narrowing", () => {
  it("preserves exact entry count, key formatting, uniqueness, and lookup maps", () => {
    expect(PERMISSION_CATALOGUE).toHaveLength(162);
    expect(ALL_PERMISSION_KEYS).toHaveLength(162);
    expect(PERMISSION_BY_KEY.size).toBe(162);

    const seenKeys = new Set<string>();
    const seenLegacy = new Set<string>();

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

      for (const codename of entry.legacyCodenames) {
        expect(seenLegacy.has(codename)).toBe(false);
        seenLegacy.add(codename);
        expect(LEGACY_CODENAME_TO_PERMISSION.get(codename)).toBe(entry.key);
        expect(resolveLegacyCodename(codename)).toBe(entry.key);
      }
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
