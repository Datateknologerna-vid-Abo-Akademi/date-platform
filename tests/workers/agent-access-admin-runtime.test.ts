import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  agentAccessTokens,
  agentAuditLogs,
  agentOauthClients,
} from "@/features/agentaccess/schema";
import {
  getOauthClientAdmin,
  listAgentAuditLogsAdminPage,
  listAgentTokensAdminPage,
  listOauthClientsAdminPage,
} from "@/features/agentaccess/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Agent access admin list data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(user).values({
      id: "agent_user",
      name: "Agent Tester",
      email: "agent@example.invalid",
      username: "agent-tester",
      createdAt: new Date(now - 5 * day),
      updatedAt: new Date(now - 5 * day),
    });
    await db.insert(agentOauthClients).values([
      {
        id: "agent_client_a",
        clientId: "alpha-client",
        name: "Alpha MCP",
        redirectUrisJson: '["http://127.0.0.1:8788/callback"]',
        allowedScopesJson: '["read:events"]',
        isPublic: true,
        createdAt: new Date(now - day),
      },
      {
        id: "agent_client_b",
        clientId: "beta-tool",
        name: "Beta Tool",
        redirectUrisJson: '["https://example.invalid/callback"]',
        allowedScopesJson: '["read:events","read:news"]',
        isPublic: false,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "agent_client_c",
        clientId: "gamma-desktop",
        name: "Gamma Desktop",
        redirectUrisJson: '["http://localhost:8788/callback"]',
        allowedScopesJson: '["read:events"]',
        isPublic: true,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "agent_client_d",
        clientId: "delta-server",
        name: "Delta Server",
        redirectUrisJson: '["https://example.invalid/delta"]',
        allowedScopesJson: '["read:events"]',
        isPublic: false,
        createdAt: new Date(now - 4 * day),
      },
    ]);
    await db.insert(agentAccessTokens).values([
      {
        id: "agent_token_active",
        userId: "agent_user",
        clientId: "alpha-client",
        name: "Active token",
        tokenPrefix: "tok_a",
        tokenHash: "hash-a",
        scopesJson: '["read:events"]',
        expiresAt: new Date(now + day),
        revokedAt: null,
        createdAt: new Date(now - day),
      },
      {
        id: "agent_token_revoked",
        userId: "agent_user",
        clientId: "beta-tool",
        name: "Revoked token",
        tokenPrefix: "tok_r",
        tokenHash: "hash-r",
        scopesJson: '["read:events"]',
        expiresAt: null,
        revokedAt: new Date(now - 3600_000),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "agent_token_expired",
        userId: "agent_user",
        clientId: "gamma-desktop",
        name: "Expired token",
        tokenPrefix: "tok_e",
        tokenHash: "hash-e",
        scopesJson: '["read:news"]',
        expiresAt: new Date(now - 3600_000),
        revokedAt: null,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "agent_token_active2",
        userId: "agent_user",
        clientId: null,
        name: "Second active",
        tokenPrefix: "tok_b",
        tokenHash: "hash-b",
        scopesJson: '["read:events","read:news"]',
        expiresAt: null,
        revokedAt: null,
        createdAt: new Date(now - 4 * day),
      },
    ]);
    await db.insert(agentAuditLogs).values([
      {
        id: "agent_log_a",
        userId: "agent_user",
        tokenId: "agent_token_active",
        toolName: "events.list",
        action: "read",
        outcome: "ok",
        summary: '{"count":2}',
        createdAt: new Date(now - day),
      },
      {
        id: "agent_log_b",
        userId: "agent_user",
        tokenId: "agent_token_active",
        toolName: "news.search",
        action: "read",
        outcome: "denied",
        summary: "Denied read",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "agent_log_c",
        userId: "agent_user",
        tokenId: "agent_token_revoked",
        toolName: "token.revoke",
        action: "write",
        outcome: "ok",
        summary: '{"revokedPrefix":"tok_r"}',
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "agent_log_d",
        userId: "agent_user",
        tokenId: "agent_token_active",
        toolName: "events.list",
        action: "read",
        outcome: "error",
        summary: "Read failed",
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and filters OAuth clients and agent tokens", async () => {
    const clients = await listOauthClientsAdminPage(testEnv, { pageSize: 2 });
    expect(clients.totalCount).toBe(4);
    expect(clients.totalPages).toBe(2);
    expect(clients.items.map((item) => item.id)).toEqual(["agent_client_a", "agent_client_b"]);

    const clientsPage2 = await listOauthClientsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(clientsPage2.items.map((item) => item.id)).toEqual(["agent_client_c", "agent_client_d"]);

    const byName = await listOauthClientsAdminPage(testEnv, { query: "ALPHA" });
    expect(byName.items.map((item) => item.id)).toEqual(["agent_client_a"]);

    const byClientId = await listOauthClientsAdminPage(testEnv, { query: "beta-tool" });
    expect(byClientId.items.map((item) => item.id)).toEqual(["agent_client_b"]);

    const publicClients = await listOauthClientsAdminPage(testEnv, { kind: "public" });
    expect(publicClients.items.map((item) => item.id)).toEqual([
      "agent_client_a",
      "agent_client_c",
    ]);

    const confidentialClients = await listOauthClientsAdminPage(testEnv, { kind: "confidential" });
    expect(confidentialClients.items.map((item) => item.id)).toEqual([
      "agent_client_b",
      "agent_client_d",
    ]);

    const client = await getOauthClientAdmin(testEnv, "agent_client_a");
    expect(client?.name).toBe("Alpha MCP");
    expect(client?.redirectUris).toEqual(["http://127.0.0.1:8788/callback"]);
    expect(client?.allowedScopes).toEqual(["read:events"]);
    expect(await getOauthClientAdmin(testEnv, "missing-client")).toBeNull();

    const tokens = await listAgentTokensAdminPage(testEnv, { pageSize: 2 });
    expect(tokens.totalCount).toBe(4);
    expect(tokens.totalPages).toBe(2);
    expect(tokens.items.map((item) => item.id)).toEqual([
      "agent_token_active",
      "agent_token_revoked",
    ]);
    expect(tokens.items[0]?.status).toBe("active");
    expect(tokens.items[1]?.status).toBe("revoked");

    const tokensPage2 = await listAgentTokensAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(tokensPage2.items.map((item) => item.id)).toEqual([
      "agent_token_expired",
      "agent_token_active2",
    ]);
    expect(tokensPage2.items[0]?.status).toBe("expired");

    const byClient = await listAgentTokensAdminPage(testEnv, { query: "alpha-client" });
    expect(byClient.items.map((item) => item.id)).toEqual(["agent_token_active"]);

    const byMember = await listAgentTokensAdminPage(testEnv, { query: "agent tester" });
    expect(byMember.items).toHaveLength(4);

    const activeTokens = await listAgentTokensAdminPage(testEnv, { status: "active" });
    expect(activeTokens.items.map((item) => item.id)).toEqual([
      "agent_token_active",
      "agent_token_active2",
    ]);

    const revokedTokens = await listAgentTokensAdminPage(testEnv, { status: "revoked" });
    expect(revokedTokens.items.map((item) => item.id)).toEqual(["agent_token_revoked"]);

    const expiredTokens = await listAgentTokensAdminPage(testEnv, { status: "expired" });
    expect(expiredTokens.items.map((item) => item.id)).toEqual(["agent_token_expired"]);
  });

  it("pages, searches, and filters agent audit logs", async () => {
    const page = await listAgentAuditLogsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["agent_log_a", "agent_log_b"]);
    expect(page.items[0]?.memberName).toBe("Agent Tester");

    const secondPage = await listAgentAuditLogsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["agent_log_c", "agent_log_d"]);

    const byTool = await listAgentAuditLogsAdminPage(testEnv, { query: "events.list" });
    expect(byTool.items.map((item) => item.id)).toEqual(["agent_log_a", "agent_log_d"]);

    const byOutcomeSearch = await listAgentAuditLogsAdminPage(testEnv, { query: "denied" });
    expect(byOutcomeSearch.items.map((item) => item.id)).toEqual(["agent_log_b"]);

    const bySummary = await listAgentAuditLogsAdminPage(testEnv, { query: "revokedprefix" });
    expect(bySummary.items.map((item) => item.id)).toEqual(["agent_log_c"]);

    const byActor = await listAgentAuditLogsAdminPage(testEnv, { query: "agent tester" });
    expect(byActor.items).toHaveLength(4);

    const okOutcome = await listAgentAuditLogsAdminPage(testEnv, { outcome: "ok" });
    expect(okOutcome.items.map((item) => item.id)).toEqual(["agent_log_a", "agent_log_c"]);

    const toolName = await listAgentAuditLogsAdminPage(testEnv, { toolName: "events.list" });
    expect(toolName.items.map((item) => item.id)).toEqual(["agent_log_a", "agent_log_d"]);

    const clamped = await listAgentAuditLogsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
    expect(page.outcomes).toEqual(["denied", "error", "ok"]);
    expect(page.tools).toEqual(["events.list", "news.search", "token.revoke"]);
  });
});
