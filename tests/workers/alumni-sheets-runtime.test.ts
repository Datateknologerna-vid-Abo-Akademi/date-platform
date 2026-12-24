import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildAlumniCreateRow, generateAlumniReferenceNumber } from "@/features/alumni/mapping";
import {
  addAlumniRecipient,
  createAlumniUpdateToken,
  submitAlumniForm,
  submitAlumniUpdate,
} from "@/features/alumni/service";
import {
  generateFinnishReferenceNumber,
  isValidFinnishReferenceNumber,
} from "@/features/billing/reference";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch, handleScheduledEvent } from "@/platform/jobs/consumer";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const SHEET_ID = "alumni-test-sheet";
const HEADERS = [
  "id",
  "firstname",
  "lastname",
  "address",
  "zip",
  "city",
  "country",
  "employer",
  "work_title",
  "phone_number",
  "email",
  "tfif_membership",
  "alumni_newsletter_consent",
  "year_of_admission",
  "creation_date",
  "update_date",
  "paid_status",
  "reference",
];

type SheetCellValue = string | number | boolean | null;
type SheetBook = Record<string, SheetCellValue[][]>;

let sheets: SheetBook = {};
let alumniSettings = "";
let restoreFetch: (() => void) | undefined;
let fetchMock: ReturnType<typeof vi.fn> | undefined;

function resetSheets(initial?: SheetBook) {
  sheets = {
    members: [HEADERS],
    audit_log: [],
    ...(initial ?? {}),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function columnLetterToNumber(letters: string): number {
  let value = 0;
  for (const char of letters) {
    value = value * 26 + (char.charCodeAt(0) - 64);
  }
  return value;
}

function parseWorksheet(range: string): string {
  const start = range.indexOf("'");
  const end = range.indexOf("'!", start + 1);
  return range.slice(start + 1, end);
}

function stubGoogleFetch() {
  const original = globalThis.fetch;
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      expect(String(init?.body)).toContain(
        "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer",
      );
      return jsonResponse({ access_token: "test-access-token", expires_in: 3600 });
    }
    if (url.hostname !== "sheets.googleapis.com") {
      return jsonResponse({ error: "unexpected host" }, 500);
    }
    const decodedPath = decodeURIComponent(url.pathname);
    expect(url.pathname).toContain(encodeURIComponent(SHEET_ID));
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-access-token");

    if (decodedPath.includes(":append")) {
      const range = decodedPath.slice(decodedPath.indexOf("/values/") + 8);
      const worksheet = parseWorksheet(range);
      const body = JSON.parse(String(init?.body)) as { values?: SheetCellValue[][] };
      const rows = sheets[worksheet] ?? [];
      for (const row of body.values ?? []) rows.push(row);
      sheets[worksheet] = rows;
      return jsonResponse({ updates: { updatedRows: body.values?.length ?? 0 } });
    }

    if (decodedPath.includes(":batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        data: Array<{ range: string; values: SheetCellValue[][] }>;
      };
      for (const entry of body.data) {
        const match = /^'(.+)'!([A-Z]+)(\d+)$/.exec(entry.range);
        if (!match) return jsonResponse({ error: "bad range" }, 400);
        const worksheet = match[1] ?? "";
        const column = columnLetterToNumber(match[2] ?? "A");
        const rowIndex = Number.parseInt(match[3] ?? "1", 10) - 1;
        const rows = sheets[worksheet] ?? [];
        while (rows.length <= rowIndex) rows.push([]);
        const row = rows[rowIndex] ?? [];
        while (row.length < column) row.push("");
        row[column - 1] = entry.values[0]?.[0] ?? "";
        rows[rowIndex] = row;
        sheets[worksheet] = rows;
      }
      return jsonResponse({ totalUpdatedCells: body.data.length });
    }

    if (init?.method === "GET" || init?.method === undefined) {
      const range = decodedPath.slice(decodedPath.indexOf("/values/") + 8);
      const worksheet = parseWorksheet(range);
      return jsonResponse({ values: sheets[worksheet] ?? [] });
    }

    return jsonResponse({ error: "unsupported request" }, 400);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
  };
  return fetchMock;
}

interface CapturedEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

function makeEnv(settings = alumniSettings): {
  env: PlatformEnv;
  jobs: unknown[];
  emails: CapturedEmail[];
} {
  const jobs: unknown[] = [];
  const emails: CapturedEmail[] = [];
  const testEnvWithSheets = {
    ...testEnv,
    ALUMNI_SETTINGS: settings,
    EMAIL_API_KEY: undefined,
    EMAIL_FROM: "DaTe <no-reply@example.org>",
    EMAIL: {
      send: async (mail: CapturedEmail) => {
        emails.push(mail);
        return { messageId: `alumni-email-${emails.length}` };
      },
    },
    JOBS: {
      send: async (job: unknown) => {
        jobs.push(job);
      },
    },
  } as unknown as PlatformEnv;
  return { env: testEnvWithSheets, jobs, emails };
}

async function runQueueMessage(
  messageEnv: PlatformEnv,
  body: unknown,
): Promise<{ ack: ReturnType<typeof vi.fn>; retry: ReturnType<typeof vi.fn> }> {
  const ack = vi.fn();
  const retry = vi.fn();
  await handleQueueBatch(
    {
      queue: "date-platform-date-jobs",
      messages: [{ id: `alumni-msg-${crypto.randomUUID()}`, body, ack, retry }],
    } as unknown as MessageBatch<unknown>,
    messageEnv,
    {} as ExecutionContext,
  );
  return { ack, retry };
}

async function clearAlumniTables() {
  await testEnv.DB.batch([
    testEnv.DB.prepare("DELETE FROM alumni_submissions"),
    testEnv.DB.prepare("DELETE FROM alumni_update_tokens"),
    testEnv.DB.prepare("DELETE FROM alumni_email_recipients"),
    testEnv.DB.prepare("DELETE FROM alumni_sync_state"),
  ]);
}

async function exportPrivateKeyPem(): Promise<string> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", keyPair.privateKey);
  const binary = String.fromCharCode(...new Uint8Array(pkcs8));
  const base64 = btoa(binary);
  const lines = base64.match(/.{1,64}/g)?.join("\n") ?? base64;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

describe("Alumni Google Sheets delivery and recovery", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const privateKey = await exportPrivateKeyPem();
    alumniSettings = JSON.stringify({
      auth: {
        client_email: "alumni-bot@example.iam.gserviceaccount.com",
        private_key: privateKey,
      },
      sheet: SHEET_ID,
    });
  });

  afterEach(() => {
    restoreFetch?.();
    restoreFetch = undefined;
    vi.restoreAllMocks();
  });

  it("appends a CREATE row with a Finnish reference, writes the audit log, sends notifications, and is idempotent on retry", async () => {
    await clearAlumniTables();
    resetSheets();
    stubGoogleFetch();
    const { env: syncEnv, jobs } = makeEnv();
    await addAlumniRecipient(syncEnv, "board@example.com");

    const submitted = await submitAlumniForm(syncEnv, {
      email: "Ada@Example.com",
      fullName: "Ada Lovelace",
      graduationYear: 2022,
      operation: "CREATE",
      payload: {
        firstName: "Ada",
        lastName: "Lovelace",
        email: "Ada@Example.com",
        phoneNumber: "+35840123",
        address: "Arken",
        zip: "20500",
        city: "Åbo",
        country: "Finland",
        yearOfAdmission: 2022,
        employer: "Cloudflare",
        workTitle: "Engineer",
        tfifMembership: "ja",
        alumniNewsletterConsent: true,
      },
    });
    expect(submitted.ok).toBe(true);
    const syncJob = jobs.shift();
    expect(syncJob).toMatchObject({ type: "alumni.sync_sheet" });

    const { ack, retry } = await runQueueMessage(syncEnv, syncJob);
    expect(ack).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();

    expect(sheets.members).toHaveLength(2);
    const row = sheets.members?.[1] ?? [];
    expect(row).toHaveLength(18);
    expect(row[0]).toBe(1);
    expect(row[1]).toBe("Ada");
    expect(row[2]).toBe("Lovelace");
    expect(row[10]).toBe("ada@example.com");
    expect(row[11]).toBe("ja");
    expect(row[12]).toBe(true);
    expect(row[14]).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    expect(isValidFinnishReferenceNumber(String(row[17] ?? ""))).toBe(true);
    expect(sheets.audit_log).toHaveLength(1);
    expect(sheets.audit_log?.[0]?.[0]).toBe("CREATE");

    const emailJobs = jobs.filter(
      (job): job is { type: string; to: string; subject: string; textBody: string } =>
        typeof job === "object" && job !== null && "type" in job && job.type === "email.send",
    );
    expect(emailJobs).toHaveLength(2);
    const welcome = emailJobs.find((job) => job.to === "ada@example.com");
    expect(welcome?.subject).toContain("Betalningsinstruktioner");
    expect(welcome?.textBody).toContain(String(row[17]));
    expect(emailJobs.some((job) => job.to === "board@example.com")).toBe(true);

    const saved = await testEnv.DB.prepare("SELECT synced_at FROM alumni_submissions WHERE id = ?")
      .bind(submitted.id)
      .first<{ synced_at: number | null }>();
    expect(saved?.synced_at).not.toBeNull();

    // A redelivered job is a no-op and does not append a duplicate row.
    const fetchesBeforeRetry = fetchMock?.mock.calls.length ?? 0;
    const retried = await runQueueMessage(syncEnv, syncJob);
    expect(retried.ack).toHaveBeenCalledOnce();
    expect(fetchMock?.mock.calls.length).toBe(fetchesBeforeRetry);
    expect(sheets.members).toHaveLength(2);

    // A second signup for an existing email is rejected immediately as already_registered.
    jobs.length = 0;
    const duplicate = await submitAlumniForm(syncEnv, {
      email: "ada@example.com",
      fullName: "Ada Duplicate",
      operation: "CREATE",
      payload: { firstName: "Ada", lastName: "Duplicate" },
    });
    expect(duplicate).toEqual({ ok: false, code: "already_registered" });
    expect(jobs).toHaveLength(0);

    // Even when D1 has no prior row, an email already present in the Google Sheets directory
    // is rejected immediately when ALUMNI_SETTINGS is configured.
    await testEnv.DB.prepare("DELETE FROM alumni_submissions").run();
    const sheetDuplicate = await submitAlumniForm(syncEnv, {
      email: "ada@example.com",
      fullName: "Ada Sheet Duplicate",
      operation: "CREATE",
      payload: { firstName: "Ada", lastName: "Sheet Duplicate" },
    });
    expect(sheetDuplicate).toEqual({ ok: false, code: "already_registered" });
    expect(jobs).toHaveLength(0);

    // Even if a duplicate row somehow reaches the sync queue, the worker marks it synced
    // without appending another sheet row or sending duplicate emails.
    const raceRowId = "alumni_race_dup";
    await testEnv.DB.prepare(
      `INSERT INTO alumni_submissions (id, email, full_name, operation, payload_json, created_at)
       VALUES (?, ?, ?, 'CREATE', ?, ?)`,
    )
      .bind(
        raceRowId,
        "ada@example.com",
        "Ada Duplicate",
        JSON.stringify({ firstName: "Ada", lastName: "Duplicate" }),
        Date.now(),
      )
      .run();
    await runQueueMessage(syncEnv, { type: "alumni.sync_sheet", alumniRecordId: raceRowId });
    expect(sheets.members).toHaveLength(2);
    expect(jobs).toHaveLength(0);
  });

  it("updates only provided member cells, writes the audit log, and skips unknown emails", async () => {
    await clearAlumniTables();
    const baseRow = buildAlumniCreateRow({
      memberId: 1,
      email: "ada@example.com",
      fullName: "Ada Lovelace",
      graduationYear: 2022,
      payload: {
        firstName: "Ada",
        lastName: "Lovelace",
        city: "Åbo",
        newsletter: true,
        alumniNewsletterConsent: true,
      },
      reference: "240000001",
      createdAt: new Date("2026-12-01T10:00:00Z"),
    }).map((cell) => (cell === null ? "" : cell));
    resetSheets({ members: [HEADERS, baseRow], audit_log: [] });
    stubGoogleFetch();
    const { env: syncEnv, jobs } = makeEnv();

    const token = await createAlumniUpdateToken(syncEnv, "ada@example.com");
    if (!token) throw new Error("Expected update token");
    const updated = await submitAlumniUpdate(syncEnv, token.token, {
      fullName: "Ada Lovelace",
      graduationYear: 2022,
      payload: { city: "Helsinki", alumniNewsletterConsent: false },
    });
    expect(updated.ok).toBe(true);
    const syncJob = jobs.shift();

    const { ack } = await runQueueMessage(syncEnv, syncJob);
    expect(ack).toHaveBeenCalledOnce();
    const row = sheets.members?.[1] ?? [];
    expect(row[1]).toBe("Ada");
    expect(row[5]).toBe("Helsinki");
    expect(row[10]).toBe("ada@example.com");
    expect(row[12]).toBe(false);
    expect(row[14]).toBe("01.12.2026");
    expect(row[15]).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    expect(sheets.audit_log?.at(-1)?.[0]).toBe("UPDATE");
    expect(jobs).toHaveLength(0);

    const missingToken = await createAlumniUpdateToken(syncEnv, "missing@example.com");
    if (!missingToken) throw new Error("Expected update token");
    const missing = await submitAlumniUpdate(syncEnv, missingToken.token, {
      fullName: "Missing Member",
      payload: { city: "Turku" },
    });
    expect(missing.ok).toBe(true);
    await runQueueMessage(syncEnv, jobs.shift());
    const missingRow = await testEnv.DB.prepare(
      "SELECT synced_at FROM alumni_submissions WHERE id = ?",
    )
      .bind(missing.id)
      .first<{ synced_at: number | null }>();
    expect(missingRow?.synced_at).not.toBeNull();
  });

  it("only emails an update link when the address exists in the members sheet", async () => {
    await clearAlumniTables();
    const baseRow = buildAlumniCreateRow({
      memberId: 1,
      email: "ada@example.com",
      fullName: "Ada Lovelace",
      graduationYear: 2022,
      payload: { firstName: "Ada", lastName: "Lovelace" },
      reference: "240000001",
      createdAt: new Date("2026-12-01T10:00:00Z"),
    }).map((cell) => (cell === null ? "" : cell));
    resetSheets({ members: [HEADERS, baseRow], audit_log: [] });
    stubGoogleFetch();
    const { env: syncEnv, jobs, emails } = makeEnv();

    const known = await runQueueMessage(syncEnv, {
      type: "alumni.send_update_token",
      token: "token-known",
      email: "ada@example.com",
      locale: "sv",
    });
    expect(known.ack).toHaveBeenCalledOnce();
    expect(jobs).toHaveLength(0);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      to: "ada@example.com",
    });
    expect(emails[0]?.text).toContain("/alumni/update/token-known");

    emails.length = 0;
    const unknown = await runQueueMessage(syncEnv, {
      type: "alumni.send_update_token",
      token: "token-unknown",
      email: "nobody@example.com",
      locale: "sv",
    });
    expect(unknown.ack).toHaveBeenCalledOnce();
    expect(jobs).toHaveLength(0);
    expect(emails).toHaveLength(0);
  });

  it("recovers unsynced submissions through the cron handler", async () => {
    await clearAlumniTables();
    stubGoogleFetch();
    const { env: syncEnv, jobs } = makeEnv();
    const pending = await submitAlumniForm(syncEnv, {
      email: "pending@example.com",
      fullName: "Pending Alum",
      operation: "CREATE",
      payload: { firstName: "Pending", lastName: "Alum" },
    });
    const synced = await submitAlumniForm(syncEnv, {
      email: "synced@example.com",
      fullName: "Synced Alum",
      operation: "CREATE",
      payload: { firstName: "Synced", lastName: "Alum" },
    });
    await testEnv.DB.prepare("UPDATE alumni_submissions SET synced_at = ? WHERE id = ?")
      .bind(Date.now(), synced.id)
      .run();
    jobs.length = 0;

    await handleScheduledEvent(
      {
        cron: "0 3 * * *",
        scheduledTime: Date.now(),
        noRetry: () => {},
      } as unknown as ScheduledController,
      syncEnv,
      {} as ExecutionContext,
    );

    const queued = jobs.filter(
      (job): job is { type: string; alumniRecordId: string } =>
        typeof job === "object" &&
        job !== null &&
        "type" in job &&
        job.type === "alumni.sync_sheet",
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.alumniRecordId).toBe(pending.id);
    expect(generateAlumniReferenceNumber()).toMatch(/^\d+$/);
  });

  it("retries without duplicating the member row, audit entry, or emails after a partial failure", async () => {
    await clearAlumniTables();
    resetSheets();
    stubGoogleFetch();
    const { env: syncEnv, jobs } = makeEnv();
    await addAlumniRecipient(syncEnv, "board@example.com");

    const submitted = await submitAlumniForm(syncEnv, {
      email: "retry@example.com",
      fullName: "Retry Alum",
      operation: "CREATE",
      payload: { firstName: "Retry", lastName: "Alum", city: "Åbo" },
    });
    expect(submitted.ok).toBe(true);
    const syncJob = jobs.shift();

    const baseFetch = globalThis.fetch;
    let failedAuditOnce = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (
        !failedAuditOnce &&
        url.hostname === "sheets.googleapis.com" &&
        decodeURIComponent(url.pathname).includes("'audit_log'") &&
        decodeURIComponent(url.pathname).includes(":append")
      ) {
        failedAuditOnce = true;
        return jsonResponse({ error: "temporary audit failure" }, 500);
      }
      return baseFetch(input, init);
    }) as typeof fetch;
    try {
      const first = await runQueueMessage(syncEnv, syncJob);
      expect(first.retry).toHaveBeenCalledOnce();
      expect(first.ack).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = baseFetch;
    }
    expect(failedAuditOnce).toBe(true);
    expect(sheets.members).toHaveLength(2);
    expect(sheets.audit_log).toHaveLength(0);
    expect(jobs).toHaveLength(0);

    const mid = await testEnv.DB.prepare(
      "SELECT audit_logged_at, notified_at, synced_at FROM alumni_submissions WHERE id = ?",
    )
      .bind(submitted.id)
      .first<{
        audit_logged_at: number | null;
        notified_at: number | null;
        synced_at: number | null;
      }>();
    expect(mid?.audit_logged_at).toBeNull();
    expect(mid?.notified_at).toBeNull();
    expect(mid?.synced_at).toBeNull();

    jobs.length = 0;
    const retried = await runQueueMessage(syncEnv, syncJob);
    expect(retried.ack).toHaveBeenCalledOnce();
    expect(retried.retry).not.toHaveBeenCalled();
    expect(sheets.members).toHaveLength(2);
    expect(sheets.audit_log).toHaveLength(1);
    expect(jobs).toHaveLength(2);

    const finished = await testEnv.DB.prepare(
      "SELECT audit_logged_at, notified_at, synced_at FROM alumni_submissions WHERE id = ?",
    )
      .bind(submitted.id)
      .first<{
        audit_logged_at: number | null;
        notified_at: number | null;
        synced_at: number | null;
      }>();
    expect(finished?.audit_logged_at).not.toBeNull();
    expect(finished?.notified_at).not.toBeNull();
    expect(finished?.synced_at).not.toBeNull();

    const lease = await testEnv.DB.prepare(
      "SELECT lease_owner, lease_expires_at FROM alumni_sync_state WHERE id = 'sheet'",
    ).first<{ lease_owner: string | null; lease_expires_at: number | null }>();
    expect(lease?.lease_owner).toBeNull();
    expect(lease?.lease_expires_at).toBeNull();
  });

  it("returns a retryable status while another worker holds the sync lease and recovers after expiry", async () => {
    await clearAlumniTables();
    resetSheets();
    stubGoogleFetch();
    const { env: syncEnv, jobs } = makeEnv();
    const submitted = await submitAlumniForm(syncEnv, {
      email: "leased@example.com",
      fullName: "Leased Alum",
      operation: "CREATE",
      payload: { firstName: "Leased", lastName: "Alum" },
    });
    expect(submitted.ok).toBe(true);
    const syncJob = jobs.shift();

    await testEnv.DB.prepare(
      "INSERT INTO alumni_sync_state (id, lease_owner, lease_expires_at, updated_at) VALUES ('sheet', 'other-worker', ?, ?)",
    )
      .bind(Date.now() + 60_000, Date.now())
      .run();

    const fetchesBefore = fetchMock?.mock.calls.length ?? 0;
    const busy = await runQueueMessage(syncEnv, syncJob);
    expect(busy.retry).toHaveBeenCalledOnce();
    expect(busy.ack).not.toHaveBeenCalled();
    expect(fetchMock?.mock.calls.length ?? 0).toBe(fetchesBefore);
    expect(sheets.members).toHaveLength(1);

    await testEnv.DB.prepare("UPDATE alumni_sync_state SET lease_expires_at = ? WHERE id = 'sheet'")
      .bind(Date.now() - 1_000)
      .run();
    const recovered = await runQueueMessage(syncEnv, syncJob);
    expect(recovered.ack).toHaveBeenCalledOnce();
    expect(sheets.members).toHaveLength(2);
  });

  it("retries reference generation when candidates collide with sheet rows or pending submissions", async () => {
    await clearAlumniTables();
    const sheetReference = generateFinnishReferenceNumber("24000000");
    const pendingReference = generateFinnishReferenceNumber("24012345");
    const expectedReference = generateFinnishReferenceNumber("24054321");
    const existingRow = buildAlumniCreateRow({
      memberId: 1,
      email: "existing@example.com",
      fullName: "Existing Alum",
      graduationYear: 2020,
      payload: { firstName: "Existing", lastName: "Alum" },
      reference: sheetReference,
      createdAt: new Date("2026-12-01T10:00:00Z"),
    }).map((cell) => (cell === null ? "" : cell));
    resetSheets({ members: [HEADERS, existingRow], audit_log: [] });
    stubGoogleFetch();
    const { env: syncEnv, jobs } = makeEnv();
    await testEnv.DB.prepare(
      "INSERT INTO alumni_submissions (id, email, full_name, operation, payload_json, sheet_reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(
        "pending-reference-row",
        "pending-ref@example.com",
        "Pending Ref",
        "CREATE",
        "{}",
        pendingReference,
        Date.now(),
      )
      .run();
    const submitted = await submitAlumniForm(syncEnv, {
      email: "collision@example.com",
      fullName: "Collision Alum",
      operation: "CREATE",
      payload: { firstName: "Collision", lastName: "Alum" },
    });
    expect(submitted.ok).toBe(true);
    const syncJob = jobs.shift();

    const randomValues = [0, 12345, 54321];
    let randomIndex = 0;
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      if (array instanceof Uint32Array && array.length === 1) {
        const value = randomValues[Math.min(randomIndex, randomValues.length - 1)] ?? 0;
        randomIndex += 1;
        array[0] = value;
        return array;
      }
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(7);
      return array;
    });
    try {
      const { ack } = await runQueueMessage(syncEnv, syncJob);
      expect(ack).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }
    expect(sheets.members).toHaveLength(3);
    expect(sheets.members?.[2]?.[17]).toBe(expectedReference);
    const row = await testEnv.DB.prepare(
      "SELECT sheet_reference FROM alumni_submissions WHERE id = ?",
    )
      .bind(submitted.id)
      .first<{ sheet_reference: string | null }>();
    expect(row?.sheet_reference).toBe(expectedReference);
  });
});
