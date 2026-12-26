import { hashPassword, makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { eventBillingConfigurations } from "@/features/billing/schema";
import { eventAttendees, eventRegistrationFields, events } from "@/features/events/schema";
import { registerEventSignup } from "@/features/events/services/registration";
import {
  preloadEventRegistrationContext,
  resolvePreloadedRegistrationRateLimits,
} from "@/features/events/services/registration-preload";
import {
  memberProfiles,
  membershipTypes,
  subscriptionPayments,
  subscriptions,
} from "@/features/members/schema";
import { createAuth } from "@/platform/auth";
import { readD1RateLimit } from "@/platform/auth/rate-limit";
import { account, session, user } from "@/platform/auth/schema";
import {
  getCurrentActor,
  resolveBetterAuthSessionCookieName,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { staffGroupMembers, staffGroups } from "@/platform/permissions/schema";
import { testEnv } from "./setup";

const SECRET = "fast-path-test-better-auth-secret-32-bytes";

function makeEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...(testEnv as unknown as PlatformEnv),
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://date.example.org",
    PUBLIC_SITE_URL: "https://date.example.org",
    SIGNING_SECRET: "fast-path-signing-secret",
    JOBS: { send: async () => undefined } as unknown as PlatformEnv["JOBS"],
    ...overrides,
  };
}

async function buildSignedCookieHeader(
  env: PlatformEnv,
  token: string,
  options?: { cookieName?: string; secret?: string },
): Promise<Headers> {
  const cookieName = options?.cookieName ?? resolveBetterAuthSessionCookieName(env);
  const sig = await makeSignature(token, options?.secret ?? SECRET);
  const encoded = encodeURIComponent(`${token}.${sig}`);
  return new Headers({ cookie: `${cookieName}=${encoded}` });
}

describe("Registration single-batch preload fast path", () => {
  it("verifies real Better Auth HMAC cookies and rejects tampered, wrong-secret, or insecure-name cookies", async () => {
    const env = makeEnv();
    const token = `tok_${crypto.randomUUID()}`;
    const validHeaders = await buildSignedCookieHeader(env, token);
    expect(await verifyBetterAuthSessionCookieToken(env, validHeaders)).toBe(token);

    // Non-secure cookie name must be rejected on an HTTPS origin
    const insecureHeaders = await buildSignedCookieHeader(env, token, {
      cookieName: "better-auth.session_token",
    });
    expect(await verifyBetterAuthSessionCookieToken(env, insecureHeaders)).toBeNull();

    // Wrong secret must fail closed
    const wrongSecretHeaders = await buildSignedCookieHeader(env, token, {
      secret: "wrong-secret-00000000000000000000000",
    });
    expect(await verifyBetterAuthSessionCookieToken(env, wrongSecretHeaders)).toBeNull();

    // Tampered token with original signature must fail closed
    const origSig = await makeSignature(token, SECRET);
    const tamperedHeaders = new Headers({
      cookie: `__Secure-better-auth.session_token=${encodeURIComponent(`tampered_${token}.${origSig}`)}`,
    });
    expect(await verifyBetterAuthSessionCookieToken(env, tamperedHeaders)).toBeNull();

    // Local HTTP origin uses non-secure cookie name
    const httpEnv = makeEnv({
      BETTER_AUTH_URL: "http://localhost:8787",
      PUBLIC_SITE_URL: "http://localhost:8787",
    });
    const httpHeaders = await buildSignedCookieHeader(httpEnv, token, {
      cookieName: "better-auth.session_token",
    });
    expect(await verifyBetterAuthSessionCookieToken(httpEnv, httpHeaders)).toBe(token);
  });

  it("enforces live session expiry, user.isActive, subscription status, and staff groups in one batch", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);

    const mtypeId = `fp_mtype_${runId}`;
    const subId = `fp_sub_${runId}`;
    const groupId = `fp_grp_${runId}`;
    const userId = `fp_user_${runId}`;
    const expiredUserId = `fp_exp_user_${runId}`;
    const inactiveUserId = `fp_inact_user_${runId}`;
    const lifetimeUserId = `fp_life_user_${runId}`;

    const activeToken = `fp_tok_active_${runId}`;
    const expiredSessToken = `fp_tok_expired_sess_${runId}`;
    const inactiveToken = `fp_tok_inactive_${runId}`;
    const lifetimeToken = `fp_tok_lifetime_${runId}`;

    const eventId = `fp_ev_${runId}`;
    const eventSlug = `fp-ev-${runId}`;

    await db.batch([
      db.insert(membershipTypes).values({
        id: mtypeId,
        name: `FP Member ${runId}`,
        permissionProfile: "ordinary",
        createdAt: now,
      }),
      db.insert(subscriptions).values({
        id: subId,
        name: `FP Sub ${runId}`,
        priceCents: 1000,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      }),
      db.insert(staffGroups).values({
        id: groupId,
        name: `Commodore-${runId}`,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(user).values([
        {
          id: userId,
          name: "Active Member",
          email: `fp-active-${runId}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: expiredUserId,
          name: "Expired Sub Member",
          email: `fp-expsub-${runId}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: inactiveUserId,
          name: "Inactive User",
          email: `fp-inactive-${runId}@example.org`,
          isActive: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: lifetimeUserId,
          name: "Lifetime Member",
          email: `fp-life-${runId}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(memberProfiles).values({
        userId,
        firstName: "Active",
        lastName: "Member",
        membershipTypeId: mtypeId,
        updatedAt: now,
      }),
      db.insert(session).values([
        {
          id: `fp_s1_${runId}`,
          token: activeToken,
          userId,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `fp_s2_${runId}`,
          token: expiredSessToken,
          userId,
          expiresAt: new Date(now.getTime() - 10_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `fp_s3_${runId}`,
          token: inactiveToken,
          userId: inactiveUserId,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `fp_s4_${runId}`,
          token: lifetimeToken,
          userId: lifetimeUserId,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(subscriptionPayments).values([
        {
          id: `fp_pay1_${runId}`,
          userId,
          subscriptionId: subId,
          datePaid: new Date(now.getTime() - 10_000),
          dateExpires: new Date(now.getTime() + 86_400_000),
          createdAt: now,
        },
        {
          id: `fp_pay2_${runId}`,
          userId: expiredUserId,
          subscriptionId: subId,
          datePaid: new Date(now.getTime() - 86_400_000),
          dateExpires: new Date(now.getTime() - 10_000),
          createdAt: now,
        },
        {
          id: `fp_pay3_${runId}`,
          userId: lifetimeUserId,
          subscriptionId: subId,
          datePaid: new Date(now.getTime() - 10_000),
          dateExpires: null,
          createdAt: now,
        },
      ]),
      db.insert(staffGroupMembers).values({
        userId,
        groupId,
        assignedAt: now,
      }),
      db.insert(events).values({
        id: eventId,
        slug: eventSlug,
        titleSv: "Fast Path Event",
        eventDateStart: new Date(now.getTime() + 86_400_000),
        eventDateEnd: new Date(now.getTime() + 90_000_000),
        signUpEnabled: true,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 80_000_000),
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      }),
    ]);

    // Active member with staff group
    const activeRes = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, activeToken),
      eventSlug,
      { now },
    );
    expect(activeRes.actor).toEqual({
      id: userId,
      email: `fp-active-${runId}@example.org`,
      hasActiveSubscription: true,
      staffGroups: [`Commodore-${runId}`],
    });

    // Lifetime subscription (dateExpires = null)
    const lifeRes = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, lifetimeToken),
      eventSlug,
      { now },
    );
    expect(lifeRes.actor).toEqual({
      id: lifetimeUserId,
      email: `fp-life-${runId}@example.org`,
      hasActiveSubscription: true,
      staffGroups: [],
    });

    // Expired session rejected immediately
    const expiredRes = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, expiredSessToken),
      eventSlug,
      { now },
    );
    expect(expiredRes.actor).toBeNull();

    // Deactivated user rejected immediately even with valid session
    const inactiveRes = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, inactiveToken),
      eventSlug,
      { now },
    );
    expect(inactiveRes.actor).toBeNull();

    // Revoked session rejected immediately
    await db.delete(session).where(eq(session.token, activeToken));
    const revokedRes = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, activeToken),
      eventSlug,
      { now },
    );
    expect(revokedRes.actor).toBeNull();
  });

  it("preloads child event parent storage, ordered fields, inherited billing, and handles idempotent replay on full child event", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const parentId = `fp_parent_${runId}`;
    const childId = `fp_child_${runId}`;
    const childSlug = `fp-child-${runId}`;

    await db.batch([
      db.insert(events).values([
        {
          id: parentId,
          slug: `fp-parent-${runId}`,
          titleSv: "Parent Event",
          eventDateStart: new Date(now.getTime() + 86_400_000),
          eventDateEnd: new Date(now.getTime() + 90_000_000),
          signUpEnabled: true,
          signUpMaxParticipants: 10,
          signUpOpenMembers: new Date(now.getTime() - 60_000),
          signUpOpenOthers: new Date(now.getTime() - 60_000),
          signUpDeadline: new Date(now.getTime() + 80_000_000),
          publishedAt: new Date(now.getTime() - 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: childId,
          slug: childSlug,
          parentEventId: parentId,
          titleSv: "Child Event",
          eventDateStart: new Date(now.getTime() + 86_400_000),
          eventDateEnd: new Date(now.getTime() + 90_000_000),
          signUpEnabled: true,
          signUpMaxParticipants: 1,
          signUpOpenMembers: new Date(now.getTime() - 60_000),
          signUpOpenOthers: new Date(now.getTime() - 60_000),
          signUpDeadline: new Date(now.getTime() + 80_000_000),
          publishedAt: new Date(now.getTime() - 60_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(eventRegistrationFields).values([
        {
          id: `fp_f2_${runId}`,
          eventId: childId,
          name: "diet",
          labelSv: "Kost",
          fieldType: "text",
          required: false,
          choiceNumber: 20,
        },
        {
          id: `fp_f1_${runId}`,
          eventId: childId,
          name: "tier",
          labelSv: "Prisklass",
          fieldType: "choice",
          required: true,
          choiceList: "Student,Alumni",
          choiceNumber: 10,
        },
      ]),
      db.insert(eventBillingConfigurations).values({
        id: `fp_bill_${runId}`,
        eventId: parentId,
        integrationType: "invoice",
        dueDate: new Date(now.getTime() + 7 * 86_400_000),
        basePriceCents: 1500,
        priceSelector: "tier",
        selectionPricesJson: JSON.stringify({ Student: 1500, Alumni: 2500 }),
        createdAt: now,
      }),
    ]);

    // With billing disabled on ASSOCIATION_ID="date", billingSummary is skipped
    const noBillingPreloaded = await preloadEventRegistrationContext(
      env,
      new Headers(),
      childSlug,
      {
        now,
      },
    );
    expect(noBillingPreloaded.prefetched.billingSummary).toEqual({
      hasInvoiceBilling: false,
      priceSelector: null,
    });

    // With billing enabled on ASSOCIATION_ID="default", child inherits parent's billing config
    const billingEnv = makeEnv({ ASSOCIATION_ID: "default" });
    const preloaded = await preloadEventRegistrationContext(billingEnv, new Headers(), childSlug, {
      now,
    });
    expect(preloaded.actor).toBeNull();
    expect(preloaded.prefetched.event?.id).toBe(childId);
    expect(preloaded.prefetched.storageEvent?.id).toBe(parentId);
    expect(preloaded.prefetched.eventFields.map((f) => f.name)).toEqual(["tier", "diet"]);
    expect(preloaded.prefetched.billingSummary).toEqual({
      hasInvoiceBilling: true,
      priceSelector: "tier",
    });

    const idempotencyKey = `fp-idem-${runId}-12345678`;
    const first = await registerEventSignup(
      billingEnv,
      {
        eventSlug: childSlug,
        firstName: "Ada",
        lastName: "Lovelace",
        email: `ada-${runId}@example.org`,
        anonymous: false,
        preferences: { tier: "Student" },
        idempotencyKey,
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: preloaded.prefetched,
        now,
      },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Retrying with the same idempotency key on the now-full cap=1 child event must replay cleanly
    const replay = await registerEventSignup(
      billingEnv,
      {
        eventSlug: childSlug,
        firstName: "Ada",
        lastName: "Lovelace",
        email: `ada-${runId}@example.org`,
        anonymous: false,
        preferences: { tier: "Student" },
        idempotencyKey,
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: preloaded.prefetched,
        now,
      },
    );
    expect(replay).toMatchObject({
      ok: true,
      attendeeId: first.attendeeId,
      attendeeNr: first.attendeeNr,
      replayed: true,
    });

    // A second distinct registrant must be rejected as child_event_full
    const second = await registerEventSignup(
      billingEnv,
      {
        eventSlug: childSlug,
        firstName: "Grace",
        lastName: "Hopper",
        email: `grace-${runId}@example.org`,
        anonymous: false,
        preferences: { tier: "Student" },
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: preloaded.prefetched,
        now,
      },
    );
    expect(second).toEqual({ ok: false, code: "child_event_full" });
  });

  it("enforces folded atomic rate limits under concurrency, zero-write pre-rejection, UNIQUE rollbacks, validation failures, and child-cap precedence", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `fp_rl_ev_${runId}`;
    const eventSlug = `fp-rl-ev-${runId}`;
    const userId = `fp_rl_user_${runId}`;
    const sessionToken = `fp_rl_tok_${runId}`;

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Rate Limit User",
        email: `fp-rl-${runId}@example.org`,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(session).values({
        id: `fp_rl_sess_${runId}`,
        token: sessionToken,
        userId,
        expiresAt: new Date(now.getTime() + 60_000),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(events).values({
        id: eventId,
        slug: eventSlug,
        titleSv: "Rate Limit Event",
        eventDateStart: new Date(now.getTime() + 86_400_000),
        eventDateEnd: new Date(now.getTime() + 90_000_000),
        signUpEnabled: true,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 80_000_000),
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(eventRegistrationFields).values({
        id: `fp_rl_field_${runId}`,
        eventId,
        name: "diet",
        labelSv: "Kost",
        fieldType: "text",
        required: true,
        choiceNumber: 10,
      }),
    ]);

    const authHeaders = await buildSignedCookieHeader(env, sessionToken);
    const preloaded = await preloadEventRegistrationContext(env, authHeaders, eventSlug, {
      now,
      clientKey: "198.51.100.10",
    });
    const resolved = resolvePreloadedRegistrationRateLimits(eventSlug, preloaded, "198.51.100.10");
    expect(resolved.alreadyRateLimited).toBe(false);
    expect(resolved.isAuthenticated).toBe(true);

    // 1. Concurrent burst of 10 requests with a tight limit of 5 must admit
    // exactly 5, reject 5 as rate_limited, and keep attendee_nr_counter at 50.
    const burstRules = resolved.rules.map((r, i) => ({
      ...r,
      limit: i === 0 ? 5 : 20,
    }));
    const burstResults = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        registerEventSignup(
          env,
          {
            eventSlug,
            firstName: "Burst",
            lastName: `User${idx}`,
            email: `burst-${runId}-${idx}@example.org`,
            anonymous: false,
            preferences: { diet: "Vegan" },
          },
          {
            isMember: true,
            isAuthenticated: true,
            userId,
            prefetchedContext: preloaded.prefetched,
            atomicRateLimitRules: burstRules,
            now,
          },
        ),
      ),
    );
    const admitted = burstResults.filter((r) => r.ok);
    const rateLimited = burstResults.filter((r) => !r.ok && r.code === "rate_limited");
    expect(admitted).toHaveLength(5);
    expect(rateLimited).toHaveLength(5);

    const [eventAfterBurst] = await db.select().from(events).where(eq(events.id, eventId));
    expect(eventAfterBurst?.attendeeNrCounter).toBe(50);
    const persistedAttendees = await db
      .select()
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, eventId));
    expect(persistedAttendees).toHaveLength(5);

    // 2. Batch 1 zero-write pre-check sees exhausted bucket (count=10 >= 5)
    // and resets once `now` advances past windowSeconds.
    const precheckBeforeReset = await preloadEventRegistrationContext(env, authHeaders, eventSlug, {
      now,
      clientKey: "198.51.100.10",
    });
    const eventKey = burstRules[0]?.key ?? "";
    expect(precheckBeforeReset.rateLimitBuckets.get(eventKey)?.count).toBe(10);

    // Default authenticated event limit is 30; simulate count=30 already hit.
    const exhaustedKey = `events:register:${eventSlug}:198.51.100.99`;
    const exhaustedGlobalKey = "events:register:global:198.51.100.99";
    await env.DB.prepare("INSERT INTO auth_rate_limits (key, count, reset_at) VALUES (?, ?, ?)")
      .bind(exhaustedKey, 60, now.getTime() + 60_000)
      .run();

    const anonPreloaded = await preloadEventRegistrationContext(env, new Headers(), eventSlug, {
      now,
      clientKey: "198.51.100.99",
    });
    const anonResolved = resolvePreloadedRegistrationRateLimits(
      eventSlug,
      anonPreloaded,
      "198.51.100.99",
    );
    expect(anonResolved.alreadyRateLimited).toBe(true);
    // Count stayed 60 (zero D1 writes on pre-rejection)
    expect((await readD1RateLimit(env, exhaustedKey))?.count).toBe(60);

    // Once window expires, alreadyRateLimited clears
    const afterWindowPreloaded = await preloadEventRegistrationContext(
      env,
      new Headers(),
      eventSlug,
      {
        now: new Date(now.getTime() + 61_000),
        clientKey: "198.51.100.99",
      },
    );
    const afterWindowResolved = resolvePreloadedRegistrationRateLimits(
      eventSlug,
      afterWindowPreloaded,
      "198.51.100.99",
    );
    expect(afterWindowResolved.alreadyRateLimited).toBe(false);
    expect(afterWindowPreloaded.rateLimitBuckets.has(exhaustedGlobalKey)).toBe(false);

    // 3. Duplicate-email UNIQUE rollback still consumes rate-limit quota and
    // transitions from duplicate_email -> rate_limited at the exact boundary.
    const dupRules = [
      {
        key: `events:register:${eventSlug}:dup-${runId}`,
        limit: 2,
        windowSeconds: 600,
        now: now.getTime(),
      },
      {
        key: `events:register:global:dup-${runId}`,
        limit: 10,
        windowSeconds: 600,
        now: now.getTime(),
      },
    ];
    const dupPayload = {
      eventSlug,
      firstName: "Dup",
      lastName: "Tester",
      email: `dup-${runId}@example.org`,
      anonymous: false,
      preferences: { diet: "None" },
    };
    const d1 = await registerEventSignup(env, dupPayload, {
      isMember: true,
      isAuthenticated: true,
      prefetchedContext: preloaded.prefetched,
      atomicRateLimitRules: dupRules,
      now,
    });
    expect(d1.ok).toBe(true);
    const d2 = await registerEventSignup(env, dupPayload, {
      isMember: true,
      isAuthenticated: true,
      prefetchedContext: preloaded.prefetched,
      atomicRateLimitRules: dupRules,
      now,
    });
    expect(d2).toEqual({ ok: false, code: "duplicate_email" });
    const d3 = await registerEventSignup(env, dupPayload, {
      isMember: true,
      isAuthenticated: true,
      prefetchedContext: preloaded.prefetched,
      atomicRateLimitRules: dupRules,
      now,
    });
    expect(d3).toEqual({ ok: false, code: "rate_limited" });
    expect((await readD1RateLimit(env, dupRules[0]?.key ?? ""))?.count).toBe(3);

    // 4. Pre-Batch-2 validation failure (missing required field) consumes quota
    // and enforces rate_limited once exhausted.
    const valRules = [
      {
        key: `events:register:${eventSlug}:val-${runId}`,
        limit: 2,
        windowSeconds: 600,
        now: now.getTime(),
      },
      {
        key: `events:register:global:val-${runId}`,
        limit: 10,
        windowSeconds: 600,
        now: now.getTime(),
      },
    ];
    const invalidPayload = {
      eventSlug,
      firstName: "Bad",
      lastName: "Field",
      email: `bad-field-${runId}@example.org`,
      anonymous: false,
      preferences: {},
    };
    expect(
      await registerEventSignup(env, invalidPayload, {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: preloaded.prefetched,
        atomicRateLimitRules: valRules,
        now,
      }),
    ).toEqual({ ok: false, code: "invalid_field" });
    expect(
      await registerEventSignup(env, invalidPayload, {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: preloaded.prefetched,
        atomicRateLimitRules: valRules,
        now,
      }),
    ).toEqual({ ok: false, code: "invalid_field" });
    expect(
      await registerEventSignup(env, invalidPayload, {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: preloaded.prefetched,
        atomicRateLimitRules: valRules,
        now,
      }),
    ).toEqual({ ok: false, code: "rate_limited" });
    expect((await readD1RateLimit(env, valRules[0]?.key ?? ""))?.count).toBe(3);

    // 5. Folded rate_limited takes precedence over child_event_full on a full child event.
    const childId = `fp_rl_child_${runId}`;
    const childSlug = `fp-rl-child-${runId}`;
    await db.insert(events).values({
      id: childId,
      slug: childSlug,
      parentEventId: eventId,
      titleSv: "Full Child",
      eventDateStart: new Date(now.getTime() + 86_400_000),
      eventDateEnd: new Date(now.getTime() + 90_000_000),
      signUpEnabled: true,
      signUpMaxParticipants: 1,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: new Date(now.getTime() + 80_000_000),
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
      updatedAt: now,
    });
    const childPreloaded = await preloadEventRegistrationContext(env, new Headers(), childSlug, {
      now,
      clientKey: "198.51.100.77",
    });
    const capRules = [
      {
        key: `events:register:${childSlug}:cap-${runId}`,
        limit: 1,
        windowSeconds: 600,
        now: now.getTime(),
      },
      {
        key: `events:register:global:cap-${runId}`,
        limit: 10,
        windowSeconds: 600,
        now: now.getTime(),
      },
    ];
    const c1 = await registerEventSignup(
      env,
      {
        eventSlug: childSlug,
        firstName: "First",
        lastName: "Child",
        email: `child1-${runId}@example.org`,
        anonymous: false,
        preferences: {},
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: childPreloaded.prefetched,
        atomicRateLimitRules: capRules,
        now,
      },
    );
    expect(c1.ok).toBe(true);
    // Second request hits both full child AND limit=1 -> rate_limited wins!
    const c2 = await registerEventSignup(
      env,
      {
        eventSlug: childSlug,
        firstName: "Second",
        lastName: "Child",
        email: `child2-${runId}@example.org`,
        anonymous: false,
        preferences: {},
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: childPreloaded.prefetched,
        atomicRateLimitRules: capRules,
        now,
      },
    );
    expect(c2).toEqual({ ok: false, code: "rate_limited" });
  });

  it("verifies an actual Better Auth signInEmail Set-Cookie response and matches getCurrentActor", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `fp_ba_user_${runId}`;
    const email = `fp-ba-${runId}@example.org`;
    const password = `FastPath!${runId}Pass`;
    const passwordHash = await hashPassword(password);
    const subId = `fp_ba_sub_${runId}`;
    const groupId = `fp_ba_grp_${runId}`;
    const eventSlug = `fp-ba-ev-${runId}`;

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Better Auth Member",
        email,
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: `fp_ba_acc_${runId}`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(subscriptions).values({
        id: subId,
        name: `BA Sub ${runId}`,
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      }),
      db.insert(subscriptionPayments).values({
        id: `fp_ba_pay_${runId}`,
        userId,
        subscriptionId: subId,
        datePaid: new Date(now.getTime() - 10_000),
        dateExpires: new Date(now.getTime() + 86_400_000),
        createdAt: now,
      }),
      db.insert(staffGroups).values({
        id: groupId,
        name: `BA-Group-${runId}`,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(staffGroupMembers).values({
        userId,
        groupId,
        assignedAt: now,
      }),
      db.insert(events).values({
        id: `fp_ba_ev_${runId}`,
        slug: eventSlug,
        titleSv: "Better Auth Integration Event",
        eventDateStart: new Date(now.getTime() + 86_400_000),
        eventDateEnd: new Date(now.getTime() + 90_000_000),
        signUpEnabled: true,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 80_000_000),
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      }),
    ]);

    const auth = createAuth(env);
    const loginRes = await auth.api.signInEmail({
      body: { email, password },
      headers: new Headers({ "cf-connecting-ip": "198.51.100.42" }),
      asResponse: true,
    });
    expect(loginRes.status).toBe(200);

    const setCookieHeader = loginRes.headers.get("set-cookie");
    expect(setCookieHeader).toBeTruthy();
    const cookiePair = (setCookieHeader ?? "").split(";")[0] ?? "";
    expect(cookiePair).toContain(`${resolveBetterAuthSessionCookieName(env)}=`);

    const requestHeaders = new Headers({ cookie: cookiePair });
    const verifiedToken = await verifyBetterAuthSessionCookieToken(env, requestHeaders);
    expect(verifiedToken).toBeTruthy();

    const [preloaded, fullCurrent] = await Promise.all([
      preloadEventRegistrationContext(env, requestHeaders, eventSlug),
      getCurrentActor(env, requestHeaders),
    ]);
    expect(fullCurrent).not.toBeNull();
    expect(preloaded.actor).toEqual({
      id: fullCurrent?.actor.id,
      email: fullCurrent?.summary.email,
      hasActiveSubscription: fullCurrent?.actor.hasActiveSubscription,
      staffGroups: fullCurrent?.actor.staffGroups,
    });
  });

  it("preserves idempotent replay precedence after an admin edits field choices and uses a consistent publication timestamp", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `fp_idem_ev_${runId}`;
    const eventSlug = `fp-idem-ev-${runId}`;
    const fieldId = `fp_idem_f_${runId}`;

    await db.batch([
      db.insert(events).values({
        id: eventId,
        slug: eventSlug,
        titleSv: "Field Change Idempotency Event",
        eventDateStart: new Date(now.getTime() + 86_400_000),
        eventDateEnd: new Date(now.getTime() + 90_000_000),
        signUpEnabled: true,
        avecAllowed: true,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 80_000_000),
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(eventRegistrationFields).values({
        id: fieldId,
        eventId,
        name: "tier",
        labelSv: "Prisklass",
        fieldType: "choice",
        required: true,
        choiceList: "Student,Alumni",
        choiceNumber: 10,
      }),
    ]);

    const idempotencyKey = `fp-field-change-${runId}-123456`;
    const initialPreloaded = await preloadEventRegistrationContext(env, new Headers(), eventSlug, {
      now,
      clientKey: "198.51.100.55",
    });
    const initialRules = resolvePreloadedRegistrationRateLimits(
      eventSlug,
      initialPreloaded,
      "198.51.100.55",
    ).rules;

    const first = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Primary",
        lastName: "Person",
        email: `idem-primary-${runId}@example.org`,
        anonymous: false,
        preferences: { tier: "Student" },
        avec: {
          firstName: "Avec",
          lastName: "Person",
          email: `idem-avec-${runId}@example.org`,
          anonymous: false,
          preferences: { tier: "Student" },
        },
        idempotencyKey,
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: initialPreloaded.prefetched,
        atomicRateLimitRules: initialRules,
        now: new Date(initialPreloaded.evaluatedAtMs),
      },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Admin changes choiceList so "Student" is no longer a valid choice.
    await db
      .update(eventRegistrationFields)
      .set({ choiceList: "EarlyBird,VIP" })
      .where(eq(eventRegistrationFields.id, fieldId));

    const updatedPreloaded = await preloadEventRegistrationContext(env, new Headers(), eventSlug, {
      now,
      clientKey: "198.51.100.55",
    });
    const retryRules = resolvePreloadedRegistrationRateLimits(
      eventSlug,
      updatedPreloaded,
      "198.51.100.55",
    ).rules;

    // Retrying with the original idempotencyKey must still replay instead of failing invalid_field.
    const replay = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Primary",
        lastName: "Person",
        email: `idem-primary-${runId}@example.org`,
        anonymous: false,
        preferences: { tier: "Student" },
        avec: {
          firstName: "Avec",
          lastName: "Person",
          email: `idem-avec-${runId}@example.org`,
          anonymous: false,
          preferences: { tier: "Student" },
        },
        idempotencyKey,
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: updatedPreloaded.prefetched,
        atomicRateLimitRules: retryRules,
        now: new Date(updatedPreloaded.evaluatedAtMs),
      },
    );
    expect(replay).toMatchObject({
      ok: true,
      attendeeId: first.attendeeId,
      attendeeNr: first.attendeeNr,
      avecAttendeeId: first.avecAttendeeId,
      avecAttendeeNr: first.avecAttendeeNr,
      replayed: true,
    });

    // When only the avec choice becomes invalid (primary valid), replay still wins.
    const avecOnlyReplay = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Primary",
        lastName: "Person",
        email: `idem-primary-${runId}@example.org`,
        anonymous: false,
        preferences: { tier: "EarlyBird" },
        avec: {
          firstName: "Avec",
          lastName: "Person",
          email: `idem-avec-${runId}@example.org`,
          anonymous: false,
          preferences: { tier: "Student" },
        },
        idempotencyKey,
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: updatedPreloaded.prefetched,
        atomicRateLimitRules: retryRules,
        now: new Date(updatedPreloaded.evaluatedAtMs),
      },
    );
    expect(avecOnlyReplay).toMatchObject({
      ok: true,
      attendeeId: first.attendeeId,
      replayed: true,
    });

    // Consistent publication timestamp: if preload evaluated before publishedAt
    // (skipping CAPTCHA because isPublished === false), passing preloaded.evaluatedAtMs
    // to registerEventSignup rejects the event consistently even if wall time moved past publishedAt.
    const scheduledSlug = `fp-sched-${runId}`;
    const publishedAt = new Date(now.getTime() - 1_000); // Already in the past by wall clock
    const preloadTimeBeforePublish = new Date(publishedAt.getTime() - 5_000);
    await db.insert(events).values({
      id: `fp_sched_${runId}`,
      slug: scheduledSlug,
      titleSv: "Scheduled Captcha Event",
      eventDateStart: new Date(now.getTime() + 86_400_000),
      eventDateEnd: new Date(now.getTime() + 90_000_000),
      signUpEnabled: true,
      captchaRequired: true,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: new Date(now.getTime() + 80_000_000),
      publishedAt,
      createdAt: now,
      updatedAt: now,
    });

    const schedPreloaded = await preloadEventRegistrationContext(
      env,
      new Headers(),
      scheduledSlug,
      {
        now: preloadTimeBeforePublish,
        clientKey: "198.51.100.88",
      },
    );
    const schedLimits = resolvePreloadedRegistrationRateLimits(
      scheduledSlug,
      schedPreloaded,
      "198.51.100.88",
    );
    expect(schedLimits.isPublished).toBe(false);

    const schedResult = await registerEventSignup(
      env,
      {
        eventSlug: scheduledSlug,
        firstName: "Boundary",
        lastName: "Tester",
        email: `boundary-${runId}@example.org`,
        anonymous: false,
        preferences: {},
      },
      {
        isMember: true,
        isAuthenticated: true,
        prefetchedContext: schedPreloaded.prefetched,
        atomicRateLimitRules: schedLimits.rules,
        now: new Date(schedPreloaded.evaluatedAtMs),
      },
    );
    expect(schedResult).toEqual({ ok: false, code: "event_not_found" });
  });

  it("uses the signed-in user's configured email automatically and falls back to submitted email when placeholder or malformed", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `fp_acct_ev_${runId}`;
    const eventSlug = `fp-acct-ev-${runId}`;

    const realUserId = `fp_acct_real_${runId}`;
    const placeholderUserId = `fp_acct_ph_${runId}`;
    const malformedUserId = `fp_acct_bad_${runId}`;

    const realToken = `fp_tok_real_${runId}`;
    const placeholderToken = `fp_tok_ph_${runId}`;
    const malformedToken = `fp_tok_bad_${runId}`;

    const realEmail = `Real.Member-${runId}@Abo.FI`;
    const normalizedRealEmail = realEmail.toLowerCase();

    await db.batch([
      db.insert(events).values({
        id: eventId,
        slug: eventSlug,
        titleSv: "Account Email Event",
        eventDateStart: new Date(now.getTime() + 86_400_000),
        eventDateEnd: new Date(now.getTime() + 90_000_000),
        signUpEnabled: true,
        avecAllowed: true,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 80_000_000),
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(user).values([
        {
          id: realUserId,
          name: "Real Email Member",
          email: realEmail,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: placeholderUserId,
          name: "No Email Override Member",
          email: `no-email-${runId}@no-email.invalid`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: malformedUserId,
          name: "Malformed Email Member",
          email: "broken-email-address",
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(session).values([
        {
          id: `fp_as1_${runId}`,
          token: realToken,
          userId: realUserId,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `fp_as2_${runId}`,
          token: placeholderToken,
          userId: placeholderUserId,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `fp_as3_${runId}`,
          token: malformedToken,
          userId: malformedUserId,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
    ]);

    // 1. Signed-in user with a valid configured email: omitting email succeeds,
    //    stores their configured email, and rejects avec with the same email.
    const realPreloaded = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, realToken),
      eventSlug,
      { now },
    );
    expect(realPreloaded.actor?.email).toBe(realEmail);

    const sameAvec = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Real",
        lastName: "Member",
        anonymous: false,
        preferences: {},
        avec: {
          firstName: "Same",
          lastName: "Avec",
          email: normalizedRealEmail,
          anonymous: false,
          preferences: {},
        },
      },
      {
        isMember: false,
        isAuthenticated: true,
        userId: realPreloaded.actor?.id,
        actorEmail: realPreloaded.actor?.email,
        prefetchedContext: realPreloaded.prefetched,
        now,
      },
    );
    expect(sameAvec).toEqual({ ok: false, code: "avec_same_email" });

    // Even if a different email is sent in the payload, the valid configured email wins.
    const realSignup = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Real",
        lastName: "Member",
        email: `spoofed-${runId}@example.org`,
        anonymous: false,
        preferences: {},
      },
      {
        isMember: false,
        isAuthenticated: true,
        userId: realPreloaded.actor?.id,
        actorEmail: realPreloaded.actor?.email,
        prefetchedContext: realPreloaded.prefetched,
        now,
      },
    );
    expect(realSignup.ok).toBe(true);
    if (realSignup.ok) {
      const [stored] = await db
        .select({ email: eventAttendees.email, userId: eventAttendees.userId })
        .from(eventAttendees)
        .where(eq(eventAttendees.id, realSignup.attendeeId));
      expect(stored).toEqual({ email: normalizedRealEmail, userId: realUserId });
    }

    // 2. Signed-in user with @no-email.invalid override: omitting email returns email_required,
    //    providing a fallback email succeeds.
    const placeholderPreloaded = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, placeholderToken),
      eventSlug,
      { now },
    );
    const placeholderMissing = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Override",
        lastName: "Member",
        anonymous: false,
        preferences: {},
      },
      {
        isMember: false,
        isAuthenticated: true,
        userId: placeholderPreloaded.actor?.id,
        actorEmail: placeholderPreloaded.actor?.email,
        prefetchedContext: placeholderPreloaded.prefetched,
        now,
      },
    );
    expect(placeholderMissing).toEqual({ ok: false, code: "email_required" });

    const placeholderFallbackEmail = `fallback-override-${runId}@abo.fi`;
    const placeholderSignup = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Override",
        lastName: "Member",
        email: placeholderFallbackEmail,
        anonymous: false,
        preferences: {},
      },
      {
        isMember: false,
        isAuthenticated: true,
        userId: placeholderPreloaded.actor?.id,
        actorEmail: placeholderPreloaded.actor?.email,
        prefetchedContext: placeholderPreloaded.prefetched,
        now,
      },
    );
    expect(placeholderSignup.ok).toBe(true);
    if (placeholderSignup.ok) {
      const [stored] = await db
        .select({ email: eventAttendees.email, userId: eventAttendees.userId })
        .from(eventAttendees)
        .where(eq(eventAttendees.id, placeholderSignup.attendeeId));
      expect(stored).toEqual({ email: placeholderFallbackEmail, userId: placeholderUserId });
    }

    // 3. Signed-in user with a malformed account email: falls back to requiring an email.
    const malformedPreloaded = await preloadEventRegistrationContext(
      env,
      await buildSignedCookieHeader(env, malformedToken),
      eventSlug,
      { now },
    );
    const malformedMissing = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Malformed",
        lastName: "Member",
        anonymous: false,
        preferences: {},
      },
      {
        isMember: false,
        isAuthenticated: true,
        userId: malformedPreloaded.actor?.id,
        actorEmail: malformedPreloaded.actor?.email,
        prefetchedContext: malformedPreloaded.prefetched,
        now,
      },
    );
    expect(malformedMissing).toEqual({ ok: false, code: "email_required" });

    const malformedFallbackEmail = `fallback-malformed-${runId}@abo.fi`;
    const malformedSignup = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Malformed",
        lastName: "Member",
        email: malformedFallbackEmail,
        anonymous: false,
        preferences: {},
      },
      {
        isMember: false,
        isAuthenticated: true,
        userId: malformedPreloaded.actor?.id,
        actorEmail: malformedPreloaded.actor?.email,
        prefetchedContext: malformedPreloaded.prefetched,
        now,
      },
    );
    expect(malformedSignup.ok).toBe(true);
    if (malformedSignup.ok) {
      const [stored] = await db
        .select({ email: eventAttendees.email, userId: eventAttendees.userId })
        .from(eventAttendees)
        .where(eq(eventAttendees.id, malformedSignup.attendeeId));
      expect(stored).toEqual({ email: malformedFallbackEmail, userId: malformedUserId });
    }

    // 4. Anonymous visitor without an email is rejected with email_required.
    const guestMissing = await registerEventSignup(
      env,
      {
        eventSlug,
        firstName: "Guest",
        lastName: "Visitor",
        anonymous: false,
        preferences: {},
      },
      {
        isMember: false,
        isAuthenticated: false,
        now,
      },
    );
    expect(guestMissing).toEqual({ ok: false, code: "email_required" });
  });
});
