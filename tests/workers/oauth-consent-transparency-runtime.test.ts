import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { agentOauthClients } from "@/features/agentaccess/schema";
import {
  createOauthClientAdmin,
  registerDynamicOauthClient,
  resolveOauthAuthorizeContext,
  setDynamicClientRegistrationEnabled,
} from "@/features/agentaccess/service";
import { createDb } from "@/platform/database";
import type { AuthActor } from "@/platform/permissions";
import { syncAssociationPermissions } from "@/platform/permissions/seed";
import { testEnv } from "./setup";

const staffActor: AuthActor = {
  id: "consent_staff_user",
  isActive: true,
  isSuperuser: true,
  twoFactorEnabled: false,
  twoFactorVerified: false,
  staffGroups: ["admin"],
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  permissions: new Set(["events.event.view", "news.post.view"]),
};

const baseAuthorizeInput = {
  response_type: "code",
  scope: "read:events",
  code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  code_challenge_method: "S256",
};

describe("OAuth consent transparency runtime", () => {
  beforeAll(async () => {
    await syncAssociationPermissions(testEnv, "date");
    const nowMs = Date.now();
    await testEnv.DB.prepare(
      `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
       VALUES ('consent_staff_user', 'Consent Staff', 'consentstaff', 'consent-staff@example.org', 1, 1, 1, ?, ?)`,
    )
      .bind(nowMs, nowMs)
      .run();
    await setDynamicClientRegistrationEnabled(testEnv, true);
  });

  it("rejects manual admin OAuth client creation using the reserved dcr_ prefix", async () => {
    const lowerRes = await createOauthClientAdmin(testEnv, {
      clientId: "dcr_manual_spoof",
      name: "Manual Spoof",
      redirectUris: ["https://client.example.org/cb"],
      allowedScopes: ["read:events"],
      isPublic: true,
    });
    expect(lowerRes).toEqual({ ok: false, code: "reserved_client_id" });

    const upperRes = await createOauthClientAdmin(testEnv, {
      clientId: "DCR_Manual_Spoof",
      name: "Manual Spoof Upper",
      redirectUris: ["https://client.example.org/cb"],
      allowedScopes: ["read:events"],
      isPublic: true,
    });
    expect(upperRes).toEqual({ ok: false, code: "reserved_client_id" });

    const db = createDb(testEnv.DB);
    const storedLower = await db.query.agentOauthClients.findFirst({
      where: eq(agentOauthClients.clientId, "dcr_manual_spoof"),
    });
    const storedUpper = await db.query.agentOauthClients.findFirst({
      where: eq(agentOauthClients.clientId, "DCR_Manual_Spoof"),
    });
    expect(storedLower).toBeUndefined();
    expect(storedUpper).toBeUndefined();
  });

  it("returns admin-configured metadata without look-alike warning for admin clients", async () => {
    const created = await createOauthClientAdmin(testEnv, {
      clientId: "admin-official-client",
      name: "Tech Association Official Bot",
      redirectUris: ["http://127.0.0.1:8788/callback"],
      allowedScopes: ["read:events"],
      isPublic: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const context = await resolveOauthAuthorizeContext(
      testEnv,
      {
        ...baseAuthorizeInput,
        client_id: created.clientId,
        redirect_uri: "http://127.0.0.1:8788/callback",
      },
      staffActor,
      new Headers({ host: "tech.example.org" }),
    );

    expect(context).toEqual({
      status: "ok",
      clientId: "admin-official-client",
      clientName: "Tech Association Official Bot",
      redirectUri: "http://127.0.0.1:8788/callback",
      redirectOrigin: "http://127.0.0.1:8788",
      redirectHost: "127.0.0.1:8788",
      isDynamicClient: false,
      clientNameLooksLikeAssociation: false,
      scopes: ["read:events"],
      associationName: "Tech Association",
      mcpResourceUrl: "https://tech.example.org/mcp",
    });
  });

  it("marks dynamically registered clients as unverified and flags association look-alike names", async () => {
    const externalDcr = await registerDynamicOauthClient(testEnv, {
      clientName: "External MCP Reader",
      redirectUris: ["https://agent.external.example:8443/oauth/cb"],
      scope: "read:events",
    });
    expect(externalDcr.ok).toBe(true);
    if (!externalDcr.ok) return;

    const externalContext = await resolveOauthAuthorizeContext(
      testEnv,
      {
        ...baseAuthorizeInput,
        client_id: externalDcr.clientId,
        redirect_uri: "https://agent.external.example:8443/oauth/cb",
      },
      staffActor,
      new Headers({ host: "tech.example.org" }),
    );
    expect(externalContext).toEqual({
      status: "ok",
      clientId: externalDcr.clientId,
      clientName: "External MCP Reader",
      redirectUri: "https://agent.external.example:8443/oauth/cb",
      redirectOrigin: "https://agent.external.example:8443",
      redirectHost: "agent.external.example:8443",
      isDynamicClient: true,
      clientNameLooksLikeAssociation: false,
      scopes: ["read:events"],
      associationName: "Tech Association",
      mcpResourceUrl: "https://tech.example.org/mcp",
    });

    const lookalikeDcr = await registerDynamicOauthClient(testEnv, {
      clientName: "Tëch-Association Official",
      redirectUris: ["https://attacker.example.net/steal"],
      scope: "read:events",
    });
    expect(lookalikeDcr.ok).toBe(true);
    if (!lookalikeDcr.ok) return;

    const lookalikeContext = await resolveOauthAuthorizeContext(
      testEnv,
      {
        ...baseAuthorizeInput,
        client_id: lookalikeDcr.clientId,
        redirect_uri: "https://attacker.example.net/steal",
      },
      staffActor,
      new Headers({ host: "tech.example.org" }),
    );
    expect(lookalikeContext).toEqual({
      status: "ok",
      clientId: lookalikeDcr.clientId,
      clientName: "Tëch-Association Official",
      redirectUri: "https://attacker.example.net/steal",
      redirectOrigin: "https://attacker.example.net",
      redirectHost: "attacker.example.net",
      isDynamicClient: true,
      clientNameLooksLikeAssociation: true,
      scopes: ["read:events"],
      associationName: "Tech Association",
      mcpResourceUrl: "https://tech.example.org/mcp",
    });

    // Unregistered or spoofed redirect URI fails closed with invalid_redirect
    const badRedirect = await resolveOauthAuthorizeContext(
      testEnv,
      {
        ...baseAuthorizeInput,
        client_id: lookalikeDcr.clientId,
        redirect_uri: "https://tech.example.org@attacker.example.net/steal",
      },
      staffActor,
      new Headers({ host: "tech.example.org" }),
    );
    expect(badRedirect).toEqual({ status: "invalid_redirect" });
  });
});
