import { applyD1Migrations, env } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import { handleAgentAccessRootRequest, MCP_RATE_LIMIT_MAX } from "@/api/routes/agentaccess";
import { agentAuditLogs } from "@/features/agentaccess/schema";
import {
  createOauthClientAdmin,
  issueOauthAuthorizationCode,
  mintPersonalAccessToken,
  registerOauthClient,
  verifyAgentBearerToken,
} from "@/features/agentaccess/service";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import { attendanceEvents } from "@/features/attendance/schema";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import { ctfEvents, ctfFlags } from "@/features/ctf/schema";
import { eventAttendees, events } from "@/features/events/schema";
import { examArchives, examFiles } from "@/features/exambank/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { functionaryAssignments, functionaryRoles } from "@/features/functionaries/schema";
import { galleryAlbums } from "@/features/gallery/schema";
import { luciaCandidates } from "@/features/lucia/schema";
import { adBanners, instagramEmbeds, newsPosts, staticPages } from "@/features/pages/schema";
import { pollChoices, pollQuestions } from "@/features/polls/schema";
import { publicationCollections } from "@/features/publications/schema";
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

async function callMcp(
  token: string,
  rpc: Record<string, unknown>,
  targetEnv: PlatformEnv = testEnv,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const res = await handleAgentAccessRootRequest(
    new Request("https://datateknologerna.org/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
      body: JSON.stringify(rpc),
    }),
    targetEnv,
  );
  if (!res) throw new Error("Expected MCP response");
  return res;
}

describe("Wave 5 Agent Access runtime (OAuth 2.1 refresh/revoke/RFC 8707, /mcp hardening, expanded MCP tools)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    await syncAssociationPermissions(testEnv, "date");
    const now = new Date();
    const nowMs = now.getTime();
    const db = createDb(testEnv.DB);

    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES
           ('w5_super', 'Wave5 Super', 'w5super', 'w5-super@abo.fi', 1, 1, 1, ?, ?),
           ('w5_staff', 'Wave5 Staff', 'w5staff', 'w5-staff@abo.fi', 1, 1, 0, ?, ?),
           ('w5_member', 'Wave5 Member', 'w5member', 'w5-member@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs, nowMs, nowMs, nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO member_permissions (user_id, permission_key, granted_at)
         VALUES
           ('w5_staff', 'members.member.view', ?),
           ('w5_staff', 'members.member.change', ?)`,
      ).bind(nowMs, nowMs),
    ]);

    await db
      .insert(events)
      .values({
        id: "w5_evt_1",
        slug: "w5-sitz",
        titleSv: "Wave5 Sitz",
        passcode: "W5-SECRET-CODE",
        eventDateStart: now,
        eventDateEnd: new Date(nowMs + 3_600_000),
        signUpEnabled: true,
        signUpMaxParticipants: 50,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(eventAttendees)
      .values({
        id: "w5_att_1",
        eventId: "w5_evt_1",
        email: "attendee-secret@abo.fi",
        firstName: "Secret",
        lastName: "Attendee",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(eventBillingConfigurations)
      .values({
        id: "w5_bill_cfg_1",
        eventId: "w5_evt_1",
        integrationType: "invoice",
        dueDate: new Date(nowMs + 86_400_000),
        basePriceCents: 2000,
        selectionPricesJson: JSON.stringify({ standard: 2000, vip: 3500 }),
        currency: "EUR",
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(eventInvoices)
      .values({
        id: "w5_inv_1",
        eventId: "w5_evt_1",
        attendeeId: "w5_att_1",
        invoiceNumber: "W5-2026-001",
        referenceNumber: "55000012",
        amountCents: 2000,
        currency: "EUR",
        invoiceDate: now,
        dueDate: new Date(nowMs + 86_400_000),
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(newsPosts)
      .values([
        {
          id: "w5_news_1",
          slug: "w5-news-alpha",
          titleSv: "Wave5 Alpha News",
          bodySv: "<p>Alpha body</p>",
          publishedAt: new Date(nowMs - 3000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "w5_news_2",
          slug: "w5-news-beta",
          titleSv: "Wave5 Beta News",
          bodySv: "<p>Beta body</p>",
          publishedAt: new Date(nowMs - 2000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "w5_news_3",
          slug: "w5-news-gamma",
          titleSv: "Wave5 Gamma News",
          bodySv: "<p>Gamma body</p>",
          publishedAt: new Date(nowMs - 1000),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(staticPages)
      .values({
        id: "w5_page_1",
        slug: "w5-about",
        titleSv: "Om Wave5",
        bodySv: "<p>Info</p>",
        published: true,
        membersOnly: false,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(pollQuestions)
      .values({
        id: "w5_poll_1",
        questionSv: "Best lunch?",
        restriction: "members",
        ended: false,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(pollChoices)
      .values({
        id: "w5_choice_1",
        questionId: "w5_poll_1",
        labelSv: "Kåren",
        votes: 5,
        sortOrder: 1,
      })
      .onConflictDoNothing();

    await db
      .insert(bookableRooms)
      .values({
        id: "w5_room_1",
        slug: "w5-room",
        nameSv: "Wave5 Rum",
        descriptionSv: "Mötesrum",
        codeGeneration: 1,
        bookingCodeHash: "hash-secret",
        isActive: true,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(roomBookings)
      .values({
        id: "w5_bk_1",
        roomId: "w5_room_1",
        authorId: "w5_member",
        title: "Secret Booking Title",
        bookerName: "Secret Booker",
        bookerEmail: "booker@abo.fi",
        purpose: "Top secret",
        startsAt: now,
        endsAt: new Date(nowMs + 3_600_000),
        status: "confirmed",
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(expenseClaims)
      .values({
        id: "w5_claim_1",
        submittedById: "w5_member",
        recipientName: "Secret Claimant",
        description: "Secret receipt",
        amountCents: 3250,
        paymentMethod: "bank",
        bankAccount: "FI9999999999999999",
        status: "pending",
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(attendanceEvents)
      .values({
        id: "w5_att_evt_1",
        slug: "w5-meeting",
        title: "Wave5 Meeting",
        description: "Annual meeting",
        startAt: now,
        allowNonMembers: false,
        codeSecret: "NEVER-EXPOSE-TOTP-SECRET",
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(ctfEvents)
      .values({
        id: "w5_ctf_1",
        slug: "w5-ctf",
        titleSv: "Wave5 CTF",
        startDate: now,
        endDate: new Date(nowMs + 3_600_000),
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(ctfFlags)
      .values({
        id: "w5_flag_seed",
        ctfId: "w5_ctf_1",
        slug: "w5-flag-seed",
        title: "Seed Flag",
        flagValue: "DATE{hidden_seed_flag}",
        solution: "Hidden solution",
      })
      .onConflictDoNothing();

    await db
      .insert(galleryAlbums)
      .values({
        id: "w5_album_1",
        slug: "w5-gala",
        titleSv: "Wave5 Gala",
        year: 2026,
        membersOnly: false,
        hideForGulis: false,
        publishedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(publicationCollections)
      .values({
        id: "w5_pub_col_1",
        slug: "w5-journal",
        titleSv: "Wave5 Journal",
        accessMode: "public",
        passwordHash: "secret-pub-hash",
        isActive: true,
        sortOrder: 1,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(adBanners)
      .values({
        id: "w5_ad_1",
        name: "Wave5 Sponsor",
        targetUrl: "https://sponsor.example.org",
        imageUrl: "https://sponsor.example.org/logo.png",
        isActive: true,
        sortOrder: 1,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(archiveCollections)
      .values({
        id: "w5_arch_col_1",
        slug: "w5-minutes",
        titleSv: "Protokoll 2026",
        collectionType: "documents",
        hideForGulis: false,
        publishedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(archiveDocuments)
      .values({
        id: "w5_arch_doc_1",
        collectionId: "w5_arch_col_1",
        title: "Styrelsemöte 1",
        storageKey: "archive/2026/mote-1.pdf",
        isPublicFile: false,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(examArchives)
      .values({
        id: "w5_exam_1",
        slug: "w5-algoritmer",
        title: "Algoritmer och datastrukturer",
        courseCode: "IT001",
        hideForGulis: false,
        publishedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(examFiles)
      .values({
        id: "w5_exam_file_1",
        archiveId: "w5_exam_1",
        title: "Tentamen 2025",
        storageKey: "exambank/it001/2025.pdf",
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(functionaryRoles)
      .values({
        id: "w5_func_role_1",
        titleSv: "Ordförande",
        titleEn: "Chair",
        isBoard: true,
        isTutor: false,
        sortOrder: 1,
      })
      .onConflictDoNothing();

    await db
      .insert(functionaryAssignments)
      .values({
        id: "w5_func_assign_1",
        roleId: "w5_func_role_1",
        userId: "w5_member",
        displayName: "Wave5 Officer",
        year: 2026,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(instagramEmbeds)
      .values({
        id: "w5_ig_1",
        embedUrl: "https://www.instagram.com/p/Wave5SeedPost/",
        imageUrl: "",
        caption: "Wave5 seed post",
        publishedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(luciaCandidates)
      .values({
        id: "w5_lucia_1",
        slug: "w5-kandidat",
        title: "Kandidat Wave5",
        content: "Bio text",
        imgUrl: "",
        pollUrl: "",
        publishedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing();
  });

  it("supports OAuth 2.1 refresh_token rotation, scope narrowing, RFC 7009 revocation, RFC 8707 resource binding, and both PRM paths", async () => {
    // Both protected resource metadata paths work
    const prmRoot = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-protected-resource"),
      testEnv,
    );
    const prmMcp = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-protected-resource/mcp"),
      testEnv,
    );
    expect(prmRoot?.status).toBe(200);
    expect(prmMcp?.status).toBe(200);
    const prmRootJson = (await prmRoot?.json()) as { resource: string };
    const prmMcpJson = (await prmMcp?.json()) as { resource: string };
    expect(prmRootJson.resource).toBe("https://datateknologerna.org/mcp");
    expect(prmMcpJson.resource).toBe("https://datateknologerna.org/mcp");

    // Authorization server metadata advertises refresh_token and revocation_endpoint
    const asMetaRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-authorization-server"),
      testEnv,
    );
    expect(asMetaRes?.status).toBe(200);
    const asMeta = (await asMetaRes?.json()) as {
      grant_types_supported: string[];
      revocation_endpoint: string;
    };
    expect(asMeta.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    expect(asMeta.revocation_endpoint).toBe("https://datateknologerna.org/api/v1/oauth/revoke");

    const clientCreated = await createOauthClientAdmin(testEnv, {
      clientId: "w5-confidential-client",
      name: "Wave5 Confidential Client",
      redirectUris: ["http://127.0.0.1:8790/cb"],
      allowedScopes: ["read:events", "read:news"],
      isPublic: false,
    });
    expect(clientCreated.ok).toBe(true);
    if (!clientCreated.ok || !clientCreated.clientSecret) return;

    const verifier = "wave5-pkce-verifier-with-plenty-of-entropy-for-s256-validation-987654";
    const challenge = await computePkceChallenge(verifier);

    // Mismatched resource indicator at code issuance fails with invalid_target
    const badResourceCode = await issueOauthAuthorizationCode(testEnv, {
      userId: "w5_super",
      clientId: "w5-confidential-client",
      redirectUri: "http://127.0.0.1:8790/cb",
      scopes: ["read:events", "read:news"],
      codeChallenge: challenge,
      resource: "https://evil.example/mcp",
      canonicalResource: "https://datateknologerna.org/mcp",
    });
    expect(badResourceCode).toEqual({ ok: false, code: "invalid_target" });

    const issued = await issueOauthAuthorizationCode(testEnv, {
      userId: "w5_super",
      clientId: "w5-confidential-client",
      redirectUri: "http://127.0.0.1:8790/cb",
      scopes: ["read:events", "read:news"],
      codeChallenge: challenge,
      resource: "https://datateknologerna.org/mcp",
      canonicalResource: "https://datateknologerna.org/mcp",
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    // Mismatched resource indicator on /token returns 400 invalid_target without consuming the code
    const badTargetRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: issued.code,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
          redirect_uri: "http://127.0.0.1:8790/cb",
          code_verifier: verifier,
          resource: "https://other.example/mcp",
        }).toString(),
      }),
      testEnv,
    );
    expect(badTargetRes.status).toBe(400);
    expect((await badTargetRes.json()) as { error: string }).toMatchObject({
      error: "invalid_target",
    });

    // Valid exchange returns access_token and refresh_token
    const tokenRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: issued.code,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
          redirect_uri: "http://127.0.0.1:8790/cb",
          code_verifier: verifier,
          resource: "https://datateknologerna.org/mcp",
        }).toString(),
      }),
      testEnv,
    );
    expect(tokenRes.status).toBe(200);
    const token1 = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    expect(token1.access_token.startsWith("dtp_")).toBe(true);
    expect(token1.refresh_token.startsWith("dtr_")).toBe(true);
    expect(token1.scope).toBe("read:events read:news");

    // Scope escalation on refresh fails with invalid_scope (and consumes token)
    // First test wrong resource on refresh -> invalid_target without consuming refresh_token
    const badRefreshTarget = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: token1.refresh_token,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
          resource: "https://attacker.example/mcp",
        }).toString(),
      }),
      testEnv,
    );
    expect(badRefreshTarget.status).toBe(400);
    expect((await badRefreshTarget.json()) as { error: string }).toMatchObject({
      error: "invalid_target",
    });

    // Valid refresh with scope narrowing rotates refresh_token
    const refreshedRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: token1.refresh_token,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
          scope: "read:events",
          resource: "https://datateknologerna.org/mcp",
        }).toString(),
      }),
      testEnv,
    );
    expect(refreshedRes.status).toBe(200);
    const token2 = (await refreshedRes.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    expect(token2.access_token).not.toBe(token1.access_token);
    expect(token2.refresh_token).not.toBe(token1.refresh_token);
    expect(token2.scope).toBe("read:events");

    // Revoking access_token and refresh_token via POST /api/v1/oauth/revoke is idempotent
    expect(await verifyAgentBearerToken(testEnv, token2.access_token)).not.toBeNull();
    const revokeAccess = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: token2.access_token,
          token_type_hint: "access_token",
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
        }).toString(),
      }),
      testEnv,
    );
    expect(revokeAccess.status).toBe(200);
    expect(await verifyAgentBearerToken(testEnv, token2.access_token)).toBeNull();

    // Idempotent second revoke returns 200
    const revokeAccessAgain = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: token2.access_token,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
        }).toString(),
      }),
      testEnv,
    );
    expect(revokeAccessAgain.status).toBe(200);

    // Revoke refresh_token and verify it can no longer refresh
    const revokeRefresh = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: token2.refresh_token,
          token_type_hint: "refresh_token",
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
        }).toString(),
      }),
      testEnv,
    );
    expect(revokeRefresh.status).toBe(200);

    const afterRevokeRefresh = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: token2.refresh_token,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
        }).toString(),
      }),
      testEnv,
    );
    expect(afterRevokeRefresh.status).toBe(400);

    // Replaying an already-rotated refresh_token fails with 400 invalid_grant and revokes the active grant family
    const replayIssued = await issueOauthAuthorizationCode(testEnv, {
      userId: "w5_super",
      clientId: "w5-confidential-client",
      redirectUri: "http://127.0.0.1:8790/cb",
      scopes: ["read:events"],
      codeChallenge: challenge,
      resource: "https://datateknologerna.org/mcp",
      canonicalResource: "https://datateknologerna.org/mcp",
    });
    expect(replayIssued.ok).toBe(true);
    if (!replayIssued.ok) return;
    const replayGrantRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: replayIssued.code,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
          redirect_uri: "http://127.0.0.1:8790/cb",
          code_verifier: verifier,
          resource: "https://datateknologerna.org/mcp",
        }).toString(),
      }),
      testEnv,
    );
    expect(replayGrantRes.status).toBe(200);
    const replayGrant1 = (await replayGrantRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    const replayRotateRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: replayGrant1.refresh_token,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
        }).toString(),
      }),
      testEnv,
    );
    expect(replayRotateRes.status).toBe(200);
    const replayGrant2 = (await replayRotateRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(await verifyAgentBearerToken(testEnv, replayGrant2.access_token)).not.toBeNull();

    const replayRefresh = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: replayGrant1.refresh_token,
          client_id: "w5-confidential-client",
          client_secret: clientCreated.clientSecret,
        }).toString(),
      }),
      testEnv,
    );
    expect(replayRefresh.status).toBe(400);
    expect((await replayRefresh.json()) as { error: string }).toMatchObject({
      error: "invalid_grant",
    });
    expect(await verifyAgentBearerToken(testEnv, replayGrant2.access_token)).toBeNull();

    // Register a public client to test scope escalation rejection on refresh
    await registerOauthClient(testEnv, {
      clientId: "w5-public-client",
      name: "Wave5 Public Client",
      redirectUris: ["http://127.0.0.1:8791/cb"],
      allowedScopes: ["read:events", "read:news"],
    });
    const pubCode = await issueOauthAuthorizationCode(testEnv, {
      userId: "w5_super",
      clientId: "w5-public-client",
      redirectUri: "http://127.0.0.1:8791/cb",
      scopes: ["read:events"],
      codeChallenge: challenge,
    });
    expect(pubCode.ok).toBe(true);
    if (!pubCode.ok) return;
    const pubTokRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          code: pubCode.code,
          client_id: "w5-public-client",
          redirect_uri: "http://127.0.0.1:8791/cb",
          code_verifier: verifier,
        }),
      }),
      testEnv,
    );
    const pubTok = (await pubTokRes.json()) as { refresh_token: string };
    const escalateRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "refresh_token",
          refresh_token: pubTok.refresh_token,
          client_id: "w5-public-client",
          scope: "read:events read:news",
        }),
      }),
      testEnv,
    );
    expect(escalateRes.status).toBe(400);
    expect((await escalateRes.json()) as { error: string }).toMatchObject({
      error: "invalid_scope",
    });
  });

  it("enforces MCP_ENABLED kill-switch, DNS rebinding Origin checks, ping, notifications/initialized, tools/list audit, and per-token rate limit", async () => {
    const disabledEnv: PlatformEnv = { ...testEnv, MCP_ENABLED: "false" };

    expect(
      (
        await handleAgentAccessRootRequest(
          new Request("https://datateknologerna.org/.well-known/oauth-protected-resource"),
          disabledEnv,
        )
      )?.status,
    ).toBe(404);
    expect(
      (
        await handleAgentAccessRootRequest(
          new Request("https://datateknologerna.org/.well-known/oauth-protected-resource/mcp"),
          disabledEnv,
        )
      )?.status,
    ).toBe(404);
    expect(
      (
        await handleAgentAccessRootRequest(
          new Request("https://datateknologerna.org/.well-known/oauth-authorization-server"),
          disabledEnv,
        )
      )?.status,
    ).toBe(404);
    expect(
      (
        await handleAgentAccessRootRequest(
          new Request("https://datateknologerna.org/mcp", { method: "POST" }),
          disabledEnv,
        )
      )?.status,
    ).toBe(404);
    expect(
      (
        await apiApp.fetch(
          new Request("https://datateknologerna.org/api/v1/oauth/token", { method: "POST" }),
          disabledEnv,
        )
      ).status,
    ).toBe(404);

    const minted = await mintPersonalAccessToken(testEnv, {
      userId: "w5_super",
      name: "Hardening token",
      scopes: ["read:news"],
    });
    expect(minted.ok).toBe(true);
    if (!minted.ok) return;

    // Cross-origin Origin header rejected with 403
    const crossOrigin = await callMcp(
      minted.rawToken,
      { jsonrpc: "2.0", id: 1, method: "ping" },
      testEnv,
      { Origin: "https://evil.example" },
    );
    expect(crossOrigin.status).toBe(403);

    // Malformed Origin header rejected with 403
    const nullOrigin = await callMcp(
      minted.rawToken,
      { jsonrpc: "2.0", id: 2, method: "ping" },
      testEnv,
      { Origin: "null" },
    );
    expect(nullOrigin.status).toBe(403);

    // Same-origin Origin header allowed
    const sameOrigin = await callMcp(
      minted.rawToken,
      { jsonrpc: "2.0", id: 3, method: "ping" },
      testEnv,
      { Origin: "https://datateknologerna.org" },
    );
    expect(sameOrigin.status).toBe(200);
    expect(await sameOrigin.json()).toEqual({ jsonrpc: "2.0", id: 3, result: {} });

    // Non-browser client (no Origin) ping succeeds
    const pingRes = await callMcp(minted.rawToken, { jsonrpc: "2.0", id: 4, method: "ping" });
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ jsonrpc: "2.0", id: 4, result: {} });

    // notifications/initialized returns 202 Accepted with empty body
    const notifRes = await callMcp(minted.rawToken, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notifRes.status).toBe(202);
    expect(await notifRes.text()).toBe("");

    // tools/list returns annotations and records an audit log entry
    const listRes = await callMcp(minted.rawToken, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/list",
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          annotations?: {
            readOnlyHint: boolean;
            destructiveHint: boolean;
            idempotentHint: boolean;
          };
        }>;
      };
    };
    const newsListTool = listJson.result.tools.find((t) => t.name === "news_post_list");
    expect(newsListTool?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });

    const db = createDb(testEnv.DB);
    const listAudits = await db
      .select()
      .from(agentAuditLogs)
      .where(
        and(eq(agentAuditLogs.tokenId, minted.tokenId), eq(agentAuditLogs.toolName, "tools/list")),
      );
    expect(listAudits.length).toBeGreaterThanOrEqual(1);

    // Per-token rate limiting (60 req/min -> 61st returns 429 with Retry-After)
    const rlToken = await mintPersonalAccessToken(testEnv, {
      userId: "w5_super",
      name: "Rate limit token",
      scopes: ["read:news"],
    });
    expect(rlToken.ok).toBe(true);
    if (!rlToken.ok) return;

    // Seed counter at MCP_RATE_LIMIT_MAX so the very next request hits 429 cleanly
    await testEnv.DB.prepare(
      `INSERT OR REPLACE INTO auth_rate_limits (key, count, reset_at) VALUES (?, ?, ?)`,
    )
      .bind(`mcp:token:${rlToken.tokenId}`, MCP_RATE_LIMIT_MAX, Date.now() + 60_000)
      .run();

    const rateLimited = await callMcp(rlToken.rawToken, {
      jsonrpc: "2.0",
      id: 61,
      method: "ping",
    });
    expect(rateLimited.status).toBe(429);
    expect(Number(rateLimited.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
  });

  it("executes cursor pagination, search, all *_get tools, 6 new apps, and write/activation tools with strict privacy guards", async () => {
    const superToken = await mintPersonalAccessToken(testEnv, {
      userId: "w5_super",
      name: "Full Wave5 Token",
      scopes: [
        "read:news",
        "read:staticpages",
        "read:events",
        "read:polls",
        "read:booking",
        "read:expenses",
        "read:attendance",
        "read:ctf",
        "write:ctf",
        "delete:ctf",
        "read:gallery",
        "read:publications",
        "read:members",
        "write:members",
        "read:ads",
        "write:ads",
        "read:archive",
        "read:exambank",
        "read:functionaries",
        "write:functionaries",
      ],
    });
    expect(superToken.ok).toBe(true);
    if (!superToken.ok) return;

    const invoke = async (
      name: string,
      args: Record<string, unknown> = {},
      token = superToken.rawToken,
      targetEnv: PlatformEnv = testEnv,
    ) => {
      const res = await callMcp(
        token,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        targetEnv,
      );
      expect(res.status).toBe(200);
      return (await res.json()) as {
        result: {
          isError: boolean;
          content: Array<{ text: string }>;
          structuredContent?: Record<string, unknown>;
        };
      };
    };

    // 1. Cursor pagination + search on news_post_list
    const page1 = await invoke("news_post_list", { search: "Wave5", limit: 2 });
    expect(page1.result.isError).toBe(false);
    const p1Data = page1.result.structuredContent as {
      items: Array<{ slug: string }>;
      nextCursor: string | null;
    };
    expect(p1Data.items).toHaveLength(2);
    expect(typeof p1Data.nextCursor).toBe("string");

    const page2 = await invoke("news_post_list", {
      search: "Wave5",
      limit: 2,
      cursor: p1Data.nextCursor,
    });
    expect(page2.result.isError).toBe(false);
    const p2Data = page2.result.structuredContent as {
      items: Array<{ slug: string }>;
      nextCursor: string | null;
    };
    expect(p2Data.items).toHaveLength(1);
    expect(p2Data.nextCursor).toBeNull();

    const badCursor = await invoke("news_post_list", { cursor: "corrupt-cursor!!!" });
    expect(badCursor.result.isError).toBe(true);

    // 2. Core *_get detail tools (secrets & PII stripped)
    const newsGet = await invoke("news_post_get", { slug: "w5-news-alpha" });
    expect(newsGet.result.isError).toBe(false);
    expect(newsGet.result.structuredContent?.title_sv).toBe("Wave5 Alpha News");

    const pageGet = await invoke("staticpages_page_get", { slug: "w5-about" });
    expect(pageGet.result.isError).toBe(false);
    expect(pageGet.result.structuredContent?.title_sv).toBe("Om Wave5");

    const evtGet = await invoke("events_event_get", { slug: "w5-sitz" });
    expect(evtGet.result.isError).toBe(false);
    expect(evtGet.result.content[0]?.text).not.toContain("W5-SECRET-CODE");

    const itemsOf = <T = Record<string, unknown>>(res: {
      result: { structuredContent?: Record<string, unknown> };
    }): T[] => {
      const items = res.result.structuredContent?.items;
      return Array.isArray(items) ? (items as T[]) : [];
    };

    const pollGet = await invoke("polls_poll_get", { id: "w5_poll_1" });
    expect(pollGet.result.isError).toBe(false);
    const pollChoicesList = pollGet.result.structuredContent?.choices;
    expect(Array.isArray(pollChoicesList) ? pollChoicesList.length : 0).toBe(1);

    const roomGet = await invoke("booking_room_get", { slug: "w5-room" });
    expect(roomGet.result.isError).toBe(false);
    expect(roomGet.result.content[0]?.text).not.toContain("hash-secret");

    const bkList = await invoke("booking_booking_list", { limit: 10 });
    const bkHandle = itemsOf<{ handle: string }>(bkList)[0]?.handle;
    expect(bkHandle).toMatch(/^h_[0-9a-f]{12}$/);
    const bkGet = await invoke("booking_booking_get", { handle: bkHandle });
    expect(bkGet.result.isError).toBe(false);
    expect(bkGet.result.content[0]?.text).not.toContain("Secret Booker");
    expect(bkGet.result.content[0]?.text).not.toContain("Secret Booking Title");

    const expList = await invoke("expenses_claim_list", { limit: 10 });
    const expHandle = itemsOf<{ handle: string }>(expList)[0]?.handle;
    expect(expHandle).toMatch(/^h_[0-9a-f]{12}$/);
    const expGet = await invoke("expenses_claim_get", { handle: expHandle });
    expect(expGet.result.isError).toBe(false);
    expect(expGet.result.content[0]?.text).not.toContain("FI9999999999999999");
    expect(expGet.result.content[0]?.text).not.toContain("Secret Claimant");

    const attGet = await invoke("attendance_event_get", { slug: "w5-meeting" });
    expect(attGet.result.isError).toBe(false);
    expect(attGet.result.content[0]?.text).not.toContain("NEVER-EXPOSE-TOTP-SECRET");

    const ctfGet = await invoke("ctf_event_get", { slug: "w5-ctf" });
    expect(ctfGet.result.isError).toBe(false);
    expect(ctfGet.result.content[0]?.text).not.toContain("DATE{hidden_seed_flag}");
    expect(ctfGet.result.content[0]?.text).not.toContain("Hidden solution");

    const albumGet = await invoke("gallery_album_get", { slug: "w5-gala" });
    expect(albumGet.result.isError).toBe(false);
    expect(albumGet.result.structuredContent?.title_sv).toBe("Wave5 Gala");

    const pubGet = await invoke("publications_collection_get", { slug: "w5-journal" });
    expect(pubGet.result.isError).toBe(false);
    expect(pubGet.result.content[0]?.text).not.toContain("secret-pub-hash");

    const adGet = await invoke("ads_banner_get", { id: "w5_ad_1" });
    expect(adGet.result.isError).toBe(false);
    expect(adGet.result.structuredContent?.name).toBe("Wave5 Sponsor");

    // 3. ads_banner_update + ctf_flag_create / ctf_flag_delete
    const adUpdate = await invoke("ads_banner_update", {
      id: "w5_ad_1",
      name: "Wave5 Sponsor Updated",
      is_active: false,
    });
    expect(adUpdate.result.isError).toBe(false);
    const adAfter = await invoke("ads_banner_get", { id: "w5_ad_1" });
    expect(adAfter.result.structuredContent?.name).toBe("Wave5 Sponsor Updated");
    expect(adAfter.result.structuredContent?.is_active).toBe(false);

    const flagCreate = await invoke("ctf_flag_create", {
      ctf_id: "w5_ctf_1",
      slug: "w5-new-flag",
      title: "Wave5 New Flag",
      flag_value: "DATE{super_secret_new_flag}",
      clues: "Check headers",
      solution: "Read X-Flag",
    });
    expect(flagCreate.result.isError).toBe(false);
    expect(flagCreate.result.content[0]?.text).not.toContain("DATE{super_secret_new_flag}");
    const flagsListed = await invoke("ctf_flag_list", { ctf_id: "w5_ctf_1" });
    const createdFlag = itemsOf<{ id: string; slug: string }>(flagsListed).find(
      (f) => f.slug === "w5-new-flag",
    );
    expect(createdFlag?.id).toBeTruthy();
    const flagDelete = await invoke("ctf_flag_delete", { id: createdFlag?.id });
    expect(flagDelete.result.isError).toBe(false);

    // 4. 6 new apps: archive, exambank, functionaries (on DaTe) + billing, instagram, lucia (on KK)
    const archCols = await invoke("archive_collection_list", { search: "Protokoll" });
    expect(archCols.result.isError).toBe(false);
    expect(itemsOf(archCols).length).toBeGreaterThan(0);
    const archColGet = await invoke("archive_collection_get", { slug: "w5-minutes" });
    expect(archColGet.result.structuredContent?.document_count).toBe(1);
    const archDocs = await invoke("archive_document_list", { collection_id: "w5_arch_col_1" });
    expect(itemsOf(archDocs).length).toBe(1);

    const examCols = await invoke("exambank_archive_list", { search: "IT001" });
    expect(itemsOf(examCols).length).toBe(1);
    const examGet = await invoke("exambank_archive_get", { slug: "w5-algoritmer" });
    expect(examGet.result.structuredContent?.file_count).toBe(1);
    const examFilesRes = await invoke("exambank_file_list", { archive_id: "w5_exam_1" });
    expect(itemsOf(examFilesRes).length).toBe(1);

    const funcRoles = await invoke("functionaries_role_list", { search: "Ordförande" });
    expect(itemsOf(funcRoles).length).toBe(1);
    const funcRoleGet = await invoke("functionaries_role_get", { id: "w5_func_role_1" });
    expect(funcRoleGet.result.structuredContent?.assignment_count).toBe(1);
    const funcAssigns = await invoke("functionaries_assignment_list", { year: 2026 });
    expect(funcAssigns.result.content[0]?.text).not.toContain("w5_member");
    // Uses a separate namespace (`h_`) so plaintext display_name cannot be correlated with `m_` handles.
    expect(itemsOf<{ member_handle: string | null }>(funcAssigns)[0]?.member_handle).toMatch(
      /^h_[0-9a-f]{12}$/,
    );
    const createdRole = await invoke("functionaries_role_create", {
      title_sv: "Wave5 Sekreterare",
      is_board: true,
    });
    expect(createdRole.result.isError).toBe(false);

    // KK env enables billing, instagram, and lucia
    const kkEnv: PlatformEnv = { ...testEnv, ASSOCIATION_ID: "kk" };
    const kkToken = await mintPersonalAccessToken(kkEnv, {
      userId: "w5_super",
      name: "KK Billing+IG+Lucia Token",
      scopes: [
        "read:billing",
        "read:instagram",
        "write:instagram",
        "delete:instagram",
        "read:lucia",
        "write:lucia",
      ],
    });
    expect(kkToken.ok).toBe(true);
    if (!kkToken.ok) return;

    const billCfgs = await invoke("billing_config_list", {}, kkToken.rawToken, kkEnv);
    expect(itemsOf(billCfgs).length).toBeGreaterThan(0);
    const billCfgGet = await invoke(
      "billing_config_get",
      { event_id: "w5_evt_1" },
      kkToken.rawToken,
      kkEnv,
    );
    expect(billCfgGet.result.structuredContent?.base_price_cents).toBe(2000);
    const billInvs = await invoke(
      "billing_invoice_list",
      { event_id: "w5_evt_1" },
      kkToken.rawToken,
      kkEnv,
    );
    expect(billInvs.result.isError).toBe(false);
    expect(billInvs.result.content[0]?.text).not.toContain("attendee-secret@abo.fi");
    expect(billInvs.result.content[0]?.text).not.toContain("w5_att_1");
    expect(itemsOf<{ attendee_handle: string }>(billInvs)[0]?.attendee_handle).toMatch(
      /^h_[0-9a-f]{12}$/,
    );

    const igList = await invoke("instagram_embed_list", {}, kkToken.rawToken, kkEnv);
    expect(itemsOf(igList).length).toBeGreaterThan(0);
    const igGet = await invoke("instagram_embed_get", { id: "w5_ig_1" }, kkToken.rawToken, kkEnv);
    expect(igGet.result.isError).toBe(false);
    const igCreate = await invoke(
      "instagram_embed_create",
      { embed_url: "https://www.instagram.com/p/Wave5CreatedPost/", caption: "Created via MCP" },
      kkToken.rawToken,
      kkEnv,
    );
    expect(igCreate.result.isError).toBe(false);
    const igDel = await invoke(
      "instagram_embed_delete",
      { id: igCreate.result.structuredContent?.id },
      kkToken.rawToken,
      kkEnv,
    );
    expect(igDel.result.isError).toBe(false);

    const luciaList = await invoke("lucia_candidate_list", {}, kkToken.rawToken, kkEnv);
    expect(itemsOf(luciaList).length).toBeGreaterThan(0);
    const luciaGet = await invoke(
      "lucia_candidate_get",
      { slug: "w5-kandidat" },
      kkToken.rawToken,
      kkEnv,
    );
    expect(luciaGet.result.structuredContent?.title).toBe("Kandidat Wave5");
    const luciaCreate = await invoke(
      "lucia_candidate_create",
      { slug: "w5-kandidat-2", title: "Kandidat 2", content: "Bio 2", published: false },
      kkToken.rawToken,
      kkEnv,
    );
    expect(luciaCreate.result.isError).toBe(false);

    // 5. members_member_get, members_member_deactivate, members_member_activate + security guards
    const staffToken = await mintPersonalAccessToken(testEnv, {
      userId: "w5_staff",
      name: "Staff Member Token",
      scopes: ["read:members", "write:members"],
    });
    expect(staffToken.ok).toBe(true);
    if (!staffToken.ok) return;

    const membersListed = await invoke("members_member_list", { limit: 50 }, staffToken.rawToken);
    expect(membersListed.result.isError).toBe(false);

    // Look up handles issued to staffToken in agent_handle_mappings to test targeted calls
    const handleRows = await testEnv.DB.prepare(
      `SELECT handle, target_id FROM agent_handle_mappings WHERE token_id = ? AND target_app_label = 'members'`,
    )
      .bind(staffToken.tokenId)
      .all<{ handle: string; target_id: string }>();
    const handleFor = (uid: string) =>
      handleRows.results.find((r) => r.target_id === uid)?.handle ?? "";

    const memberHandle = handleFor("w5_member");
    const staffHandle = handleFor("w5_staff");
    const superHandle = handleFor("w5_super");
    expect(memberHandle).toMatch(/^m_[0-9a-f]{12}$/);
    expect(staffHandle).toMatch(/^m_[0-9a-f]{12}$/);
    expect(superHandle).toMatch(/^m_[0-9a-f]{12}$/);

    // members_member_get returns opaque handle without PII
    const memGet = await invoke(
      "members_member_get",
      { handle: memberHandle },
      staffToken.rawToken,
    );
    expect(memGet.result.isError).toBe(false);
    expect(memGet.result.structuredContent?.handle).toBe(memberHandle);
    expect(memGet.result.content[0]?.text).not.toContain("w5-member@abo.fi");

    // Staff cannot deactivate self
    const selfDeact = await invoke(
      "members_member_deactivate",
      { handle: staffHandle },
      staffToken.rawToken,
    );
    expect(selfDeact.result.isError).toBe(true);
    expect(selfDeact.result.content[0]?.text).toContain("own account");

    // Non-superuser staff cannot deactivate or activate a superuser
    const superDeact = await invoke(
      "members_member_deactivate",
      { handle: superHandle },
      staffToken.rawToken,
    );
    expect(superDeact.result.isError).toBe(true);
    expect(superDeact.result.content[0]?.text).toContain("superusers");

    const superAct = await invoke(
      "members_member_activate",
      { handle: superHandle },
      staffToken.rawToken,
    );
    expect(superAct.result.isError).toBe(true);

    // Staff CAN deactivate and re-activate regular member by opaque handle
    const deactOk = await invoke(
      "members_member_deactivate",
      { handle: memberHandle },
      staffToken.rawToken,
    );
    expect(deactOk.result.isError).toBe(false);
    expect(deactOk.result.structuredContent).toEqual({
      deactivated: true,
      handle: memberHandle,
      is_active: false,
    });

    const actOk = await invoke(
      "members_member_activate",
      { handle: memberHandle },
      staffToken.rawToken,
    );
    expect(actOk.result.isError).toBe(false);
    expect(actOk.result.structuredContent).toEqual({
      activated: true,
      handle: memberHandle,
      is_active: true,
    });
  });
});
