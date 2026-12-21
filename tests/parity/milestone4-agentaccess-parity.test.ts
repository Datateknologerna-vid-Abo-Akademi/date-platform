import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const { date: dateConfig, kk: kkConfig } = ASSOCIATIONS;

import { describe, expect, it } from "vitest";
import {
  decodeMcpCursor,
  deriveOpaqueHandle,
  encodeMcpCursor,
  FORBIDDEN_MCP_APPS,
  getAllScopeDescriptions,
  getCanonicalMcpResourceUrl,
  getExposedAppLabels,
  getGrantableScopeDescriptionsForActor,
  groupScopesByApp,
  hasScopePermissionForActor,
  isValidMcpResourceIndicator,
  listAvailableMcpToolsForAssociation,
  MCP_TOOL_CATALOG,
  parseAgentScope,
  SCOPE_REQUIRED_PERMISSIONS,
  sanitizeArgumentsForAudit,
  serializeBillingInvoiceForAgent,
  serializeBookingForAgent,
  serializeCtfFlagForAgent,
  serializeEventForAgent,
  serializeExpenseClaimForAgent,
  serializeMemberForAgent,
  verifyPkceS256,
} from "@/features/agentaccess/policy";
import type { AuthActor } from "@/platform/permissions";

describe("Milestone 4 parity (AgentAccess scopes, opaque handles, secret stripping, PKCE S256)", () => {
  it("permanently excludes sensitive apps and respects per-association feature flags", () => {
    const exposedDate = new Set(getExposedAppLabels(dateConfig));
    const dateScopes = getAllScopeDescriptions(dateConfig);

    for (const forbidden of FORBIDDEN_MCP_APPS) {
      expect(exposedDate.has(forbidden)).toBe(false);
      expect(dateScopes[`read:${forbidden}`]).toBeUndefined();
      expect(parseAgentScope(`read:${forbidden}`, dateConfig)).toBeNull();
      expect(parseAgentScope(`write:${forbidden}`, dateConfig)).toBeNull();
    }

    // Date enables booking & expenses; KK disables both
    expect(parseAgentScope("read:booking", dateConfig)).toEqual({ action: "read", app: "booking" });
    expect(parseAgentScope("read:expenses", dateConfig)).toEqual({
      action: "read",
      app: "expenses",
    });
    expect(parseAgentScope("read:booking", kkConfig)).toBeNull();
    expect(parseAgentScope("read:expenses", kkConfig)).toBeNull();
    expect(getAllScopeDescriptions(kkConfig)["read:booking"]).toBeUndefined();
    expect(parseAgentScope("admin:staticpages", dateConfig)).toBeNull();
  });

  it("derives stable, per-token non-linkable opaque handles without leaking raw PKs", async () => {
    const h1a = await deriveOpaqueHandle("token-key-1", "members.member", "user-42");
    const h1b = await deriveOpaqueHandle("token-key-1", "members.member", "user-42");
    const h2 = await deriveOpaqueHandle("token-key-2", "members.member", "user-42");
    const bk = await deriveOpaqueHandle("token-key-1", "booking.booking", "bk-9");

    expect(h1a).toBe(h1b);
    expect(h1a).not.toBe(h2);
    expect(h1a).toMatch(/^m_[0-9a-f]{12}$/);
    expect(bk).toMatch(/^h_[0-9a-f]{12}$/);
    expect(h1a).not.toContain("42");
  });

  it("strips event passcodes, CTF flag secrets, booking PII, and audit PII arguments", async () => {
    const evt = serializeEventForAgent({
      id: "e1",
      slug: "sitz",
      titleSv: "Höstsitz",
      eventDateStart: new Date("2026-10-10T18:00:00Z"),
      eventDateEnd: new Date("2026-10-10T23:00:00Z"),
      signUpEnabled: true,
      signUpMaxParticipants: 80,
    });
    expect("passcode" in evt).toBe(false);

    const flag = serializeCtfFlagForAgent({
      id: "f1",
      ctfId: "c1",
      slug: "crypto-101",
      title: "Crypto 101",
      solvedAt: null,
    });
    expect("flag" in flag).toBe(false);
    expect("solution" in flag).toBe(false);

    const booking = await serializeBookingForAgent(
      {
        id: "b1",
        roomId: "r1",
        authorId: "u1",
        startsAt: new Date("2026-10-10T12:00:00Z"),
        endsAt: new Date("2026-10-10T14:00:00Z"),
        status: "confirmed",
      },
      "tok-key",
    );
    expect("title" in booking).toBe(false);
    expect("purpose" in booking).toBe(false);
    expect("bookerEmail" in booking).toBe(false);
    expect(booking.handle).toMatch(/^h_[0-9a-f]{12}$/);
    expect(booking.author_handle).toMatch(/^m_[0-9a-f]{12}$/);

    const sanitized = sanitizeArgumentsForAudit({
      slug: "om-oss",
      email: "secret@abo.fi",
      bank_account: "FI2112345600000785",
      password: "super-secret-password",
      limit: 10,
    });
    expect(sanitized).toBe(JSON.stringify({ limit: 10 }));
    expect(sanitized).not.toContain("secret@abo.fi");
    expect(sanitized).not.toContain("om-oss");
  });

  it("verifies OAuth 2.1 PKCE S256 challenges strictly", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-extra-entropy-123";
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    );
    let bin = "";
    for (const b of digest) bin += String.fromCharCode(b);
    const challenge = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

    expect(await verifyPkceS256(verifier, challenge)).toBe(true);
    expect(await verifyPkceS256(`${verifier}tampered`, challenge)).toBe(false);
    expect(await verifyPkceS256("too-short", challenge)).toBe(false);
  });

  it("backs every advertised scope across all 7 associations with at least one MCP tool and keeps sensitive data bounded", () => {
    for (const assoc of Object.values(ASSOCIATIONS)) {
      const scopes = Object.keys(getAllScopeDescriptions(assoc));
      expect(scopes).toContain("write:members");
      expect(scopes).not.toContain("delete:members");
      expect(scopes).not.toContain("write:expenses");
      expect(scopes).not.toContain("write:booking");

      const allTools = listAvailableMcpToolsForAssociation(assoc, new Set(scopes));
      for (const scope of scopes) {
        const matchingTools = allTools.filter((tool) => tool.requiredScope === scope);
        expect(matchingTools.length, `Expected MCP tool for ${assoc.id}:${scope}`).toBeGreaterThan(
          0,
        );
      }
      for (const tool of allTools) {
        expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
        expect(typeof tool.annotations.destructiveHint).toBe("boolean");
        expect(typeof tool.annotations.idempotentHint).toBe("boolean");
      }
    }
  });

  it("gates the 6 newly exposed apps behind their association feature flags", () => {
    // DaTe enables archive, exambank, functionaries; disables billing, lucia, and instagram
    expect(parseAgentScope("read:archive", dateConfig)).toEqual({ action: "read", app: "archive" });
    expect(parseAgentScope("read:billing", dateConfig)).toBeNull();
    expect(parseAgentScope("read:exambank", dateConfig)).toEqual({
      action: "read",
      app: "exambank",
    });
    expect(parseAgentScope("read:functionaries", dateConfig)).toEqual({
      action: "read",
      app: "functionaries",
    });
    expect(parseAgentScope("write:functionaries", dateConfig)).toEqual({
      action: "write",
      app: "functionaries",
    });
    expect(parseAgentScope("read:lucia", dateConfig)).toBeNull();

    // KK enables billing and lucia; Pulterit disables archive
    expect(parseAgentScope("read:billing", kkConfig)).toEqual({ action: "read", app: "billing" });
    expect(parseAgentScope("read:lucia", kkConfig)).toEqual({ action: "read", app: "lucia" });
    expect(parseAgentScope("write:lucia", kkConfig)).toEqual({ action: "write", app: "lucia" });
    expect(parseAgentScope("read:archive", ASSOCIATIONS.pulterit)).toBeNull();

    // Instagram flag gates read/write/delete:instagram
    const igEnabled = {
      ...dateConfig,
      features: { ...dateConfig.features, instagram: true },
    };
    expect(parseAgentScope("read:instagram", igEnabled)).toEqual({
      action: "read",
      app: "instagram",
    });
    expect(parseAgentScope("write:instagram", igEnabled)).toEqual({
      action: "write",
      app: "instagram",
    });
    expect(parseAgentScope("delete:instagram", igEnabled)).toEqual({
      action: "delete",
      app: "instagram",
    });
    expect(
      parseAgentScope("read:instagram", {
        ...dateConfig,
        features: { ...dateConfig.features, instagram: false },
      }),
    ).toBeNull();
  });

  it("validates RFC 8707 resource indicators, opaque pagination cursors, scope grouping, and billing invoice handles", async () => {
    const canonical = getCanonicalMcpResourceUrl("https://datateknologerna.org/some/path");
    expect(canonical).toBe("https://datateknologerna.org/mcp");
    expect(isValidMcpResourceIndicator(undefined, canonical)).toBe(true);
    expect(isValidMcpResourceIndicator("https://datateknologerna.org/mcp", canonical)).toBe(true);
    expect(isValidMcpResourceIndicator("", canonical)).toBe(false);
    expect(isValidMcpResourceIndicator("https://evil.example/mcp", canonical)).toBe(false);
    expect(isValidMcpResourceIndicator("https://datateknologerna.org/mcp#frag", canonical)).toBe(
      false,
    );
    expect(
      isValidMcpResourceIndicator(
        ["https://datateknologerna.org/mcp", "https://evil.example/mcp"],
        canonical,
      ),
    ).toBe(false);

    const cursor = encodeMcpCursor(25);
    expect(decodeMcpCursor(cursor)).toBe(25);
    expect(decodeMcpCursor(undefined)).toBe(0);
    expect(decodeMcpCursor("not-valid-base64!!!")).toBeNull();
    expect(decodeMcpCursor(btoa('{"o":-5}'))).toBeNull();

    const grouped = groupScopesByApp(["write:news", "read:events", "delete:news", "read:news"]);
    expect(grouped).toEqual([
      { app: "events", scopes: ["read:events"] },
      { app: "news", scopes: ["read:news", "write:news", "delete:news"] },
    ]);

    const inv = await serializeBillingInvoiceForAgent(
      {
        id: "inv-1",
        eventId: "evt-1",
        attendeeId: "att-secret-99",
        invoiceNumber: "INV-2026-001",
        referenceNumber: "12345672",
        amountCents: 1500,
        currency: "EUR",
        invoiceDate: new Date("2026-10-01T10:00:00Z"),
        dueDate: new Date("2026-10-15T10:00:00Z"),
        createdAt: new Date("2026-10-01T10:00:00Z"),
      },
      "tok-key",
    );
    expect(inv.attendee_handle).toMatch(/^h_[0-9a-f]{12}$/);
    expect(JSON.stringify(inv)).not.toContain("att-secret-99");
  });

  it("strips expense PII and member PII through pseudonymous serializers", async () => {
    const claim = await serializeExpenseClaimForAgent(
      {
        id: "claim-99",
        submittedById: "user-42",
        amountCents: 1250,
        paymentMethod: "bank",
        status: "approved",
        signedAt: new Date("2026-10-12T10:00:00Z"),
        paidAt: null,
        createdAt: new Date("2026-10-10T10:00:00Z"),
      },
      "tok-key",
    );
    expect(claim.handle).toMatch(/^h_[0-9a-f]{12}$/);
    expect(claim.submitter_handle).toMatch(/^m_[0-9a-f]{12}$/);
    expect(claim.is_signed).toBe(true);
    expect(claim.is_paid).toBe(false);
    expect("bankAccount" in claim).toBe(false);
    expect("recipientName" in claim).toBe(false);
    expect("description" in claim).toBe(false);

    const member = await serializeMemberForAgent(
      {
        id: "user-42",
        isActive: true,
        membershipTypeName: "Ordinarie medlem",
        yearOfAdmission: 2024,
        archiveAccessEligible: true,
      },
      "tok-key",
    );
    expect(member.handle).toMatch(/^m_[0-9a-f]{12}$/);
    expect("email" in member).toBe(false);
    expect("name" in member).toBe(false);
    expect("username" in member).toBe(false);
  });

  it("derives SCOPE_REQUIRED_PERMISSIONS directly from MCP_TOOL_CATALOG and fails closed for actors without a matching tool permission", () => {
    const expectedByScope = new Map<string, Set<string>>();
    for (const tool of MCP_TOOL_CATALOG) {
      let set = expectedByScope.get(tool.requiredScope);
      if (!set) {
        set = new Set<string>();
        expectedByScope.set(tool.requiredScope, set);
      }
      set.add(tool.requiredPermission);
    }

    for (const assoc of Object.values(ASSOCIATIONS)) {
      for (const scope of Object.keys(getAllScopeDescriptions(assoc))) {
        const derived = SCOPE_REQUIRED_PERMISSIONS[scope];
        expect(derived, `Expected derived permissions for ${scope}`).toBeDefined();
        expect(derived?.length ?? 0).toBeGreaterThan(0);
        expect(new Set(derived)).toEqual(expectedByScope.get(scope));
      }
    }

    const registrationOnlyActor: AuthActor = {
      id: "u-reg",
      isActive: true,
      isSuperuser: false,
      twoFactorEnabled: false,
      twoFactorVerified: false,
      staffGroups: [],
      hasActiveSubscription: true,
      archiveAccessEligible: false,
      permissions: new Set(["events.registration.view"]),
    };
    expect(hasScopePermissionForActor(registrationOnlyActor, "read:events")).toBe(false);
    expect(getGrantableScopeDescriptionsForActor(registrationOnlyActor, dateConfig)).toEqual({});

    const eventViewerActor: AuthActor = {
      ...registrationOnlyActor,
      permissions: new Set(["events.event.view"]),
    };
    expect(hasScopePermissionForActor(eventViewerActor, "read:events")).toBe(true);
    expect(
      Object.keys(getGrantableScopeDescriptionsForActor(eventViewerActor, dateConfig)),
    ).toEqual(["read:events"]);
  });
});
