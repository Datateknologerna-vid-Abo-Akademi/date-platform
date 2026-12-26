import { hashPassword, makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  memberProfiles,
  membershipTypes,
  subscriptionPayments,
  subscriptions,
} from "@/features/members/schema";
import { createAuth } from "@/platform/auth";
import { account, session, user, verification } from "@/platform/auth/schema";
import {
  getCurrentActor,
  loadActorByUserId,
  resolveBetterAuthSessionCookieName,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { type PlatformEnv, runWithRequestEnv } from "@/platform/env";
import {
  memberPermissions,
  permissions as permissionsTable,
  staffGroupMembers,
  staffGroupPermissions,
  staffGroups,
} from "@/platform/permissions/schema";
import { testEnv } from "./setup";

const SECRET = "session-fast-actor-better-auth-secret-32b";

function makeEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...(testEnv as unknown as PlatformEnv),
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://date.example.org",
    PUBLIC_SITE_URL: "https://date.example.org",
    SIGNING_SECRET: "session-fast-actor-signing-secret",
    ...overrides,
  };
}

async function signCookie(env: PlatformEnv, token: string): Promise<Headers> {
  const cookieName = resolveBetterAuthSessionCookieName(env);
  const sig = await makeSignature(token, SECRET);
  return new Headers({ cookie: `${cookieName}=${encodeURIComponent(`${token}.${sig}`)}` });
}

describe("getCurrentActor single-batch fast path", () => {
  it("matches Better Auth signInEmail cookies and loadActorByUserId in a single D1 batch", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `sfa_user_${runId}`;
    const email = `sfa-${runId}@example.org`;
    const password = "FastActorPassword123!";
    const passwordHash = await hashPassword(password);
    const mtypeId = `sfa_mt_${runId}`;
    const subId = `sfa_sub_${runId}`;
    const groupId = `sfa_grp_${runId}`;

    await db.batch([
      db.insert(membershipTypes).values({
        id: mtypeId,
        name: `Ordinary ${runId}`,
        permissionProfile: "ordinary",
        createdAt: now,
      }),
      db.insert(subscriptions).values({
        id: subId,
        name: `Annual ${runId}`,
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      }),
      db.insert(staffGroups).values({
        id: groupId,
        name: `Board-${runId}`,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(user).values({
        id: userId,
        name: "Session Fast Actor",
        email,
        emailVerified: true,
        username: `sfa_${runId}`,
        isActive: true,
        isSuperuser: false,
        twoFactorEnabled: false,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: `sfa_acc_${runId}`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(memberProfiles).values({
        userId,
        firstName: "Session",
        lastName: "Actor",
        membershipTypeId: mtypeId,
        archiveAccessEligible: true,
        updatedAt: now,
      }),
      db.insert(subscriptionPayments).values({
        id: `sfa_pay_${runId}`,
        userId,
        subscriptionId: subId,
        datePaid: new Date(now.getTime() - 60_000),
        dateExpires: new Date(now.getTime() + 86_400_000),
        createdAt: now,
      }),
      db
        .insert(permissionsTable)
        .values([
          {
            key: "polls.poll.view",
            area: "polls",
            resource: "poll",
            action: "view",
            label: "View polls",
            kind: "action",
            createdAt: now,
            updatedAt: now,
          },
          {
            key: "events.event.view",
            area: "events",
            resource: "event",
            action: "view",
            label: "View events",
            kind: "action",
            createdAt: now,
            updatedAt: now,
          },
        ])
        .onConflictDoNothing(),
      db.insert(staffGroupMembers).values({ userId, groupId, assignedAt: now }),
      db.insert(staffGroupPermissions).values({
        groupId,
        permissionKey: "polls.poll.view",
      }),
      db.insert(memberPermissions).values({
        userId,
        permissionKey: "events.event.view",
        grantedAt: now,
      }),
    ]);

    const auth = createAuth(env);
    const signInRes = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    expect(signInRes.ok).toBe(true);
    const cookiePair = (signInRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const headers = new Headers({ cookie: cookiePair });

    // Count D1 batch / prepare invocations to prove getCurrentActor takes exactly 1 D1 round trip
    let batchCalls = 0;
    let prepareCalls = 0;
    const instrumentedDb = new Proxy(env.DB, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return (...args: unknown[]) => {
            batchCalls++;
            return Reflect.apply(target.batch, target, args);
          };
        }
        if (prop === "prepare") {
          return (...args: unknown[]) => {
            prepareCalls++;
            return Reflect.apply(target.prepare, target, args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const instrumentedEnv: PlatformEnv = { ...env, DB: instrumentedDb };

    const current = await getCurrentActor(instrumentedEnv, headers);
    expect(batchCalls).toBe(1);
    expect(prepareCalls).toBe(4);
    expect(current).not.toBeNull();
    expect(current?.sessionId).toBeTruthy();

    const byUserId = await loadActorByUserId(env, userId, { sessionId: current?.sessionId });
    expect(current?.actor).toEqual(byUserId?.actor);
    expect(current?.summary).toEqual(byUserId?.summary);
    expect(current?.actor.permissions).toEqual(new Set(["polls.poll.view", "events.event.view"]));
    expect(current?.actor.hasActiveSubscription).toBe(true);
    expect(current?.actor.permissionProfile).toBe("ordinary");
    expect(current?.actor.archiveAccessEligible).toBe(true);
  });

  it("enforces live session expiry, inactive users, session_amr MFA state, and lazy waitUntil sliding refresh", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `sfa_mfa_${runId}`;
    const inactiveId = `sfa_inact_${runId}`;
    const activeToken = `sfa_tok_act_${runId}`;
    const expiredToken = `sfa_tok_exp_${runId}`;
    const inactiveToken = `sfa_tok_inact_${runId}`;
    const activeSessionId = `sfa_sess_act_${runId}`;

    // Remembered 7-day session created 2 days ago (5 days remaining < 6-day threshold -> triggers waitUntil sliding refresh)
    const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
    const fiveDaysFromNow = new Date(now.getTime() + 5 * 86_400_000);

    await db.batch([
      db.insert(user).values([
        {
          id: userId,
          name: "Super MFA",
          email: `${userId}@example.org`,
          isActive: true,
          isSuperuser: true,
          twoFactorEnabled: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: inactiveId,
          name: "Inactive",
          email: `${inactiveId}@example.org`,
          isActive: false,
          isSuperuser: false,
          twoFactorEnabled: false,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(session).values([
        {
          id: activeSessionId,
          token: activeToken,
          userId,
          expiresAt: fiveDaysFromNow,
          createdAt: twoDaysAgo,
          updatedAt: twoDaysAgo,
        },
        {
          id: `sfa_sess_exp_${runId}`,
          token: expiredToken,
          userId,
          expiresAt: new Date(now.getTime() - 10_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `sfa_sess_inact_${runId}`,
          token: inactiveToken,
          userId: inactiveId,
          expiresAt: fiveDaysFromNow,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(verification).values({
        id: `session_amr:${activeSessionId}`,
        identifier: `session_amr:${userId}`,
        value: JSON.stringify({ authMethod: "oauth", mfaVerified: false }),
        expiresAt: fiveDaysFromNow,
        createdAt: now,
        updatedAt: now,
      }),
    ]);

    // Expired session & inactive user both fail closed
    expect(await getCurrentActor(env, await signCookie(env, expiredToken))).toBeNull();
    expect(await getCurrentActor(env, await signCookie(env, inactiveToken))).toBeNull();
    expect(
      await getCurrentActor(
        env,
        new Headers({ cookie: "__Secure-better-auth.session_token=tampered.invalid" }),
      ),
    ).toBeNull();

    // Active session reflects unverified AMR state and extends expiresAt via waitUntil
    const activeHeaders = await signCookie(env, activeToken);
    const pending: Promise<unknown>[] = [];
    const current = await runWithRequestEnv(env, () => getCurrentActor(env, activeHeaders), {
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    });
    await Promise.allSettled(pending);

    expect(current?.actor.id).toBe(userId);
    expect(current?.actor.twoFactorEnabled).toBe(true);
    expect(current?.actor.twoFactorVerified).toBe(false);
    expect(current?.sessionId).toBe(activeSessionId);

    const refreshed = await db
      .select({ expiresAt: session.expiresAt })
      .from(session)
      .where(eq(session.id, activeSessionId))
      .limit(1);
    expect((refreshed[0]?.expiresAt.getTime() ?? 0) > fiveDaysFromNow.getTime() + 86_400_000).toBe(
      true,
    );
  });

  it("preserves Better Auth rememberMe: false 1-day session lifetime without extending to 7 days", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `sfa_norem_${runId}`;
    const email = `sfa-norem-${runId}@example.org`;
    const password = "NoRememberPassword123!";
    const passwordHash = await hashPassword(password);

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Short Session Member",
        email,
        emailVerified: true,
        username: `sfa_norem_${runId}`,
        isActive: true,
        isSuperuser: false,
        twoFactorEnabled: false,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: `sfa_norem_acc_${runId}`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
    ]);

    const auth = createAuth(env);
    const signInRes = await auth.api.signInEmail({
      body: { email, password, rememberMe: false },
      asResponse: true,
    });
    expect(signInRes.ok).toBe(true);

    // Collect every Set-Cookie emitted by Better Auth (both session_token and dont_remember).
    const setCookies =
      typeof signInRes.headers.getSetCookie === "function"
        ? signInRes.headers.getSetCookie()
        : (signInRes.headers.get("set-cookie") ?? "").split(/,(?=\s*[^;=]+=)/);
    const cookiePairs = setCookies
      .map((header) => header.split(";")[0]?.trim())
      .filter((pair): pair is string => Boolean(pair));
    expect(cookiePairs.some((pair) => pair.includes("dont_remember="))).toBe(true);

    const [createdSession] = await db
      .select({ id: session.id, createdAt: session.createdAt, expiresAt: session.expiresAt })
      .from(session)
      .where(eq(session.userId, userId))
      .limit(1);
    expect(createdSession).toBeDefined();
    if (!createdSession) return;
    const initialExpiresAtMs = createdSession.expiresAt.getTime();
    // Better Auth sets a 1-day TTL for rememberMe: false.
    expect(initialExpiresAtMs - createdSession.createdAt.getTime()).toBeLessThanOrEqual(
      86_400_000 + 5_000,
    );

    // 1. With full cookies (including dont_remember): must NOT extend session.
    const fullHeaders = new Headers({ cookie: cookiePairs.join("; ") });
    const pendingWithDontRemember: Promise<unknown>[] = [];
    const actorFull = await runWithRequestEnv(env, () => getCurrentActor(env, fullHeaders), {
      waitUntil: (promise: Promise<unknown>) => {
        pendingWithDontRemember.push(promise);
      },
    });
    await Promise.allSettled(pendingWithDontRemember);
    expect(actorFull?.actor.id).toBe(userId);
    expect(pendingWithDontRemember).toHaveLength(0);

    // 2. Even if client omits dont_remember cookie: lifetime check still prevents 7-day extension.
    const sessionOnlyCookie = cookiePairs.find((pair) => pair.includes("session_token=")) ?? "";
    const strippedHeaders = new Headers({ cookie: sessionOnlyCookie });
    const pendingStripped: Promise<unknown>[] = [];
    const actorStripped = await runWithRequestEnv(
      env,
      () => getCurrentActor(env, strippedHeaders),
      {
        waitUntil: (promise: Promise<unknown>) => {
          pendingStripped.push(promise);
        },
      },
    );
    await Promise.allSettled(pendingStripped);
    expect(actorStripped?.actor.id).toBe(userId);
    expect(pendingStripped).toHaveLength(0);

    const [afterSession] = await db
      .select({ expiresAt: session.expiresAt })
      .from(session)
      .where(eq(session.id, createdSession.id))
      .limit(1);
    expect(afterSession?.expiresAt.getTime()).toBe(initialExpiresAtMs);
  });
});
