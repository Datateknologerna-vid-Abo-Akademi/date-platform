import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import { handleAgentAccessRootRequest } from "@/api/routes/agentaccess";
import { agentAuditLogs } from "@/features/agentaccess/schema";
import {
  createOauthClientAdmin,
  deleteOauthClientAdmin,
  issueOauthAuthorizationCode,
  listAgentAuditLogsAdminPage,
  listAgentHandleMappingsForActor,
  listAgentTokensAdminPage,
  listAgentTokensForUser,
  listOauthClientsAdminPage,
  mintPersonalAccessToken,
  registerOauthClient,
  revokeAgentTokenAdmin,
  revokePersonalAccessToken,
  setDynamicClientRegistrationEnabled,
  updateOauthClientAdmin,
  verifyAgentBearerToken,
} from "@/features/agentaccess/service";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import { ctfEvents, ctfFlags } from "@/features/ctf/schema";
import { events } from "@/features/events/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { syncAssociationPermissions } from "@/platform/permissions/seed";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function computePkceChallenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  let bin = "";
  for (const b of digest) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("Milestone 4 Workers runtime parity (OAuth2 PKCE metadata/exchange + MCP JSON-RPC 2.0 protocol)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const now = new Date();
    const nowMs = now.getTime();
    await testEnv.DB.prepare(
      `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
       VALUES ('m4_agent_user', 'Agent Editor', 'agented', 'agent@abo.fi', 1, 1, 1, ?, ?)`,
    )
      .bind(nowMs, nowMs)
      .run();

    const db = createDb(testEnv.DB);
    await db
      .insert(events)
      .values({
        id: "m4_evt_1",
        slug: "m4-secret-event",
        titleSv: "M4 Secret Passcode Event",
        passcode: "TOP-SECRET-PASSCODE",
        eventDateStart: now,
        eventDateEnd: new Date(nowMs + 3_600_000),
        signUpEnabled: true,
        signUpMaxParticipants: 40,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(ctfEvents)
      .values({
        id: "m4_ctf_1",
        slug: "m4-ctf",
        titleSv: "M4 CTF",
        startDate: now,
        endDate: new Date(nowMs + 3_600_000),
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(ctfFlags)
      .values({
        id: "m4_flag_1",
        ctfId: "m4_ctf_1",
        slug: "m4-puzzle",
        title: "M4 Puzzle",
        flagValue: "DATE{never_expose_me}",
        solution: "Secret walkthrough",
      })
      .onConflictDoNothing();

    await db
      .insert(bookableRooms)
      .values({
        id: "m4_room_1",
        slug: "m4-room",
        nameSv: "M4 Room",
        codeGeneration: 1,
        bookingCodeHash: "",
        isActive: true,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(roomBookings)
      .values({
        id: "m4_bk_1",
        roomId: "m4_room_1",
        authorId: "m4_agent_user",
        title: "Private Meeting Title",
        bookerName: "Secret Person",
        bookerEmail: "secret@abo.fi",
        purpose: "Private board notes",
        startsAt: now,
        endsAt: new Date(nowMs + 3_600_000),
        status: "confirmed",
        createdAt: now,
      })
      .onConflictDoNothing();
  });

  it("serves OAuth2 well-known discovery and exchanges a single-use PKCE S256 code for a working Bearer MCP token", async () => {
    const prmRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-protected-resource/mcp"),
      testEnv,
    );
    expect(prmRes?.status).toBe(200);
    const prm = (await prmRes?.json()) as { resource: string; scopes_supported: string[] };
    expect(prm.resource).toBe("https://datateknologerna.org/mcp");
    expect(prm.scopes_supported).toContain("read:events");
    expect(prm.scopes_supported).not.toContain("read:harassment");

    const asRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-authorization-server"),
      testEnv,
    );
    expect(asRes?.status).toBe(200);
    const asMeta = (await asRes?.json()) as { code_challenge_methods_supported: string[] };
    expect(asMeta.code_challenge_methods_supported).toEqual(["S256"]);

    await registerOauthClient(testEnv, {
      clientId: "claude-code-test",
      name: "Claude Code Test",
      redirectUris: ["http://127.0.0.1:8787/callback"],
      allowedScopes: ["read:events", "read:booking", "read:ctf"],
    });

    const verifier = "verifier-string-with-plenty-of-entropy-for-pkce-s256-check-12345";
    const challenge = await computePkceChallenge(verifier);
    const issued = await issueOauthAuthorizationCode(testEnv, {
      userId: "m4_agent_user",
      clientId: "claude-code-test",
      redirectUri: "http://127.0.0.1:8787/callback",
      scopes: ["read:events", "read:booking", "read:ctf", "read:harassment"],
      codeChallenge: challenge,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    const tokenRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          code: issued.code,
          client_id: "claude-code-test",
          redirect_uri: "http://127.0.0.1:8787/callback",
          code_verifier: verifier,
        }),
      }),
      testEnv,
    );
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as { access_token: string; scope: string };
    expect(tokenJson.access_token.startsWith("dtp_")).toBe(true);
    expect(tokenJson.scope).not.toContain("harassment");

    // Replaying the same authorization code fails (single-use)
    const replayRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          code: issued.code,
          client_id: "claude-code-test",
          redirect_uri: "http://127.0.0.1:8787/callback",
          code_verifier: verifier,
        }),
      }),
      testEnv,
    );
    expect(replayRes.status).toBe(400);

    // Call MCP tools with the OAuth Bearer token and verify secrets & PII are stripped
    const evtCall = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenJson.access_token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "events_event_list", arguments: { limit: 10 } },
        }),
      }),
      testEnv,
    );
    expect(evtCall?.status).toBe(200);
    const evtText = await evtCall?.text();
    expect(evtText).toContain("M4 Secret Passcode Event");
    expect(evtText).not.toContain("TOP-SECRET-PASSCODE");

    const ctfCall = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenJson.access_token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "ctf_flag_list", arguments: {} },
        }),
      }),
      testEnv,
    );
    const ctfText = await ctfCall?.text();
    expect(ctfText).toContain("M4 Puzzle");
    expect(ctfText).not.toContain("DATE{never_expose_me}");

    const bkCall = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenJson.access_token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "booking_booking_list", arguments: {} },
        }),
      }),
      testEnv,
    );
    const bkText = await bkCall?.text();
    expect(bkText).toContain("m4_room_1");
    expect(bkText).not.toContain("Secret Person");
    expect(bkText).not.toContain("Private Meeting Title");
    expect(bkText).not.toContain("Private board notes");

    const mappings = await listAgentHandleMappingsForActor(testEnv, {
      actorId: "m4_agent_user",
      isSuperuser: false,
      canViewMembers: true,
    });
    expect(mappings.mappings.length).toBeGreaterThan(0);
    const memberMapping = mappings.mappings.find((row) => row.targetAppLabel === "members");
    expect(memberMapping?.handle).toMatch(/^m_[0-9a-f]{12}$/);
    expect(memberMapping?.memberLabel).toContain("Agent Editor");
    const hiddenNames = await listAgentHandleMappingsForActor(testEnv, {
      actorId: "m4_agent_user",
      isSuperuser: false,
      canViewMembers: false,
    });
    expect(hiddenNames.mappings.every((row) => row.memberLabel === null)).toBe(true);
    const unrelated = await listAgentHandleMappingsForActor(testEnv, {
      actorId: "some_other_actor",
      isSuperuser: false,
      canViewMembers: true,
    });
    expect(unrelated.mappings).toHaveLength(0);
  });

  it("enforces POST-only, Bearer-only 401 with resource_metadata, 256 KiB cap (413), discovery, writes, audit logs, and token revocation", async () => {
    // GET /mcp -> 405 with Allow: POST
    const getRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", { method: "GET" }),
      testEnv,
    );
    expect(getRes?.status).toBe(405);
    expect(getRes?.headers.get("Allow")).toBe("POST");

    // Cookie without Bearer -> 401 + WWW-Authenticate resource_metadata
    const cookieOnly = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Cookie: "better-auth.session_token=fake" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover" }),
      }),
      testEnv,
    );
    expect(cookieOnly?.status).toBe(401);
    expect(cookieOnly?.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="https://datateknologerna.org/.well-known/oauth-protected-resource/mcp"',
    );

    const minted = await mintPersonalAccessToken(testEnv, {
      userId: "m4_agent_user",
      name: "CLI",
      scopes: ["read:staticpages", "write:ads"],
    });
    expect(minted.ok).toBe(true);
    if (!minted.ok) return;

    // Oversized body (> 256 KiB) -> 413
    const oversized = `{"jsonrpc":"2.0","id":1,"method":"tools/list","pad":"${"a".repeat(260 * 1024)}"}`;
    const bigRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${minted.rawToken}` },
        body: oversized,
      }),
      testEnv,
    );
    expect(bigRes?.status).toBe(413);

    // server/discover exposes tools capability ONLY (no resources/prompts)
    const discRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${minted.rawToken}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover" }),
      }),
      testEnv,
    );
    const discJson = (await discRes?.json()) as {
      result: { supportedVersions: string[]; capabilities: Record<string, unknown> };
    };
    expect(discJson.result.supportedVersions).toContain("2026-07-28");
    expect(discJson.result.capabilities).toHaveProperty("tools");
    expect(discJson.result.capabilities).not.toHaveProperty("resources");
    expect(discJson.result.capabilities).not.toHaveProperty("prompts");

    // write:ads tool succeeds and records an audit row
    const writeRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${minted.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "ads_adurl_create",
            arguments: { ad_url: "https://sponsor.example.org/", title: "Sponsor" },
          },
        }),
      }),
      testEnv,
    );
    expect(writeRes?.status).toBe(200);
    const writeJson = (await writeRes?.json()) as { result: { isError: boolean } };
    expect(writeJson.result.isError).toBe(false);

    const db = createDb(testEnv.DB);
    const auditRows = await db
      .select()
      .from(agentAuditLogs)
      .where(eq(agentAuditLogs.tokenId, minted.tokenId));
    expect(auditRows.some((a) => a.toolName === "ads_adurl_create" && a.outcome === "ok")).toBe(
      true,
    );

    // Revoking token immediately blocks further requests -> 401
    expect(await revokePersonalAccessToken(testEnv, minted.tokenId, "m4_agent_user")).toBe(true);
    const afterRevoke = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${minted.rawToken}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      }),
      testEnv,
    );
    expect(afterRevoke?.status).toBe(401);
  });

  it("lists and revokes a member's personal agent tokens", async () => {
    const minted = await mintPersonalAccessToken(testEnv, {
      userId: "m4_agent_user",
      name: "Agent token",
      scopes: ["read:events"],
    });
    expect(minted.ok).toBe(true);
    if (!minted.ok) return;

    const listed = await listAgentTokensForUser(testEnv, "m4_agent_user");
    const token = listed.find((row) => row.id === minted.tokenId);
    expect(token?.name).toBe("Agent token");
    expect(JSON.parse(token?.scopesJson ?? "[]")).toEqual(["read:events"]);

    expect(await revokePersonalAccessToken(testEnv, minted.tokenId, "m4_agent_user")).toBe(true);
  });

  it("supports staff OAuth client registry, admin token revocation, and RFC 7591/7592 DCR", async () => {
    // 1. Staff client registry CRUD
    const created = await createOauthClientAdmin(testEnv, {
      clientId: "staff_client_1",
      name: "Staff MCP Client",
      redirectUris: ["http://127.0.0.1:9999/cb"],
      allowedScopes: ["read:events", "read:harassment"],
      isPublic: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const { items: listed } = await listOauthClientsAdminPage(testEnv, { pageSize: 100 });
    const client = listed.find((c) => c.id === created.id);
    expect(client?.name).toBe("Staff MCP Client");
    // Forbidden scope must be stripped
    expect(client?.allowedScopes).toEqual(["read:events"]);

    const updated = await updateOauthClientAdmin(testEnv, created.id, {
      name: "Staff MCP Client Updated",
      redirectUris: ["https://mcp.example.org/callback"],
      allowedScopes: ["read:events", "read:news"],
      isPublic: true,
    });
    expect(updated).toEqual({ ok: true });

    // Mint a token tied to this client and verify admin token list + revoke + client delete
    const minted = await mintPersonalAccessToken(testEnv, {
      userId: "m4_agent_user",
      clientId: created.clientId,
      name: "Client Token",
      scopes: ["read:events"],
    });
    expect(minted.ok).toBe(true);
    if (!minted.ok) return;

    const { items: adminTokens } = await listAgentTokensAdminPage(testEnv, { pageSize: 100 });
    expect(adminTokens.some((t) => t.id === minted.tokenId && t.memberUsername === "agented")).toBe(
      true,
    );
    expect(await revokeAgentTokenAdmin(testEnv, minted.tokenId, "m4_agent_user")).toBe(true);
    const { items: audits } = await listAgentAuditLogsAdminPage(testEnv, { pageSize: 20 });
    expect(audits.some((a) => a.toolName === "token.revoke" && a.tokenId === minted.tokenId)).toBe(
      true,
    );

    expect(await deleteOauthClientAdmin(testEnv, created.id)).toEqual({
      ok: true,
      clientId: "staff_client_1",
    });

    // 2. DCR disabled by default: discovery hides registration_endpoint and POST /register returns 403
    await setDynamicClientRegistrationEnabled(testEnv, false);
    const metaDisabled = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-authorization-server"),
      testEnv,
    );
    const metaDisabledJson = (await metaDisabled?.json()) as Record<string, unknown>;
    expect(metaDisabledJson.registration_endpoint).toBeUndefined();

    const blockedReg = await apiApp.request(
      "https://datateknologerna.org/api/v1/oauth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Dynamic Bot",
          redirect_uris: ["http://127.0.0.1:4321/cb"],
        }),
      },
      testEnv,
    );
    expect(blockedReg.status).toBe(403);

    // 3. Enable DCR: discovery advertises endpoint, POST /register creates client, GET/DELETE RFC 7592 work
    await setDynamicClientRegistrationEnabled(testEnv, true);
    const metaEnabled = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-authorization-server"),
      testEnv,
    );
    const metaEnabledJson = (await metaEnabled?.json()) as Record<string, unknown>;
    expect(metaEnabledJson.registration_endpoint).toBe(
      "https://datateknologerna.org/api/v1/oauth/register",
    );

    // Reject unsafe non-localhost http redirect URI
    const badReg = await apiApp.request(
      "https://datateknologerna.org/api/v1/oauth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Unsafe Bot",
          redirect_uris: ["http://evil.example.org/cb"],
        }),
      },
      testEnv,
    );
    expect(badReg.status).toBe(400);

    const okReg = await apiApp.request(
      "https://datateknologerna.org/api/v1/oauth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Desktop DCR",
          redirect_uris: ["http://127.0.0.1:4321/cb"],
          scope: "read:events read:news",
          token_endpoint_auth_method: "none",
        }),
      },
      testEnv,
    );
    expect(okReg.status).toBe(201);
    const regJson = (await okReg.json()) as {
      client_id: string;
      registration_access_token: string;
      scope: string;
    };
    expect(regJson.client_id).toMatch(/^dcr_/);
    expect(regJson.scope).toBe("read:events read:news");

    const getReg = await apiApp.request(
      `https://datateknologerna.org/api/v1/oauth/register/${regJson.client_id}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${regJson.registration_access_token}` },
      },
      testEnv,
    );
    expect(getReg.status).toBe(200);

    const delReg = await apiApp.request(
      `https://datateknologerna.org/api/v1/oauth/register/${regJson.client_id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${regJson.registration_access_token}` },
      },
      testEnv,
    );
    expect(delReg.status).toBe(204);

    // Clean up DCR flag back to disabled
    await setDynamicClientRegistrationEnabled(testEnv, false);
  });

  it("rejects bearer tokens whose owner loses staff access on the next call", async () => {
    const nowMs = Date.now();
    await testEnv.DB.prepare(
      `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
       VALUES ('m4_nonstaff_owner', 'Non Staff Owner', 'm4-nonstaff@abo.fi', 1, 1, 0, ?, ?)`,
    )
      .bind(nowMs, nowMs)
      .run();
    const minted = await mintPersonalAccessToken(testEnv, {
      userId: "m4_nonstaff_owner",
      name: "Non-staff token",
      scopes: ["read:events"],
    });
    if (!minted.ok) throw new Error("Expected token mint");
    expect(await verifyAgentBearerToken(testEnv, minted.rawToken)).toBeNull();

    await testEnv.DB.prepare(
      "UPDATE user SET is_superuser = 1 WHERE id = 'm4_nonstaff_owner'",
    ).run();
    const resolved = await verifyAgentBearerToken(testEnv, minted.rawToken);
    expect(resolved?.userId).toBe("m4_nonstaff_owner");

    await testEnv.DB.prepare(
      "UPDATE user SET is_superuser = 0 WHERE id = 'm4_nonstaff_owner'",
    ).run();
    expect(await verifyAgentBearerToken(testEnv, minted.rawToken)).toBeNull();
  });

  it("enforces granular news publish boundaries, pseudonymous expenses/members reads, and lifetime member scope in MCP", async () => {
    await syncAssociationPermissions(testEnv, "date");
    const nowMs = Date.now();
    // Create a news-add-only staff member (no news.post.publish!)
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('m4_news_writer', 'News Writer', 'm4-news-writer@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO member_permissions (user_id, permission_key, granted_at)
         VALUES ('m4_news_writer', 'news.post.add', ?), ('m4_news_writer', 'news.post.view', ?)`,
      ).bind(nowMs, nowMs),
    ]);

    const writerToken = await mintPersonalAccessToken(testEnv, {
      userId: "m4_news_writer",
      name: "News writer token",
      scopes: ["read:news", "write:news"],
    });
    expect(writerToken.ok).toBe(true);
    if (!writerToken.ok) return;

    // Publishing without news.post.publish is denied
    const deniedPublish = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${writerToken.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: {
            name: "news_post_create",
            arguments: {
              slug: "mcp-denied-publish",
              title_sv: "Denied Publish",
              body_sv: "<p>Draft</p>",
              publish: true,
            },
          },
        }),
      }),
      testEnv,
    );
    const deniedJson = (await deniedPublish?.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(deniedJson.result.isError).toBe(true);
    expect(deniedJson.result.content[0]?.text).toContain("news.post.publish");

    // Creating a draft without publish succeeds through createNewsPost
    const okDraft = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${writerToken.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: {
            name: "news_post_create",
            arguments: {
              slug: "mcp-draft-post",
              title_sv: "MCP Draft",
              body_sv: "<p>Safe draft</p>",
              publish: false,
            },
          },
        }),
      }),
      testEnv,
    );
    const draftJson = (await okDraft?.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(draftJson.result.isError).toBe(false);
    expect(JSON.parse(draftJson.result.content[0]?.text ?? "{}").slug).toBe("mcp-draft-post");

    // Seed an expense claim with sensitive IBAN + recipient name and verify expenses_claim_list strips PII
    await testEnv.DB.prepare(
      `INSERT OR IGNORE INTO expense_claims (id, submitted_by_id, recipient_name, description, amount_cents, payment_method, bank_account, status, created_at)
       VALUES ('m4_exp_1', 'm4_news_writer', 'Secret Recipient', 'Secret coffee', 1990, 'bank', 'FI2112345600000785', 'pending', ?)`,
    )
      .bind(nowMs)
      .run();

    const superToken = await mintPersonalAccessToken(testEnv, {
      userId: "m4_agent_user",
      name: "Super read token",
      scopes: ["read:expenses", "read:members", "read:ads", "write:ads", "delete:ads"],
    });
    if (!superToken.ok) throw new Error("Expected super token");

    const expRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${superToken.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 12,
          method: "tools/call",
          params: { name: "expenses_claim_list", arguments: { limit: 10 } },
        }),
      }),
      testEnv,
    );
    const expJson = (await expRes?.json()) as {
      result?: { content?: Array<{ text: string }> };
    };
    const expText = expJson?.result?.content?.[0]?.text ?? "";
    expect(expText).toContain("1990");
    expect(expText).toContain('"handle":"h_');
    expect(expText).not.toContain("Secret Recipient");
    expect(expText).not.toContain("FI2112345600000785");
    expect(expText).not.toContain("Secret coffee");

    // Lifetime-scoped staff (SF Inauta pattern) calling members_member_list only sees Evig SF:are
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO membership_types (id, name, permission_profile, created_at)
         VALUES ('mt_ordinary', 'Ordinarie medlem', 'ordinary', ?), ('mt_evig', 'Evig SF:are', 'ordinary', ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES
           ('m4_lifetime_admin', 'Lifetime Admin', 'm4-inauta@abo.fi', 1, 1, 0, ?, ?),
           ('m4_evig_member', 'Evig Member', 'm4-evig@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs, nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO member_profiles (user_id, membership_type_id, year_of_admission, updated_at)
         VALUES ('m4_news_writer', 'mt_ordinary', 2024, ?), ('m4_evig_member', 'mt_evig', 2020, ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO member_permissions (user_id, permission_key, granted_at)
         VALUES
           ('m4_lifetime_admin', 'members.member.view', ?),
           ('m4_lifetime_admin', 'members.member.manage_lifetime', ?)`,
      ).bind(nowMs, nowMs),
    ]);

    const lifetimeToken = await mintPersonalAccessToken(testEnv, {
      userId: "m4_lifetime_admin",
      name: "Lifetime scoped token",
      scopes: ["read:members"],
    });
    if (!lifetimeToken.ok) throw new Error("Expected lifetime token");

    const memRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${lifetimeToken.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 13,
          method: "tools/call",
          params: { name: "members_member_list", arguments: { limit: 25 } },
        }),
      }),
      testEnv,
    );
    const memJson = (await memRes?.json()) as {
      result?: { content?: Array<{ text: string }> };
    };
    const memPayload = JSON.parse(memJson?.result?.content?.[0]?.text ?? "{}") as {
      count: number;
      items: Array<{ handle: string; membership_type: string | null }>;
    };
    expect(memPayload.count).toBe(1);
    expect(memPayload.items[0]?.membership_type).toBe("Evig SF:are");
    expect(memPayload.items[0]?.handle).toMatch(/^m_[0-9a-f]{12}$/);
    expect(JSON.stringify(memPayload)).not.toContain("m4-evig@abo.fi");
    expect(JSON.stringify(memPayload)).not.toContain("Evig Member");
  });
});
