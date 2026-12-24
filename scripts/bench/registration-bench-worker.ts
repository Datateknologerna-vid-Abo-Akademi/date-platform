import { eq, getTableName } from "drizzle-orm";
import { EventRegistrationRoom } from "@/features/events/room.do";
import { eventAttendees, events } from "@/features/events/schema";
import {
  buildManagementExpiry,
  cancelManagedRegistration,
  signSignupManagementToken,
} from "@/features/events/service";
import { registerEventSignup } from "@/features/events/services/registration";
import type { EventRegistrationInput } from "@/features/events/validation";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { jobOutbox } from "@/platform/jobs/schema";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";

export { EventRegistrationRoom };

interface BenchEnv extends PlatformEnv {
  BENCH_TOKEN?: string;
}

const roomProto = EventRegistrationRoom.prototype as unknown as Record<string, unknown>;
const BENCH_MODE: "do-d1" | "pure-d1" =
  typeof roomProto.reserveSlot === "function" ? "do-d1" : "pure-d1";

const EVENTS_TABLE = getTableName(events);
const ATTENDEES_TABLE = getTableName(eventAttendees);
const OUTBOX_TABLE = getTableName(jobOutbox);

const EV = {
  id: events.id.name,
  attendeeNrCounter: events.attendeeNrCounter.name,
} as const;

const ATT = {
  id: eventAttendees.id.name,
  eventId: eventAttendees.eventId.name,
  originalEventId: eventAttendees.originalEventId.name,
  email: eventAttendees.email.name,
  attendeeNr: eventAttendees.attendeeNr.name,
  avecForId: eventAttendees.avecForId.name,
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

function createBenchPlatformEnv(env: BenchEnv): PlatformEnv {
  const quietJobs = env.JOBS ?? ({ send: async () => undefined } as unknown as PlatformEnv["JOBS"]);
  return {
    ...env,
    ASSOCIATION_ID: env.ASSOCIATION_ID || "default",
    ENABLE_LANGUAGE_FEATURES: env.ENABLE_LANGUAGE_FEATURES || "true",
    PUBLIC_SITE_URL: env.PUBLIC_SITE_URL || "https://bench.example.invalid",
    SIGNING_SECRET: env.SIGNING_SECRET || "bench-ephemeral-signing-secret",
    JOBS: quietJobs,
  };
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
      env.DB.prepare(`DELETE FROM ${ATTENDEES_TABLE} WHERE ${ATT.eventId} LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${OUTBOX_TABLE}`),
      env.DB.prepare(`DELETE FROM ${EVENTS_TABLE} WHERE ${EV.id} LIKE 'bench_%'`),
    ]);
  }

  const db = createDb(env.DB);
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

  await db.batch([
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
  ]);

  return jsonResponse({
    ok: true,
    mode: BENCH_MODE,
    runId,
    standalone,
    parent,
    child,
    limits: { standaloneMax, parentMax, childMax },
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
    const platformEnv = createBenchPlatformEnv(env);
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
    const platformEnv = createBenchPlatformEnv(env);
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
      invoiceOutbox: {
        total: Number(outboxStats.total_outbox ?? 0),
        dispatched: Number(outboxStats.dispatched_outbox ?? 0),
        pending: Number(outboxStats.pending_outbox ?? 0),
        failed: Number(outboxStats.failed_outbox ?? 0),
      },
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
      });
    }
    if (request.method === "POST" && url.pathname === "/bench/seed") {
      return handleSeed(request, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/register") {
      return handleRegister(request, env, ctx);
    }
    if (request.method === "POST" && url.pathname === "/bench/cancel") {
      return handleCancel(request, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/verify") {
      return handleVerify(url, env);
    }

    return jsonResponse({ ok: false, error: "Not Found" }, 404);
  },
};
