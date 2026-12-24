import { applyD1Migrations, env } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import { handleAgentAccessRootRequest } from "@/api/routes/agentaccess";
import {
  deleteOauthClientAdmin,
  isDynamicClientRegistrationEnabled,
  registerDynamicOauthClient,
  setDynamicClientRegistrationEnabled,
  verifyDynamicRegistrationAccess,
} from "@/features/agentaccess/service";
import { events } from "@/features/events/schema";
import {
  eventPasscodeCookieName,
  hashEventPasscode,
  resolveEventLiveSocketAccess,
} from "@/features/events/service";
import { resolveExamBankRequestAccess, updateExamBankPolicy } from "@/features/exambank/service";
import { EXAM_BANK_GRANT_RESOURCE } from "@/features/exambank/validation";
import { publicationCollections, publications } from "@/features/publications/schema";
import { publicationCookieNameForSlug } from "@/features/publications/service";
import { verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { signAccessGrantToken } from "@/platform/security/grants";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

function createUnusedKvStub(): KVNamespace {
  return new Proxy({} as KVNamespace, {
    get(_target, prop) {
      return () => {
        throw new Error(
          `Unexpected env.CACHE.${String(prop)} call for consistency-sensitive state`,
        );
      };
    },
  });
}

describe("Consistency-sensitive state runs without KV (D1 DCR + signed grant cookies)", () => {
  const noKvEnv: PlatformEnv = {
    ...testEnv,
    CACHE: createUnusedKvStub(),
  };

  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("persists DCR toggle, registration access token, expiry, and revocation in D1 without touching KV", async () => {
    expect(await isDynamicClientRegistrationEnabled(noKvEnv)).toBe(false);

    await setDynamicClientRegistrationEnabled(noKvEnv, true);
    expect(await isDynamicClientRegistrationEnabled(noKvEnv)).toBe(true);

    const metaEnabled = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/.well-known/oauth-authorization-server"),
      noKvEnv,
    );
    const metaJson = (await metaEnabled?.json()) as Record<string, unknown>;
    expect(metaJson.registration_endpoint).toBe(
      "https://datateknologerna.org/api/v1/oauth/register",
    );

    const registered = await registerDynamicOauthClient(noKvEnv, {
      clientName: "D1 DCR Client",
      redirectUris: ["http://127.0.0.1:4321/callback"],
      scope: "read:events",
      tokenEndpointAuthMethod: "none",
    });
    expect(registered.ok).toBe(true);
    if (!registered.ok) return;

    const verified = await verifyDynamicRegistrationAccess(
      noKvEnv,
      registered.clientId,
      registered.registrationAccessToken,
    );
    expect(verified?.clientId).toBe(registered.clientId);

    // Wrong token is rejected
    expect(
      await verifyDynamicRegistrationAccess(noKvEnv, registered.clientId, "rat_wrong_token"),
    ).toBeNull();

    // Expired D1 verification row is rejected
    const db = createDb(noKvEnv.DB);
    const tokenIdentifier = `oauth_dcr_token:${registered.clientId}`;
    await db
      .update(verification)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(verification.identifier, tokenIdentifier));
    expect(
      await verifyDynamicRegistrationAccess(
        noKvEnv,
        registered.clientId,
        registered.registrationAccessToken,
      ),
    ).toBeNull();

    // Restore future expiry, then revoke via deleteOauthClientAdmin and verify row is gone
    await db
      .update(verification)
      .set({ expiresAt: new Date(Date.now() + 60_000) })
      .where(eq(verification.identifier, tokenIdentifier));
    expect(
      await verifyDynamicRegistrationAccess(
        noKvEnv,
        registered.clientId,
        registered.registrationAccessToken,
      ),
    ).not.toBeNull();

    const clientRow = await verifyDynamicRegistrationAccess(
      noKvEnv,
      registered.clientId,
      registered.registrationAccessToken,
    );
    expect(clientRow).not.toBeNull();
    if (!clientRow) return;

    expect(await deleteOauthClientAdmin(noKvEnv, clientRow.id)).toEqual({
      ok: true,
      clientId: registered.clientId,
    });
    expect(
      await verifyDynamicRegistrationAccess(
        noKvEnv,
        registered.clientId,
        registered.registrationAccessToken,
      ),
    ).toBeNull();

    const remainingRows = await db
      .select({ id: verification.id })
      .from(verification)
      .where(eq(verification.identifier, tokenIdentifier));
    expect(remainingRows).toHaveLength(0);

    await setDynamicClientRegistrationEnabled(noKvEnv, false);
    expect(await isDynamicClientRegistrationEnabled(noKvEnv)).toBe(false);
  });

  it("verifies event passcode API and live WebSocket grants via signed cookies without KV and invalidates on rotation", async () => {
    const db = createDb(noKvEnv.DB);
    const now = new Date();
    const eventId = "evt_nokv_passcode";
    const slug = "nokv-passcode-event";

    await db.insert(events).values({
      id: eventId,
      slug,
      titleSv: "Hemlig sitz",
      contentSv: "<p>Secret details</p>",
      eventDateStart: new Date(now.getTime() + 86_400_000),
      eventDateEnd: new Date(now.getTime() + 90_000_000),
      signUpEnabled: true,
      signUpMembersOnly: false,
      passcode: "initial-passcode",
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
      updatedAt: now,
    });

    // Without cookie -> 403 passcode required and WS denied
    const lockedRes = await apiApp.request(
      `https://datateknologerna.org/api/v1/events/${slug}`,
      {},
      noKvEnv,
    );
    expect(lockedRes.status).toBe(403);
    expect(await resolveEventLiveSocketAccess(noKvEnv, eventId, null)).toEqual({ allowed: false });

    // Valid signed cookie -> 200 and WS allowed without KV
    const grantToken = await signAccessGrantToken(noKvEnv, {
      scope: "event_passcode",
      resource: slug,
      passwordHash: await hashEventPasscode("initial-passcode"),
      ttlSeconds: 3600,
    });
    const cookieHeader = `${eventPasscodeCookieName(slug)}=${grantToken}`;

    const unlockedRes = await apiApp.request(
      `https://datateknologerna.org/api/v1/events/${slug}`,
      { headers: { Cookie: cookieHeader } },
      noKvEnv,
    );
    expect(unlockedRes.status).toBe(200);
    expect(await resolveEventLiveSocketAccess(noKvEnv, eventId, cookieHeader)).toMatchObject({
      allowed: true,
      eventSlug: slug,
    });

    // Rotating the event passcode immediately invalidates the signed cookie
    await db.update(events).set({ passcode: "rotated-passcode" }).where(eq(events.id, eventId));

    const afterRotateRes = await apiApp.request(
      `https://datateknologerna.org/api/v1/events/${slug}`,
      { headers: { Cookie: cookieHeader } },
      noKvEnv,
    );
    expect(afterRotateRes.status).toBe(403);
    expect(await resolveEventLiveSocketAccess(noKvEnv, eventId, cookieHeader)).toEqual({
      allowed: false,
    });
  });

  it("verifies publication and exambank password grants via signed cookies without KV and invalidates on rotation", async () => {
    const db = createDb(noKvEnv.DB);
    const now = new Date();
    const pubHash1 = await hashPassword("pub-secret-1");
    const pubHash2 = await hashPassword("pub-secret-2");

    await db.insert(publicationCollections).values({
      id: "pub_col_nokv",
      slug: "nokv-secret-pub",
      titleSv: "Hemlig tidning",
      accessMode: "password",
      passwordHash: pubHash1,
      isActive: true,
      sortOrder: 1,
      createdAt: now,
    });
    await db.insert(publications).values({
      id: "pub_issue_nokv",
      collectionId: "pub_col_nokv",
      slug: "issue-1",
      titleSv: "Nr 1",
      redirectUrl: "https://example.org/issue-1.pdf",
      isPublic: true,
      requiresLogin: false,
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
    });

    // Publication without cookie -> 403
    const lockedPub = await apiApp.request(
      "https://datateknologerna.org/api/v1/publications/nokv-secret-pub/issue-1/file",
      {},
      noKvEnv,
    );
    expect(lockedPub.status).toBe(403);

    // Publication with valid signed cookie -> 302 redirect without touching KV
    const pubToken = await signAccessGrantToken(noKvEnv, {
      scope: "publication",
      resource: "nokv-secret-pub",
      passwordHash: pubHash1,
      ttlSeconds: 3600,
    });
    const pubCookie = `${publicationCookieNameForSlug("nokv-secret-pub")}=${pubToken}`;
    const unlockedPub = await apiApp.request(
      "https://datateknologerna.org/api/v1/publications/nokv-secret-pub/issue-1/file",
      { headers: { Cookie: pubCookie } },
      noKvEnv,
    );
    expect(unlockedPub.status).toBe(302);

    // Rotating publication password invalidates the existing cookie
    await db
      .update(publicationCollections)
      .set({ passwordHash: pubHash2 })
      .where(eq(publicationCollections.id, "pub_col_nokv"));
    const rotatedPub = await apiApp.request(
      "https://datateknologerna.org/api/v1/publications/nokv-secret-pub/issue-1/file",
      { headers: { Cookie: pubCookie } },
      noKvEnv,
    );
    expect(rotatedPub.status).toBe(403);

    // Exambank password grant without KV + invalidation on password rotation
    await updateExamBankPolicy(noKvEnv, {
      requireSignIn: false,
      password: "exam-password-1",
    });
    const deniedExam = await resolveExamBankRequestAccess(noKvEnv, null, null);
    expect(deniedExam.access).toEqual({ allowed: false, reason: "password_required" });
    expect(deniedExam.policy.passwordHash).toBeTruthy();

    const examToken = await signAccessGrantToken(noKvEnv, {
      scope: "exambank",
      resource: EXAM_BANK_GRANT_RESOURCE,
      passwordHash: deniedExam.policy.passwordHash ?? "",
      ttlSeconds: 3600,
    });
    const allowedExam = await resolveExamBankRequestAccess(noKvEnv, null, examToken);
    expect(allowedExam.access).toEqual({ allowed: true });

    await updateExamBankPolicy(noKvEnv, {
      requireSignIn: false,
      password: "exam-password-2",
    });
    const afterRotateExam = await resolveExamBankRequestAccess(noKvEnv, null, examToken);
    expect(afterRotateExam.access).toEqual({ allowed: false, reason: "password_required" });
  });
});
