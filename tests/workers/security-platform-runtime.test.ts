import { applyD1Migrations, env } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import {
  createOauthClientAdmin,
  issueOauthAuthorizationCode,
  updateOauthClientAdmin,
} from "@/features/agentaccess/service";
import { attendanceEvents } from "@/features/attendance/schema";
import { recordAttendanceChange } from "@/features/attendance/service";
import {
  ATTENDANCE_LOCKOUT_SECONDS,
  generateAttendanceTotp,
} from "@/features/attendance/validation";
import { feedbackRecipients } from "@/features/feedback/schema";
import {
  addFeedbackRecipient,
  consumeFeedbackSubmitRateLimit,
  FEEDBACK_SUBMIT_RATE_LIMIT,
} from "@/features/feedback/service";
import {
  consumeBackupCode,
  deletePasskeyAccountForUser,
  regenerateBackupCodes,
} from "@/platform/auth/passkey";
import { account, passkey, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const redirectUri = "http://127.0.0.1:9999/callback";
const pkceVerifier = "security-platform-pkce-verifier-with-plenty-of-entropy-1234567890";

async function computePkceChallenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  let binary = "";
  for (const byte of digest) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function tokenRequest(
  body: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Response> {
  return apiApp.fetch(
    new Request("https://datateknologerna.org/api/v1/oauth/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body: new URLSearchParams(body).toString(),
    }),
    testEnv,
  );
}

describe("Security platform regressions (OAuth client auth, lockouts, feedback, passkeys)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db.insert(user).values([
      {
        id: "sp_oauth_user",
        name: "OAuth User",
        email: "sp-oauth@example.invalid",
        username: "sp-oauth-user",
        emailVerified: true,
        isActive: true,
        isSuperuser: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "sp_pk_user",
        name: "Passkey User",
        email: "sp-pk@example.invalid",
        username: "sp-pk-user",
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "sp_pk_other",
        name: "Other Passkey User",
        email: "sp-pk-other@example.invalid",
        username: "sp-pk-other",
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await db.insert(attendanceEvents).values({
      id: "sp_att_event",
      slug: "sp-attendance-event",
      title: "SP Attendance Event",
      description: "Lockout regression event",
      startAt: new Date("2027-05-01T12:00:00Z"),
      endAt: new Date("2027-05-01T14:00:00Z"),
      allowNonMembers: true,
      codeSecret: "sp-attendance-secret",
      codeValiditySeconds: 30,
      createdAt: now,
    });
  });

  it("requires confidential client secrets, accepts form and Basic auth, rotates secrets, and keeps no-store headers", async () => {
    const created = await createOauthClientAdmin(testEnv, {
      clientId: "sp-confidential-client",
      name: "SP Confidential Client",
      redirectUris: [redirectUri],
      allowedScopes: ["read:events"],
      isPublic: false,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const generatedSecret = created.clientSecret ?? "";
    expect(generatedSecret).toMatch(/^dtcs_/);

    const stored = await testEnv.DB.prepare(
      "SELECT client_secret_hash FROM agent_oauth_clients WHERE client_id = ?",
    )
      .bind("sp-confidential-client")
      .first<{ client_secret_hash: string | null }>();
    expect(stored?.client_secret_hash).toBeTruthy();
    expect(stored?.client_secret_hash).not.toBe(generatedSecret);

    const challenge = await computePkceChallenge(pkceVerifier);
    const issued = await issueOauthAuthorizationCode(testEnv, {
      userId: "sp_oauth_user",
      clientId: "sp-confidential-client",
      redirectUri,
      scopes: ["read:events"],
      codeChallenge: challenge,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    const baseForm = {
      grant_type: "authorization_code",
      code: issued.code,
      client_id: "sp-confidential-client",
      redirect_uri: redirectUri,
      code_verifier: pkceVerifier,
    };

    const missingSecret = await tokenRequest(baseForm);
    expect(missingSecret.status).toBe(401);
    expect(missingSecret.headers.get("Cache-Control")).toBe("no-store");
    expect(await missingSecret.json()).toEqual({ error: "invalid_client" });

    const wrongSecret = await tokenRequest({ ...baseForm, client_secret: "wrong-secret" });
    expect(wrongSecret.status).toBe(401);
    expect(wrongSecret.headers.get("Cache-Control")).toBe("no-store");

    // Failed client authentication must not consume the authorization code.
    const withSecret = await tokenRequest({ ...baseForm, client_secret: generatedSecret });
    expect(withSecret.status).toBe(200);
    expect(withSecret.headers.get("Cache-Control")).toBe("no-store");
    const tokenBody = (await withSecret.json()) as { access_token: string };
    expect(tokenBody.access_token.startsWith("dtp_")).toBe(true);

    const issuedBasic = await issueOauthAuthorizationCode(testEnv, {
      userId: "sp_oauth_user",
      clientId: "sp-confidential-client",
      redirectUri,
      scopes: ["read:events"],
      codeChallenge: challenge,
    });
    expect(issuedBasic.ok).toBe(true);
    if (!issuedBasic.ok) return;
    const basicCredentials = btoa(`sp-confidential-client:${generatedSecret}`);
    const withBasic = await tokenRequest(
      {
        grant_type: "authorization_code",
        code: issuedBasic.code,
        redirect_uri: redirectUri,
        code_verifier: pkceVerifier,
      },
      { Authorization: `Basic ${basicCredentials}` },
    );
    expect(withBasic.status).toBe(200);

    const rotated = await updateOauthClientAdmin(testEnv, created.id, {
      name: "SP Confidential Client",
      redirectUris: [redirectUri],
      allowedScopes: ["read:events"],
      isPublic: false,
      clientSecret: "rotated-confidential-secret-value",
    });
    expect(rotated).toEqual({ ok: true });

    const issuedRotated = await issueOauthAuthorizationCode(testEnv, {
      userId: "sp_oauth_user",
      clientId: "sp-confidential-client",
      redirectUri,
      scopes: ["read:events"],
      codeChallenge: challenge,
    });
    expect(issuedRotated.ok).toBe(true);
    if (!issuedRotated.ok) return;
    const rotatedForm = {
      grant_type: "authorization_code",
      code: issuedRotated.code,
      client_id: "sp-confidential-client",
      redirect_uri: redirectUri,
      code_verifier: pkceVerifier,
    };
    expect((await tokenRequest({ ...rotatedForm, client_secret: generatedSecret })).status).toBe(
      401,
    );
    expect(
      (
        await tokenRequest({
          ...rotatedForm,
          client_secret: "rotated-confidential-secret-value",
        })
      ).status,
    ).toBe(200);

    const publicCreated = await createOauthClientAdmin(testEnv, {
      clientId: "sp-public-client",
      name: "SP Public Client",
      redirectUris: [redirectUri],
      allowedScopes: ["read:events"],
      isPublic: true,
    });
    expect(publicCreated.ok).toBe(true);
    if (!publicCreated.ok) return;
    expect(publicCreated.clientSecret).toBeUndefined();
    const issuedPublic = await issueOauthAuthorizationCode(testEnv, {
      userId: "sp_oauth_user",
      clientId: "sp-public-client",
      redirectUri,
      scopes: ["read:events"],
      codeChallenge: challenge,
    });
    expect(issuedPublic.ok).toBe(true);
    if (!issuedPublic.ok) return;
    const publicToken = await tokenRequest({
      grant_type: "authorization_code",
      code: issuedPublic.code,
      client_id: "sp-public-client",
      redirect_uri: redirectUri,
      code_verifier: pkceVerifier,
    });
    expect(publicToken.status).toBe(200);

    const badGrant = await tokenRequest({ grant_type: "client_credentials" });
    expect(badGrant.status).toBe(400);
    expect(badGrant.headers.get("Cache-Control")).toBe("no-store");

    const badRegister = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "not-json",
      }),
      testEnv,
    );
    expect(badRegister.status).toBe(400);
    expect(badRegister.headers.get("Cache-Control")).toBe("no-store");

    const unauthorizedRegister = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/oauth/register/missing", {
        method: "GET",
      }),
      testEnv,
    );
    expect(unauthorizedRegister.status).toBe(401);
    expect(unauthorizedRegister.headers.get("Cache-Control")).toBe("no-store");
  });

  it("consumes backup codes once under concurrent use", async () => {
    const { codes } = await regenerateBackupCodes(testEnv, "sp_oauth_user", 2);
    const code = codes[0] ?? "";
    const results = await Promise.all([
      consumeBackupCode(testEnv, "sp_oauth_user", code),
      consumeBackupCode(testEnv, "sp_oauth_user", code),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("turns a concurrent OAuth client id race into duplicate_client_id", async () => {
    const input = {
      clientId: "sp-race-client",
      name: "SP Race Client",
      redirectUris: [redirectUri],
      allowedScopes: ["read:events"],
      isPublic: true,
    };
    const results = await Promise.all([
      createOauthClientAdmin(testEnv, input),
      createOauthClientAdmin(testEnv, input),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(
      results.filter((result) => !result.ok && result.code === "duplicate_client_id"),
    ).toHaveLength(1);
  });

  it("atomically enforces the attendance lockout in D1 even under concurrent failures", async () => {
    const t0 = new Date("2027-05-01T12:10:00Z");
    const badAttempts = await Promise.all(
      Array.from({ length: 6 }, () =>
        recordAttendanceChange(testEnv, {
          eventSlug: "sp-attendance-event",
          code: "999999",
          type: "ENTER",
          userId: "sp_oauth_user",
          sessionKey: "sp-att-lock-session",
          now: t0,
        }),
      ),
    );
    const invalidCodes = badAttempts.filter(
      (result) => !result.ok && result.code === "invalid_code",
    );
    const rateLimited = badAttempts.filter(
      (result) => !result.ok && result.code === "rate_limited",
    );
    expect(invalidCodes.length).toBeLessThanOrEqual(4);
    expect(rateLimited.length).toBeGreaterThanOrEqual(1);
    expect(invalidCodes.length + rateLimited.length).toBe(6);

    const codeAtT0 = await generateAttendanceTotp("sp-attendance-secret", 30, t0.getTime());
    const lockedWithValidCode = await recordAttendanceChange(testEnv, {
      eventSlug: "sp-attendance-event",
      code: codeAtT0,
      type: "ENTER",
      userId: "sp_oauth_user",
      sessionKey: "sp-att-lock-session",
      now: t0,
    });
    expect(lockedWithValidCode).toMatchObject({ ok: false, status: 429, code: "rate_limited" });

    const row = await testEnv.DB.prepare("SELECT count FROM auth_rate_limits WHERE key = ?")
      .bind("attendance:lockout:sp_att_event:sp-att-lock-session")
      .first<{ count: number }>();
    expect(Number(row?.count)).toBeGreaterThanOrEqual(5);
    expect(
      await testEnv.CACHE.get("attendance:lockout:sp_att_event:sp-att-lock-session"),
    ).toBeNull();

    const t1 = new Date(t0.getTime() + (ATTENDANCE_LOCKOUT_SECONDS + 5) * 1000);
    const codeAtT1 = await generateAttendanceTotp("sp-attendance-secret", 30, t1.getTime());
    const unlocked = await recordAttendanceChange(testEnv, {
      eventSlug: "sp-attendance-event",
      code: codeAtT1,
      type: "ENTER",
      userId: "sp_oauth_user",
      sessionKey: "sp-att-lock-session",
      now: t1,
    });
    expect(unlocked.ok).toBe(true);
    const cleared = await testEnv.DB.prepare("SELECT key FROM auth_rate_limits WHERE key = ?")
      .bind("attendance:lockout:sp_att_event:sp-att-lock-session")
      .first();
    expect(cleared).toBeNull();
  });

  it("rate limits feedback submissions per client IP and turns recipient duplicate races into duplicate_email", async () => {
    const now = 1_900_000_000_000;
    for (let i = 0; i < FEEDBACK_SUBMIT_RATE_LIMIT; i++) {
      expect(await consumeFeedbackSubmitRateLimit(testEnv, "203.0.113.10", now)).toBe(true);
    }
    expect(await consumeFeedbackSubmitRateLimit(testEnv, "203.0.113.10", now)).toBe(false);
    expect(await consumeFeedbackSubmitRateLimit(testEnv, "203.0.113.11", now)).toBe(true);
    expect(await consumeFeedbackSubmitRateLimit(testEnv, null, now)).toBe(true);

    const email = "sp-duplicate-recipient@example.invalid";
    const results = await Promise.all([
      addFeedbackRecipient(testEnv, email),
      addFeedbackRecipient(testEnv, email),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(
      results.filter((result) => !result.ok && result.code === "duplicate_email"),
    ).toHaveLength(1);
    const db = createDb(testEnv.DB);
    const rows = await db
      .select({ id: feedbackRecipients.id })
      .from(feedbackRecipients)
      .where(eq(feedbackRecipients.email, email));
    expect(rows).toHaveLength(1);
  });

  it("deletes a Better Auth passkey only when another login method remains", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db.insert(passkey).values([
      {
        id: "sp_pk_1",
        name: "Laptop",
        publicKey: "sp-public-key-1",
        userId: "sp_pk_user",
        credentialID: "sp-credential-1",
        createdAt: now,
      },
      {
        id: "sp_pk_other_1",
        name: "Other Laptop",
        publicKey: "sp-public-key-other",
        userId: "sp_pk_other",
        credentialID: "sp-credential-other",
        createdAt: now,
      },
    ]);

    expect(await deletePasskeyAccountForUser(testEnv, "sp_pk_user", "sp_pk_1")).toEqual({
      ok: false,
      code: "cannot_remove_last_login_method",
    });
    expect(
      await db
        .select({ id: passkey.id })
        .from(passkey)
        .where(and(eq(passkey.id, "sp_pk_1"), eq(passkey.userId, "sp_pk_user"))),
    ).toHaveLength(1);

    // Another user's passkey cannot be deleted by the current user.
    expect(await deletePasskeyAccountForUser(testEnv, "sp_pk_user", "sp_pk_other_1")).toEqual({
      ok: false,
      code: "not_found",
    });

    await db.insert(passkey).values({
      id: "sp_pk_2",
      name: "Phone",
      publicKey: "sp-public-key-2",
      userId: "sp_pk_user",
      credentialID: "sp-credential-2",
      createdAt: now,
    });
    expect(await deletePasskeyAccountForUser(testEnv, "sp_pk_user", "sp_pk_1")).toEqual({
      ok: true,
    });
    expect(await deletePasskeyAccountForUser(testEnv, "sp_pk_user", "sp_pk_2")).toEqual({
      ok: false,
      code: "cannot_remove_last_login_method",
    });

    await db.insert(account).values({
      id: "sp_pk_credential",
      accountId: "sp_pk_user",
      providerId: "credential",
      userId: "sp_pk_user",
      password: "hashed-password",
      createdAt: now,
      updatedAt: now,
    });
    expect(await deletePasskeyAccountForUser(testEnv, "sp_pk_user", "sp_pk_2")).toEqual({
      ok: true,
    });
  });
});
