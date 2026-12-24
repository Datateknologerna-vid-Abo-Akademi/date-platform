import { makeSignature } from "better-auth/crypto";
import { eq, getTableName } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import { EventRegistrationRoom } from "@/features/events/room.do";
import { eventAttendees, events } from "@/features/events/schema";
import {
  buildManagementExpiry,
  cancelManagedRegistration,
  eventPasscodeCookieName,
  signSignupManagementToken,
} from "@/features/events/service";
import { registerEventSignup } from "@/features/events/services/registration";
import type { EventRegistrationInput } from "@/features/events/validation";
import * as validationModule from "@/features/events/validation";
import {
  memberProfiles,
  membershipTypes,
  subscriptionPayments,
  subscriptions,
} from "@/features/members/schema";
import type {
  D1RateLimitConsumeOptions,
  D1RateLimitConsumeResult,
} from "@/platform/auth/rate-limit";
import * as rateLimitModule from "@/platform/auth/rate-limit";
import { authRateLimit, session, user } from "@/platform/auth/schema";
import { getCurrentActor } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { jobOutbox } from "@/platform/jobs/schema";
import { readCookieValue } from "@/platform/security/cookies";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";
import { verifyAccessGrantToken } from "@/platform/security/grants";

export { EventRegistrationRoom };

interface BenchEnv extends PlatformEnv {
  BENCH_TOKEN?: string;
}

type BatchRateLimitFn = (
  env: Pick<PlatformEnv, "DB">,
  optionsList: readonly D1RateLimitConsumeOptions[],
) => Promise<D1RateLimitConsumeResult[]>;

type ResolveEventRegistrationRateLimitsFn = (options: {
  isAuthenticated: boolean;
  isPublished: boolean;
  captchaRequired: boolean;
}) => { eventLimit: number; globalLimit: number; windowSeconds: number };

const consumeRateLimitsBatch = (
  rateLimitModule as unknown as { consumeD1RateLimitsBatch?: BatchRateLimitFn }
).consumeD1RateLimitsBatch;

const resolveEventRegistrationRateLimitsFn = (
  validationModule as unknown as {
    resolveEventRegistrationRateLimits?: ResolveEventRegistrationRateLimitsFn;
  }
).resolveEventRegistrationRateLimits;

function resolveBenchRegistrationRateLimits(options: {
  isAuthenticated: boolean;
  isPublished: boolean;
  captchaRequired: boolean;
}): { eventLimit: number; globalLimit: number; windowSeconds: number } {
  if (typeof resolveEventRegistrationRateLimitsFn === "function") {
    return resolveEventRegistrationRateLimitsFn(options);
  }
  if (options.isAuthenticated) {
    return { eventLimit: 30, globalLimit: 60, windowSeconds: 600 };
  }
  if (options.isPublished && options.captchaRequired) {
    return { eventLimit: 120, globalLimit: 240, windowSeconds: 600 };
  }
  return { eventLimit: 60, globalLimit: 120, windowSeconds: 600 };
}

const roomProto = EventRegistrationRoom.prototype as unknown as Record<string, unknown>;
const BENCH_MODE: "do-d1" | "pure-d1" =
  typeof roomProto.reserveSlot === "function" ? "do-d1" : "pure-d1";

const COMPOSITE_INDEX_NAME = "idx_event_attendees_event_original";
const MAX_POPULATE_COUNT = 5000;
const MAX_AUTH_USERS_SEED = 500;
// 9 bound params per row * 5 rows = 45 params per INSERT statement (<= 50 D1 budget).
const POPULATE_ROWS_PER_STATEMENT = 5;
// 10 statements * 5 rows = 50 rows per env.DB.batch call.
const POPULATE_STATEMENTS_PER_BATCH = 10;

const EVENTS_TABLE = getTableName(events);
const ATTENDEES_TABLE = getTableName(eventAttendees);
const BILLING_CONFIGS_TABLE = getTableName(eventBillingConfigurations);
const BILLING_INVOICES_TABLE = getTableName(eventInvoices);
const OUTBOX_TABLE = getTableName(jobOutbox);
const RATE_LIMIT_TABLE = getTableName(authRateLimit);
const USER_TABLE = getTableName(user);
const SESSION_TABLE = getTableName(session);
const MEMBER_PROFILES_TABLE = getTableName(memberProfiles);
const MEMBERSHIP_TYPES_TABLE = getTableName(membershipTypes);
const SUBSCRIPTIONS_TABLE = getTableName(subscriptions);
const SUBSCRIPTION_PAYMENTS_TABLE = getTableName(subscriptionPayments);

const EV = {
  id: events.id.name,
  attendeeNrCounter: events.attendeeNrCounter.name,
  updatedAt: events.updatedAt.name,
} as const;

const ATT = {
  id: eventAttendees.id.name,
  eventId: eventAttendees.eventId.name,
  originalEventId: eventAttendees.originalEventId.name,
  userId: eventAttendees.userId.name,
  email: eventAttendees.email.name,
  firstName: eventAttendees.firstName.name,
  lastName: eventAttendees.lastName.name,
  anonymous: eventAttendees.anonymous.name,
  attendeeNr: eventAttendees.attendeeNr.name,
  avecForId: eventAttendees.avecForId.name,
  idempotencyKeyHash: eventAttendees.idempotencyKeyHash.name,
  preferencesJson: eventAttendees.preferencesJson.name,
  createdAt: eventAttendees.createdAt.name,
  updatedAt: eventAttendees.updatedAt.name,
} as const;

const OUTBOX = {
  status: jobOutbox.status.name,
  jobType: jobOutbox.jobType.name,
} as const;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function isOverloadError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("overload") ||
    lower.includes("too many requests") ||
    lower.includes("sqlite_busy") ||
    lower.includes("database is locked") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("rate limit") ||
    lower.includes("exceeded")
  );
}

function resolveBenchQueueBinding(
  env: BenchEnv,
  simulateQueueMs?: number,
): { jobs: PlatformEnv["JOBS"]; queueMode: "simulated" | "real" | "noop" } {
  if (
    typeof simulateQueueMs === "number" &&
    Number.isFinite(simulateQueueMs) &&
    simulateQueueMs > 0
  ) {
    const delayMs = Math.min(5000, Math.floor(simulateQueueMs));
    return {
      queueMode: "simulated",
      jobs: {
        send: async () => {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        },
      } as unknown as PlatformEnv["JOBS"],
    };
  }
  if (env.JOBS) {
    return { queueMode: "real", jobs: env.JOBS };
  }
  return {
    queueMode: "noop",
    jobs: { send: async () => undefined } as unknown as PlatformEnv["JOBS"],
  };
}

function createBenchPlatformEnv(
  env: BenchEnv,
  options?: { simulateQueueMs?: number },
): { platformEnv: PlatformEnv; queueMode: "simulated" | "real" | "noop" } {
  const { jobs, queueMode } = resolveBenchQueueBinding(env, options?.simulateQueueMs);
  const publicSiteUrl = env.PUBLIC_SITE_URL || "https://bench.example.invalid";
  const platformEnv: PlatformEnv = {
    ...env,
    ASSOCIATION_ID: env.ASSOCIATION_ID || "default",
    ENABLE_LANGUAGE_FEATURES: env.ENABLE_LANGUAGE_FEATURES || "true",
    PUBLIC_SITE_URL: publicSiteUrl,
    BETTER_AUTH_URL: env.BETTER_AUTH_URL || publicSiteUrl,
    BETTER_AUTH_SECRET:
      env.BETTER_AUTH_SECRET || "bench-ephemeral-better-auth-secret-do-not-use-in-prod",
    SIGNING_SECRET: env.SIGNING_SECRET || "bench-ephemeral-signing-secret",
    JOBS: jobs,
  };
  return { platformEnv, queueMode };
}

function resolveSessionCookieName(platformEnv: PlatformEnv): string {
  const baseUrl = platformEnv.BETTER_AUTH_URL || platformEnv.PUBLIC_SITE_URL;
  return baseUrl.startsWith("https://")
    ? "__Secure-better-auth.session_token"
    : "better-auth.session_token";
}

function getClientRateLimitKey(
  headers: { get(name: string): string | null },
  explicitClientKey?: string,
): string {
  const explicit = explicitClientKey?.trim();
  if (explicit) return explicit;
  const benchHeader = headers.get("x-bench-client-key")?.trim();
  if (benchHeader) return benchHeader;
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function authorizeBenchRequest(request: Request, env: BenchEnv): Promise<Response | null> {
  const expectedToken = env.BENCH_TOKEN?.trim();
  if (!expectedToken) {
    return jsonResponse({ ok: false, error: "BENCH_TOKEN is not configured" }, 503);
  }
  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  const candidateToken = authHeader.slice("Bearer ".length).trim();
  if (!candidateToken) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  const valid = await constantTimeEqualHashedStrings(candidateToken, expectedToken);
  if (!valid) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  return null;
}

interface SeedBody {
  runId?: string;
  standaloneMax?: number;
  parentMax?: number;
  childMax?: number;
  reset?: boolean;
  enableBilling?: boolean;
  seedAuthUser?: boolean;
  seedAuthUsers?: number;
}

interface SeededAuthUser {
  userId: string;
  email: string;
  sessionToken: string;
  sessionCookie: string;
}

async function seedSyntheticAuthUsers(
  platformEnv: PlatformEnv,
  runId: string,
  count: number,
  now: Date,
): Promise<SeededAuthUser[]> {
  const db = createDb(platformEnv.DB);
  const membershipTypeId = `bench_mtype_${runId}`;
  const subscriptionId = `bench_sub_${runId}`;
  const expiresAt = new Date(now.getTime() + 7 * 86_400_000);
  const subPaidAt = new Date(now.getTime() - 86_400_000);
  const subExpiresAt = new Date(now.getTime() + 365 * 86_400_000);

  await db.batch([
    db.insert(membershipTypes).values({
      id: membershipTypeId,
      name: `Bench Member ${runId}`,
      permissionProfile: "ordinary",
      createdAt: now,
    }),
    db.insert(subscriptions).values({
      id: subscriptionId,
      name: `Bench Subscription ${runId}`,
      priceCents: 1500,
      doesExpire: true,
      renewalScale: "year",
      renewalPeriod: 1,
    }),
  ]);

  const secret = platformEnv.BETTER_AUTH_SECRET ?? "";
  const cookieName = resolveSessionCookieName(platformEnv);
  const seededUsers: SeededAuthUser[] = [];
  const usersPerBatch = 10; // 4 statements per user = 40 statements per batch.

  for (let offset = 0; offset < count; offset += usersPerBatch) {
    const chunkEnd = Math.min(count, offset + usersPerBatch);
    const batchItems: Array<BatchItem<"sqlite">> = [];
    const chunkMeta: Array<{ userId: string; email: string; sessionToken: string }> = [];

    for (let idx = offset; idx < chunkEnd; idx++) {
      const userId = `bench_user_${runId}_${idx}`;
      const sessionId = `bench_sess_${runId}_${idx}`;
      const paymentId = `bench_pay_${runId}_${idx}`;
      const email = `bench-auth-${runId}-${idx}@bench.invalid`;
      const username = `bench_${runId}_${idx}`;
      const sessionToken = `bench_tok_${runId}_${idx}_${crypto.randomUUID().replace(/-/g, "")}`;

      chunkMeta.push({ userId, email, sessionToken });

      batchItems.push(
        db.insert(user).values({
          id: userId,
          name: `Bench Member ${idx}`,
          email,
          emailVerified: true,
          username,
          displayUsername: username,
          twoFactorEnabled: false,
          isActive: true,
          isSuperuser: false,
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(session).values({
          id: sessionId,
          expiresAt,
          token: sessionToken,
          createdAt: now,
          updatedAt: now,
          ipAddress: "127.0.0.1",
          userAgent: "date-platform-bench",
          userId,
        }),
        db.insert(memberProfiles).values({
          userId,
          firstName: "Bench",
          lastName: `Member${idx}`,
          membershipTypeId,
          updatedAt: now,
        }),
        db.insert(subscriptionPayments).values({
          id: paymentId,
          userId,
          subscriptionId,
          datePaid: subPaidAt,
          dateExpires: subExpiresAt,
          amountPaidCents: 1500,
          createdAt: now,
        }),
      );
    }

    const [firstBatchItem, ...restBatchItems] = batchItems;
    if (firstBatchItem) {
      await db.batch([firstBatchItem, ...restBatchItems]);
    }

    const signedChunk = await Promise.all(
      chunkMeta.map(async (item) => {
        const signature = await makeSignature(item.sessionToken, secret);
        const signedValue = encodeURIComponent(`${item.sessionToken}.${signature}`);
        return {
          ...item,
          sessionCookie: `${cookieName}=${signedValue}`,
        };
      }),
    );
    seededUsers.push(...signedChunk);
  }

  return seededUsers;
}

async function handleSeed(request: Request, env: BenchEnv): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as SeedBody;
  const runId = (body.runId?.trim() || crypto.randomUUID().slice(0, 8)).replace(
    /[^a-zA-Z0-9_-]/g,
    "",
  );
  const standaloneMax =
    typeof body.standaloneMax === "number" && Number.isFinite(body.standaloneMax)
      ? Math.max(0, Math.floor(body.standaloneMax))
      : 50;
  const parentMax =
    typeof body.parentMax === "number" && Number.isFinite(body.parentMax)
      ? Math.max(0, Math.floor(body.parentMax))
      : 500;
  const childMax =
    typeof body.childMax === "number" && Number.isFinite(body.childMax)
      ? Math.max(0, Math.floor(body.childMax))
      : 30;

  if (body.reset) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ${BILLING_INVOICES_TABLE} WHERE event_id LIKE 'bench_%'`),
      env.DB.prepare(
        `DELETE FROM ${BILLING_CONFIGS_TABLE} WHERE id LIKE 'bench_%' OR event_id LIKE 'bench_%'`,
      ),
      env.DB.prepare(`DELETE FROM ${ATTENDEES_TABLE} WHERE ${ATT.eventId} LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${OUTBOX_TABLE}`),
      env.DB.prepare(`DELETE FROM ${EVENTS_TABLE} WHERE ${EV.id} LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE key LIKE 'events:register:%bench%'`),
      env.DB.prepare(`DELETE FROM ${SUBSCRIPTION_PAYMENTS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${MEMBER_PROFILES_TABLE} WHERE user_id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${SESSION_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${USER_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${SUBSCRIPTIONS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${MEMBERSHIP_TYPES_TABLE} WHERE id LIKE 'bench_%'`),
    ]);
  }

  const { platformEnv } = createBenchPlatformEnv(env);
  const db = createDb(platformEnv.DB);
  const now = new Date();
  const baseEvent = {
    contentSv: "Synthetic benchmark event",
    eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
    eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 3 * 3_600_000),
    signUpEnabled: true,
    requireRegistrationTerms: false,
    signUpMembersOnly: false,
    signUpOpenMembers: new Date(now.getTime() - 60_000),
    signUpOpenOthers: new Date(now.getTime() - 60_000),
    signUpDeadline: new Date(now.getTime() + 6 * 86_400_000),
    signUpCancelling: true,
    signUpCancellingDeadline: new Date(now.getTime() + 6 * 86_400_000),
    attendeeNrCounter: 0,
    avecAllowed: true,
    captchaRequired: false,
    titleShine: false,
    backgroundImageLayout: "full",
    publishedAt: new Date(now.getTime() - 60_000),
    createdAt: now,
    updatedAt: now,
  };

  const standalone = { id: `bench_${runId}_standalone`, slug: `bench-${runId}-standalone` };
  const parent = { id: `bench_${runId}_parent`, slug: `bench-${runId}-parent` };
  const child = { id: `bench_${runId}_child`, slug: `bench-${runId}-child` };
  const billingEnabled = body.enableBilling === true;
  const billingDueDate = new Date(now.getTime() + 14 * 86_400_000);

  const seedBatch: [BatchItem<"sqlite">, ...Array<BatchItem<"sqlite">>] = [
    db.insert(events).values({
      ...baseEvent,
      id: standalone.id,
      slug: standalone.slug,
      titleSv: `Bench Standalone ${runId}`,
      signUpMaxParticipants: standaloneMax,
      parentEventId: null,
    }),
    db.insert(events).values({
      ...baseEvent,
      id: parent.id,
      slug: parent.slug,
      titleSv: `Bench Parent ${runId}`,
      signUpMaxParticipants: parentMax,
      parentEventId: null,
    }),
    db.insert(events).values({
      ...baseEvent,
      id: child.id,
      slug: child.slug,
      titleSv: `Bench Child ${runId}`,
      signUpMaxParticipants: childMax,
      parentEventId: parent.id,
    }),
  ];

  if (billingEnabled) {
    for (const target of [
      { suffix: "standalone", eventId: standalone.id },
      { suffix: "parent", eventId: parent.id },
      { suffix: "child", eventId: child.id },
    ]) {
      seedBatch.push(
        db.insert(eventBillingConfigurations).values({
          id: `bench_bill_${runId}_${target.suffix}`,
          eventId: target.eventId,
          integrationType: "invoice",
          dueDate: billingDueDate,
          basePriceCents: 1500,
          priceSelector: null,
          selectionPricesJson: "{}",
          currency: "EUR",
          createdAt: now,
        }),
      );
    }
  }

  await db.batch(seedBatch);

  let authUsers: SeededAuthUser[] | undefined;
  const requestedAuthCount =
    typeof body.seedAuthUsers === "number" && Number.isFinite(body.seedAuthUsers)
      ? Math.min(MAX_AUTH_USERS_SEED, Math.max(0, Math.floor(body.seedAuthUsers)))
      : body.seedAuthUser
        ? 1
        : 0;

  if (requestedAuthCount > 0) {
    authUsers = await seedSyntheticAuthUsers(platformEnv, runId, requestedAuthCount, now);
  }

  return jsonResponse({
    ok: true,
    mode: BENCH_MODE,
    runId,
    standalone,
    parent,
    child,
    limits: { standaloneMax, parentMax, childMax },
    billingEnabled,
    ...(authUsers
      ? {
          authUser: authUsers[0] ?? null,
          authUsers,
        }
      : {}),
  });
}

async function handleRegister(
  request: Request,
  env: BenchEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const startedAt = performance.now();
  try {
    const rawBody = (await request.json()) as EventRegistrationInput;
    const { platformEnv } = createBenchPlatformEnv(env);
    const result = await registerEventSignup(platformEnv, rawBody, {
      isMember: true,
      isAuthenticated: true,
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    return jsonResponse({
      ...result,
      serverMs,
      mode: BENCH_MODE,
    });
  } catch (error) {
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    const message = error instanceof Error ? error.message : String(error);
    const overloaded = isOverloadError(message);
    return jsonResponse(
      {
        ok: false,
        error: message,
        overloaded,
        serverMs,
        mode: BENCH_MODE,
      },
      overloaded ? 503 : 500,
    );
  }
}

interface ProdRegisterBody extends EventRegistrationInput {
  simulateQueueMs?: number;
  sessionCookie?: string;
  clientKey?: string;
}

async function handleRegisterProd(
  request: Request,
  env: BenchEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const startedAt = performance.now();
  try {
    const rawBody = (await request.json()) as ProdRegisterBody;
    const { simulateQueueMs, sessionCookie, clientKey: explicitClientKey, ...rawInput } = rawBody;
    const input = validationModule.EventRegistrationInputSchema.parse(rawInput);

    const { platformEnv, queueMode } = createBenchPlatformEnv(env, { simulateQueueMs });
    const effectiveHeaders = new Headers(request.headers);
    if (sessionCookie && !effectiveHeaders.has("cookie")) {
      effectiveHeaders.set("cookie", sessionCookie);
    }

    const clientKey = getClientRateLimitKey(effectiveHeaders, explicitClientKey);
    const db = createDb(platformEnv.DB);

    const preloadStart = performance.now();
    const passcodeCookie = readCookieValue(
      effectiveHeaders.get("cookie"),
      eventPasscodeCookieName(input.eventSlug),
    );
    const [current, eventRow, sessionPasscodeHash] = await Promise.all([
      getCurrentActor(platformEnv, effectiveHeaders).catch(() => null),
      db.select().from(events).where(eq(events.slug, input.eventSlug)).limit(1),
      verifyAccessGrantToken(platformEnv, passcodeCookie, {
        scope: "event_passcode",
        resource: input.eventSlug,
      }),
    ]);
    const preloadMs = Number((performance.now() - preloadStart).toFixed(2));

    const prefetchedEvent = eventRow[0] ?? null;
    const isAuthenticated = Boolean(current?.actor.id);
    const isPublished = Boolean(
      prefetchedEvent && validationModule.isEventPublished(prefetchedEvent),
    );
    const rateLimitSubject = current?.actor.id ? `user:${current.actor.id}` : clientKey;
    const { eventLimit, globalLimit, windowSeconds } = resolveBenchRegistrationRateLimits({
      isAuthenticated,
      isPublished,
      captchaRequired: Boolean(prefetchedEvent?.captchaRequired),
    });

    const eventRule: D1RateLimitConsumeOptions = {
      key: `events:register:${input.eventSlug}:${rateLimitSubject}`,
      limit: eventLimit,
      windowSeconds,
    };
    const globalRule: D1RateLimitConsumeOptions = {
      key: `events:register:global:${rateLimitSubject}`,
      limit: globalLimit,
      windowSeconds,
    };

    const rateLimitStart = performance.now();
    let eventRate: D1RateLimitConsumeResult | undefined;
    let globalRate: D1RateLimitConsumeResult | undefined;
    let rateLimitPath: "batch" | "parallel";
    if (typeof consumeRateLimitsBatch === "function") {
      rateLimitPath = "batch";
      [eventRate, globalRate] = await consumeRateLimitsBatch(platformEnv, [eventRule, globalRule]);
    } else {
      rateLimitPath = "parallel";
      [eventRate, globalRate] = await Promise.all([
        rateLimitModule.consumeD1RateLimit(platformEnv, eventRule),
        rateLimitModule.consumeD1RateLimit(platformEnv, globalRule),
      ]);
    }
    const rateLimitMs = Number((performance.now() - rateLimitStart).toFixed(2));

    if (!eventRate?.allowed || !globalRate?.allowed) {
      const serverMs = Number((performance.now() - startedAt).toFixed(2));
      return jsonResponse({
        ok: false,
        code: "rate_limited",
        authenticated: Boolean(current),
        rateLimitPath,
        queueMode,
        timingsMs: { preloadMs, rateLimitMs, registerMs: 0 },
        serverMs,
        mode: BENCH_MODE,
      });
    }

    const registerStart = performance.now();
    const result = await registerEventSignup(platformEnv, input, {
      isMember: current?.actor.hasActiveSubscription ?? false,
      isAuthenticated: Boolean(current),
      actorGroups: current?.actor.staffGroups ?? [],
      userId: current?.actor.id ?? null,
      locale: "sv",
      sessionPasscodeHash,
      clientKey,
      registrationTermsEnabled: getAssociationConfig(platformEnv).features.registrationTerms,
      prefetchedEvent,
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
    const registerMs = Number((performance.now() - registerStart).toFixed(2));
    const serverMs = Number((performance.now() - startedAt).toFixed(2));

    return jsonResponse({
      ...result,
      authenticated: Boolean(current),
      rateLimitPath,
      queueMode,
      timingsMs: { preloadMs, rateLimitMs, registerMs },
      serverMs,
      mode: BENCH_MODE,
    });
  } catch (error) {
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    const message = error instanceof Error ? error.message : String(error);
    const overloaded = isOverloadError(message);
    return jsonResponse(
      {
        ok: false,
        error: message,
        overloaded,
        serverMs,
        mode: BENCH_MODE,
      },
      overloaded ? 503 : 500,
    );
  }
}

interface PopulateBody {
  eventId?: string;
  eventSlug?: string;
  count?: number;
  asParentOnly?: boolean;
}

async function handlePopulate(request: Request, env: BenchEnv): Promise<Response> {
  const startedAt = performance.now();
  try {
    const body = (await request.json().catch(() => ({}))) as PopulateBody;
    const count =
      typeof body.count === "number" && Number.isFinite(body.count) ? Math.floor(body.count) : -1;
    if (count < 0 || count > MAX_POPULATE_COUNT) {
      return jsonResponse(
        { ok: false, error: `count must be an integer between 0 and ${MAX_POPULATE_COUNT}` },
        400,
      );
    }
    const eventId = body.eventId?.trim();
    const eventSlug = body.eventSlug?.trim();
    if (!eventId && !eventSlug) {
      return jsonResponse({ ok: false, error: "eventId or eventSlug is required" }, 400);
    }

    const db = createDb(env.DB);
    const eventRow = eventId
      ? await db.query.events.findFirst({ where: eq(events.id, eventId) })
      : await db.query.events.findFirst({ where: eq(events.slug, eventSlug ?? "") });
    if (!eventRow) {
      return jsonResponse({ ok: false, error: "Event not found" }, 404);
    }

    const storageEventId = eventRow.parentEventId ?? eventRow.id;
    const originalEventId = eventRow.parentEventId && !body.asParentOnly ? eventRow.id : null;

    if (count === 0) {
      return jsonResponse({
        ok: true,
        mode: BENCH_MODE,
        eventId: eventRow.id,
        storageEventId,
        originalEventId,
        inserted: 0,
        finalCounter: eventRow.attendeeNrCounter,
        batchesExecuted: 0,
        serverMs: Number((performance.now() - startedAt).toFixed(2)),
      });
    }

    const [counterRes, maxNrRes] = await env.DB.batch([
      env.DB.prepare(
        `SELECT ${EV.attendeeNrCounter} AS counter FROM ${EVENTS_TABLE} WHERE ${EV.id} = ?`,
      ).bind(storageEventId),
      env.DB.prepare(
        `SELECT COALESCE(MAX(${ATT.attendeeNr}), 0) AS max_nr FROM ${ATTENDEES_TABLE} WHERE ${ATT.eventId} = ?`,
      ).bind(storageEventId),
    ]);
    const currentCounter = Number(
      ((counterRes?.results?.[0] ?? {}) as { counter?: number }).counter ?? 0,
    );
    const currentMaxNr = Number(
      ((maxNrRes?.results?.[0] ?? {}) as { max_nr?: number }).max_nr ?? 0,
    );
    const baseCounter = Math.floor(Math.max(0, currentCounter, currentMaxNr) / 10) * 10;

    const nowMs = Date.now();
    const popTag = crypto.randomUUID().slice(0, 8);
    const rowsPerBatch = POPULATE_ROWS_PER_STATEMENT * POPULATE_STATEMENTS_PER_BATCH;
    let batchesExecuted = 0;

    for (let batchStart = 0; batchStart < count; batchStart += rowsPerBatch) {
      const batchEnd = Math.min(count, batchStart + rowsPerBatch);
      const statements: D1PreparedStatement[] = [];

      for (
        let stmtStart = batchStart;
        stmtStart < batchEnd;
        stmtStart += POPULATE_ROWS_PER_STATEMENT
      ) {
        const stmtEnd = Math.min(batchEnd, stmtStart + POPULATE_ROWS_PER_STATEMENT);
        const placeholders: string[] = [];
        const bindings: Array<string | number | null> = [];

        for (let idx = stmtStart; idx < stmtEnd; idx++) {
          const seq = idx + 1;
          const attendeeNr = baseCounter + seq * 10;
          placeholders.push("(?, ?, ?, NULL, ?, ?, ?, 0, ?, NULL, NULL, '{}', ?, ?)");
          bindings.push(
            `bench_pop_${popTag}_${seq}`,
            storageEventId,
            originalEventId,
            `pop-${popTag}-${seq}@bench.invalid`,
            "Populated",
            `User${seq}`,
            attendeeNr,
            nowMs,
            nowMs,
          );
        }

        statements.push(
          env.DB.prepare(
            `INSERT INTO ${ATTENDEES_TABLE} (
               ${ATT.id}, ${ATT.eventId}, ${ATT.originalEventId}, ${ATT.userId},
               ${ATT.email}, ${ATT.firstName}, ${ATT.lastName}, ${ATT.anonymous},
               ${ATT.attendeeNr}, ${ATT.avecForId}, ${ATT.idempotencyKeyHash},
               ${ATT.preferencesJson}, ${ATT.createdAt}, ${ATT.updatedAt}
             ) VALUES ${placeholders.join(", ")}`,
          ).bind(...bindings),
        );
      }

      await env.DB.batch(statements);
      batchesExecuted++;
    }

    const finalCounter = baseCounter + count * 10;
    await env.DB.prepare(
      `UPDATE ${EVENTS_TABLE}
       SET ${EV.attendeeNrCounter} = MAX(${EV.attendeeNrCounter}, ?),
           ${EV.updatedAt} = ?
       WHERE ${EV.id} = ?`,
    )
      .bind(finalCounter, nowMs, storageEventId)
      .run();

    return jsonResponse({
      ok: true,
      mode: BENCH_MODE,
      eventId: eventRow.id,
      storageEventId,
      originalEventId,
      inserted: count,
      finalCounter,
      batchesExecuted,
      serverMs: Number((performance.now() - startedAt).toFixed(2)),
    });
  } catch (error) {
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    const message = error instanceof Error ? error.message : String(error);
    const overloaded = isOverloadError(message);
    return jsonResponse(
      { ok: false, error: message, overloaded, serverMs, mode: BENCH_MODE },
      overloaded ? 503 : 500,
    );
  }
}

async function handleQueryPlan(url: URL, env: BenchEnv): Promise<Response> {
  const storageEventId = url.searchParams.get("storageEventId")?.trim();
  if (!storageEventId) {
    return jsonResponse({ ok: false, error: "storageEventId query param is required" }, 400);
  }
  const childEventId = url.searchParams.get("childEventId")?.trim() || storageEventId;

  const [childCapPlan, childAggPlan, standaloneCountPlan, indexListRes] = await env.DB.batch([
    env.DB.prepare(
      `EXPLAIN QUERY PLAN
       SELECT COUNT(*)
       FROM ${ATTENDEES_TABLE}
       WHERE ${ATT.eventId} = ? AND ${ATT.originalEventId} = ?`,
    ).bind(storageEventId, childEventId),
    env.DB.prepare(
      `EXPLAIN QUERY PLAN
       SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN ${ATT.originalEventId} = ? THEN 1 ELSE 0 END), 0) AS child_total
       FROM ${ATTENDEES_TABLE}
       WHERE ${ATT.eventId} = ?`,
    ).bind(childEventId, storageEventId),
    env.DB.prepare(
      `EXPLAIN QUERY PLAN
       SELECT
         COUNT(*) AS total,
         0 AS child_total
       FROM ${ATTENDEES_TABLE}
       WHERE ${ATT.eventId} = ?`,
    ).bind(storageEventId),
    env.DB.prepare(
      `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name ASC`,
    ).bind(ATTENDEES_TABLE),
  ]);

  const indexes = (indexListRes?.results ?? []) as Array<{ name: string; sql: string | null }>;
  const hasCompositeIndex = indexes.some((idx) => idx.name === COMPOSITE_INDEX_NAME);

  return jsonResponse({
    ok: true,
    mode: BENCH_MODE,
    storageEventId,
    childEventId,
    compositeIndexName: COMPOSITE_INDEX_NAME,
    hasCompositeIndex,
    indexes,
    plans: {
      childCapCount: childCapPlan?.results ?? [],
      postInsertChildAggregate: childAggPlan?.results ?? [],
      postInsertStandaloneCount: standaloneCountPlan?.results ?? [],
    },
  });
}

interface IndexToggleBody {
  enabled?: boolean;
}

async function handleIndexToggle(request: Request, env: BenchEnv): Promise<Response> {
  const startedAt = performance.now();
  const body = (await request.json().catch(() => ({}))) as IndexToggleBody;
  if (typeof body.enabled !== "boolean") {
    return jsonResponse({ ok: false, error: "enabled boolean is required" }, 400);
  }

  if (body.enabled) {
    await env.DB.prepare(
      `CREATE INDEX IF NOT EXISTS ${COMPOSITE_INDEX_NAME} ON ${ATTENDEES_TABLE}(${ATT.eventId}, ${ATT.originalEventId})`,
    ).run();
  } else {
    await env.DB.prepare(`DROP INDEX IF EXISTS ${COMPOSITE_INDEX_NAME}`).run();
  }

  const checkRow = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND name = ?`,
  )
    .bind(ATTENDEES_TABLE, COMPOSITE_INDEX_NAME)
    .first<{ name: string }>();

  return jsonResponse({
    ok: true,
    mode: BENCH_MODE,
    indexName: COMPOSITE_INDEX_NAME,
    enabled: Boolean(checkRow?.name),
    serverMs: Number((performance.now() - startedAt).toFixed(2)),
  });
}

interface CancelBody {
  eventSlug?: string;
  eventId?: string;
  attendeeId?: string;
  email?: string;
}

async function handleCancel(request: Request, env: BenchEnv): Promise<Response> {
  const startedAt = performance.now();
  try {
    const body = (await request.json()) as CancelBody;
    if (!body.eventSlug || !body.eventId || !body.attendeeId || !body.email) {
      return jsonResponse({ ok: false, error: "Missing cancel parameters" }, 400);
    }
    const { platformEnv } = createBenchPlatformEnv(env);
    const db = createDb(platformEnv.DB);
    const eventRow = await db.query.events.findFirst({ where: eq(events.id, body.eventId) });
    if (!eventRow) {
      return jsonResponse({
        ok: false,
        code: "invalid_or_expired",
        serverMs: Number((performance.now() - startedAt).toFixed(2)),
        mode: BENCH_MODE,
      });
    }
    const token = await signSignupManagementToken(
      {
        eventId: eventRow.id,
        attendeeId: body.attendeeId,
        email: body.email,
        expiresAtMs: buildManagementExpiry(eventRow),
      },
      platformEnv.SIGNING_SECRET ?? "bench-ephemeral-signing-secret",
    );
    const result = await cancelManagedRegistration(platformEnv, body.eventSlug, token);
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    return jsonResponse({
      ...result,
      serverMs,
      mode: BENCH_MODE,
    });
  } catch (error) {
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    const message = error instanceof Error ? error.message : String(error);
    const overloaded = isOverloadError(message);
    return jsonResponse(
      {
        ok: false,
        error: message,
        overloaded,
        serverMs,
        mode: BENCH_MODE,
      },
      overloaded ? 503 : 500,
    );
  }
}

async function handleVerify(url: URL, env: BenchEnv): Promise<Response> {
  const storageEventId = url.searchParams.get("storageEventId")?.trim();
  const childEventId = url.searchParams.get("childEventId")?.trim() || null;
  const maxChildRaw = url.searchParams.get("maxChild");
  const maxChild = maxChildRaw ? Number.parseInt(maxChildRaw, 10) : 0;
  const expectBillingOutboxParam = url.searchParams.get("expectBillingOutbox");
  const expectBillingOutbox =
    expectBillingOutboxParam === "1" || expectBillingOutboxParam === "true";
  const expectBillingDispatchedParam = url.searchParams.get("expectBillingDispatched");
  const expectBillingDispatched =
    expectBillingDispatchedParam === "1" || expectBillingDispatchedParam === "true";

  if (!storageEventId) {
    return jsonResponse({ ok: false, error: "storageEventId query param is required" }, 400);
  }

  const [fkResult, eventRowResult, attendeesResult, dupEmailResult, dupNrResult, outboxResult] =
    await env.DB.batch([
      env.DB.prepare("PRAGMA foreign_key_check"),
      env.DB.prepare(
        `SELECT ${EV.attendeeNrCounter} AS counter FROM ${EVENTS_TABLE} WHERE ${EV.id} = ?`,
      ).bind(storageEventId),
      env.DB.prepare(
        `SELECT ${ATT.id} AS id, ${ATT.originalEventId} AS original_event_id, ${ATT.attendeeNr} AS attendee_nr, ${ATT.avecForId} AS avec_for_id
       FROM ${ATTENDEES_TABLE}
       WHERE ${ATT.eventId} = ?
       ORDER BY ${ATT.attendeeNr} ASC`,
      ).bind(storageEventId),
      env.DB.prepare(
        `SELECT COUNT(*) AS dup_count FROM (
         SELECT ${ATT.email} FROM ${ATTENDEES_TABLE}
         WHERE ${ATT.eventId} = ?
         GROUP BY ${ATT.email}
         HAVING COUNT(*) > 1
       )`,
      ).bind(storageEventId),
      env.DB.prepare(
        `SELECT COUNT(*) AS dup_count FROM (
         SELECT ${ATT.attendeeNr} FROM ${ATTENDEES_TABLE}
         WHERE ${ATT.eventId} = ?
         GROUP BY ${ATT.attendeeNr}
         HAVING COUNT(*) > 1
       )`,
      ).bind(storageEventId),
      env.DB.prepare(
        `SELECT
         COUNT(*) AS total_outbox,
         COALESCE(SUM(CASE WHEN ${OUTBOX.status} = 'dispatched' THEN 1 ELSE 0 END), 0) AS dispatched_outbox,
         COALESCE(SUM(CASE WHEN ${OUTBOX.status} = 'pending' THEN 1 ELSE 0 END), 0) AS pending_outbox,
         COALESCE(SUM(CASE WHEN ${OUTBOX.status} = 'failed' THEN 1 ELSE 0 END), 0) AS failed_outbox
       FROM ${OUTBOX_TABLE}
       WHERE ${OUTBOX.jobType} = 'billing.create_event_invoice'`,
      ),
    ]);

  const fkErrors = (fkResult?.results ?? []) as Array<Record<string, unknown>>;
  const counterRow = (eventRowResult?.results?.[0] ?? null) as { counter?: number } | null;
  const persistedCounter = Number(counterRow?.counter ?? 0);
  const attendees = (attendeesResult?.results ?? []) as Array<{
    id: string;
    original_event_id: string | null;
    attendee_nr: number;
    avec_for_id: string | null;
  }>;
  const duplicateEmails = Number(
    ((dupEmailResult?.results?.[0] ?? {}) as { dup_count?: number }).dup_count ?? 0,
  );
  const duplicateAttendeeNrs = Number(
    ((dupNrResult?.results?.[0] ?? {}) as { dup_count?: number }).dup_count ?? 0,
  );
  const outboxStats = (outboxResult?.results?.[0] ?? {}) as {
    total_outbox?: number;
    dispatched_outbox?: number;
    pending_outbox?: number;
    failed_outbox?: number;
  };

  const totalAttendees = attendees.length;
  const childAttendees = childEventId
    ? attendees.filter((row) => row.original_event_id === childEventId).length
    : 0;

  let step10Violations = 0;
  let reserveOrderingViolations = 0;
  let avecPairingViolations = 0;
  let prevNr = 0;
  const nrById = new Map<string, number>();

  for (const row of attendees) {
    const nr = Number(row.attendee_nr);
    nrById.set(row.id, nr);
    if (nr <= 0 || nr % 10 !== 0) {
      step10Violations++;
    }
    if (nr <= prevNr) {
      reserveOrderingViolations++;
    }
    prevNr = nr;
  }

  for (const row of attendees) {
    if (!row.avec_for_id) continue;
    const primaryNr = nrById.get(row.avec_for_id);
    if (primaryNr === undefined || Number(row.attendee_nr) !== primaryNr + 10) {
      avecPairingViolations++;
    }
  }

  const maxAttendeeNr = attendees.length > 0 ? prevNr : 0;
  const counterConsistent = persistedCounter >= maxAttendeeNr;
  const oversubscribed = Boolean(childEventId && maxChild > 0 && childAttendees > maxChild);
  const invoiceOutboxTotal = Number(outboxStats.total_outbox ?? 0);
  const invoiceOutboxDispatched = Number(outboxStats.dispatched_outbox ?? 0);
  const invoiceOutboxPending = Number(outboxStats.pending_outbox ?? 0);
  const invoiceOutboxFailed = Number(outboxStats.failed_outbox ?? 0);
  const billingOutboxCountMismatch = expectBillingOutbox && invoiceOutboxTotal !== totalAttendees;
  const billingOutboxFailed = expectBillingOutbox && invoiceOutboxFailed > 0;
  const billingOutboxUndispatched =
    expectBillingOutbox &&
    expectBillingDispatched &&
    (invoiceOutboxDispatched !== totalAttendees || invoiceOutboxPending !== 0);

  const failures: string[] = [];
  if (fkErrors.length > 0) failures.push(`foreign_key_check returned ${fkErrors.length} errors`);
  if (duplicateEmails > 0) failures.push(`duplicate emails: ${duplicateEmails}`);
  if (duplicateAttendeeNrs > 0) failures.push(`duplicate attendee_nr: ${duplicateAttendeeNrs}`);
  if (step10Violations > 0) failures.push(`step-10 violations: ${step10Violations}`);
  if (reserveOrderingViolations > 0) {
    failures.push(`reserve ordering violations: ${reserveOrderingViolations}`);
  }
  if (avecPairingViolations > 0) failures.push(`avec pairing violations: ${avecPairingViolations}`);
  if (!counterConsistent) {
    failures.push(`counter (${persistedCounter}) < maxAttendeeNr (${maxAttendeeNr})`);
  }
  if (oversubscribed) {
    failures.push(`child event oversubscribed: ${childAttendees} > ${maxChild}`);
  }
  if (billingOutboxCountMismatch) {
    failures.push(
      `billing invoice outbox count (${invoiceOutboxTotal}) !== totalAttendees (${totalAttendees})`,
    );
  }
  if (billingOutboxFailed) {
    failures.push(`billing invoice outbox failed count: ${invoiceOutboxFailed}`);
  }
  if (billingOutboxUndispatched) {
    failures.push(
      `billing invoice outbox not fully dispatched: dispatched=${invoiceOutboxDispatched}, pending=${invoiceOutboxPending}, expected=${totalAttendees}`,
    );
  }

  return jsonResponse({
    ok: failures.length === 0,
    mode: BENCH_MODE,
    invariants: {
      fkErrorCount: fkErrors.length,
      totalAttendees,
      childAttendees,
      maxChild,
      oversubscribed,
      duplicateEmails,
      duplicateAttendeeNrs,
      step10Violations,
      reserveOrderingViolations,
      avecPairingViolations,
      persistedCounter,
      maxAttendeeNr,
      counterConsistent,
      expectBillingOutbox,
      expectBillingDispatched,
      billingOutboxOk:
        !billingOutboxCountMismatch && !billingOutboxFailed && !billingOutboxUndispatched,
      invoiceOutbox: {
        total: invoiceOutboxTotal,
        dispatched: invoiceOutboxDispatched,
        pending: invoiceOutboxPending,
        failed: invoiceOutboxFailed,
      },
    },
    outbox: {
      invoiceTotal: invoiceOutboxTotal,
      invoiceDispatched: invoiceOutboxDispatched,
      invoicePending: invoiceOutboxPending,
      invoiceFailed: invoiceOutboxFailed,
    },
    failures,
  });
}

export default {
  async fetch(request: Request, env: BenchEnv, ctx: ExecutionContext): Promise<Response> {
    const authError = await authorizeBenchRequest(request, env);
    if (authError) {
      return authError;
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/bench/health") {
      return jsonResponse({
        ok: true,
        mode: BENCH_MODE,
        association: env.ASSOCIATION_ID || "default",
        rateLimitBatchSupported: typeof consumeRateLimitsBatch === "function",
        hasRealQueueBinding: Boolean(env.JOBS),
      });
    }
    if (request.method === "POST" && url.pathname === "/bench/seed") {
      return handleSeed(request, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/populate") {
      return handlePopulate(request, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/register") {
      return handleRegister(request, env, ctx);
    }
    if (request.method === "POST" && url.pathname === "/bench/register-prod") {
      return handleRegisterProd(request, env, ctx);
    }
    if (request.method === "POST" && url.pathname === "/bench/cancel") {
      return handleCancel(request, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/query-plan") {
      return handleQueryPlan(url, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/index-toggle") {
      return handleIndexToggle(request, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/verify") {
      return handleVerify(url, env);
    }

    return jsonResponse({ ok: false, error: "Not Found" }, 404);
  },
};
