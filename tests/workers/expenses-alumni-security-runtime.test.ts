import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createAlumniUpdateToken,
  submitAlumniUpdate,
  verifyAlumniUpdateToken,
} from "@/features/alumni/service";
import { expenseSignatures } from "@/features/expenses/schema";
import {
  decideExpenseClaim,
  listExpenseClaimsForReviewAdminPage,
  signExpenseClaim,
  submitExpenseClaim,
  unsignExpenseClaim,
} from "@/features/expenses/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { sha256Hex } from "@/platform/security/encoding";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

interface B2RequestRecord {
  method: string;
  url: string;
  contentType: string | null;
  body: Uint8Array | null;
}

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function withB2Stub<T>(
  options: { failPut?: boolean },
  run: (requests: B2RequestRecord[]) => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  const requests: B2RequestRecord[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request =
      input instanceof Request
        ? input
        : new Request(input instanceof URL ? input.toString() : String(input), init);
    if (new URL(request.url).hostname === "s3.eu-central-003.backblazeb2.com") {
      const body =
        request.method === "PUT" ? new Uint8Array(await request.clone().arrayBuffer()) : null;
      requests.push({
        method: request.method,
        url: request.url,
        contentType: request.headers.get("content-type"),
        body,
      });
      if (request.method === "GET" && request.url.endsWith(".png")) {
        return new Response(TINY_PNG.slice(), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      if (request.method === "PUT" && options.failPut) {
        return new Response("upload failed", { status: 400 });
      }
      return new Response(null, { status: 200, headers: { etag: '"test-etag"' } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    return await run(requests);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function b2Env(): PlatformEnv {
  return {
    ...testEnv,
    B2_ACCESS_KEY_ID: "test-key-id",
    B2_SECRET_ACCESS_KEY: "test-secret-key",
  };
}

describe("Expense guards, signed PDF storage, and alumni token hashing", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const now = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('audit_expense_submitter', 'Expense Submitter', 'audit-submitter@example.org', 1, 1, 0, ?, ?)`,
      ).bind(now, now),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('audit_expense_reviewer', 'Expense Reviewer', 'audit-reviewer@example.org', 1, 1, 0, ?, ?)`,
      ).bind(now, now),
    ]);
  });

  it("forbids self-approval and self-signing while still allowing rejecting your own claim", async () => {
    const submitted = await submitExpenseClaim(testEnv, "audit_expense_submitter", {
      recipientName: "Submitter",
      description: "Self review guard",
      amountCents: 1500,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    const decisionDate = new Date().toISOString().slice(0, 10);
    expect(
      await decideExpenseClaim(testEnv, submitted.claimId, "audit_expense_submitter", {
        decision: "approved",
        decisionDate,
        decisionNote: "",
      }),
    ).toEqual({ ok: false, code: "self_approval_forbidden" });
    expect(
      await decideExpenseClaim(testEnv, submitted.claimId, "audit_expense_submitter", {
        decision: "rejected",
        decisionDate,
        decisionNote: "Withdrawn",
      }),
    ).toEqual({ ok: true });

    const second = await submitExpenseClaim(testEnv, "audit_expense_submitter", {
      recipientName: "Submitter",
      description: "Self sign guard",
      amountCents: 1700,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(
      await decideExpenseClaim(testEnv, second.claimId, "audit_expense_reviewer", {
        decision: "approved",
        decisionDate,
        decisionNote: "",
      }),
    ).toEqual({ ok: true });
    expect(await signExpenseClaim(testEnv, second.claimId, "audit_expense_submitter")).toEqual({
      ok: false,
      code: "self_sign_forbidden",
    });
  });

  it("does not mark a claim signed when the PDF upload fails, then stores and deletes the signed PDF", async () => {
    const submitted = await submitExpenseClaim(testEnv, "audit_expense_submitter", {
      recipientName: "Submitter",
      description: "Signed PDF storage",
      amountCents: 2100,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;
    expect(
      await decideExpenseClaim(testEnv, submitted.claimId, "audit_expense_reviewer", {
        decision: "approved",
        decisionDate: new Date().toISOString().slice(0, 10),
        decisionNote: "",
      }),
    ).toEqual({ ok: true });

    const db = createDb(testEnv.DB);
    const sigNow = new Date();
    await db
      .insert(expenseSignatures)
      .values({
        id: "audit_active_sig",
        name: "Audit Active Signature",
        storageKey: "expenses/signatures/2026/audit-sig.png",
        scale: 100,
        isActive: true,
        createdById: "audit_expense_reviewer",
        createdAt: sigNow,
        updatedAt: sigNow,
      })
      .onConflictDoNothing();

    const failed = await withB2Stub({ failPut: true }, () =>
      signExpenseClaim(b2Env(), submitted.claimId, "audit_expense_reviewer"),
    );
    expect(failed).toEqual({ ok: false, code: "pdf_upload_failed" });
    const afterFailure = await testEnv.DB.prepare(
      "SELECT signed_by_id, treasurer_signature_date, pdf_storage_key FROM expense_claims WHERE id = ?",
    )
      .bind(submitted.claimId)
      .first<{
        signed_by_id: string | null;
        treasurer_signature_date: number | null;
        pdf_storage_key: string | null;
      }>();
    expect(afterFailure).toEqual({
      signed_by_id: null,
      treasurer_signature_date: null,
      pdf_storage_key: null,
    });

    const success = await withB2Stub({}, async (requests) => {
      const result = await signExpenseClaim(b2Env(), submitted.claimId, "audit_expense_reviewer");
      return { result, requests };
    });
    expect(success.result.ok).toBe(true);
    if (!success.result.ok) return;
    const signedResult = success.result;
    const put = success.requests.find((entry) => entry.method === "PUT");
    expect(put?.contentType).toBe("application/pdf");
    expect(Array.from(put?.body?.slice(0, 5) ?? [])).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const pdf = await PDFDocument.load(signedResult.pdfBytes);
    expect(pdf.getPageCount()).toBe(1);

    const signedRow = await testEnv.DB.prepare(
      "SELECT signed_by_id, treasurer_signature_date, pdf_storage_key FROM expense_claims WHERE id = ?",
    )
      .bind(submitted.claimId)
      .first<{
        signed_by_id: string | null;
        treasurer_signature_date: number | null;
        pdf_storage_key: string | null;
      }>();
    expect(signedRow?.signed_by_id).toBe("audit_expense_reviewer");
    expect(signedRow?.treasurer_signature_date).not.toBeNull();
    expect(signedRow?.pdf_storage_key).toBe(signedResult.pdfStorageKey);

    const deleted = await withB2Stub({}, async (requests) => {
      const result = await unsignExpenseClaim(b2Env(), submitted.claimId);
      return { result, requests };
    });
    expect(deleted.result).toEqual({ ok: true });
    expect(
      deleted.requests.some(
        (entry) =>
          entry.method === "DELETE" &&
          entry.url.includes(encodeURIComponent(signedResult.pdfStorageKey).replace(/%2F/g, "/")),
      ),
    ).toBe(true);
    const unsignedRow = await testEnv.DB.prepare(
      "SELECT signed_by_id, treasurer_signature_date, pdf_storage_key FROM expense_claims WHERE id = ?",
    )
      .bind(submitted.claimId)
      .first<{
        signed_by_id: string | null;
        treasurer_signature_date: number | null;
        pdf_storage_key: string | null;
      }>();
    expect(unsignedRow).toEqual({
      signed_by_id: null,
      treasurer_signature_date: null,
      pdf_storage_key: null,
    });
  });

  it("keeps expense claims when their submitter is deleted", async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('audit_expense_deleted_user', 'Soon Deleted', 'audit-deleted@example.org', 1, 1, 0, ?, ?)`,
      ).bind(Date.now(), Date.now()),
    ]);
    const submitted = await submitExpenseClaim(testEnv, "audit_expense_deleted_user", {
      recipientName: "Deleted Submitter",
      description: "Survives user deletion",
      amountCents: 900,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    const db = createDb(testEnv.DB);
    await db.delete(user).where(eq(user.id, "audit_expense_deleted_user"));

    const row = await testEnv.DB.prepare(
      "SELECT id, submitted_by_id FROM expense_claims WHERE id = ?",
    )
      .bind(submitted.claimId)
      .first<{ id: string; submitted_by_id: string | null }>();
    expect(row).toEqual({ id: submitted.claimId, submitted_by_id: null });

    const listed = await listExpenseClaimsForReviewAdminPage(testEnv, { pageSize: 100 });
    const item = listed.items.find((entry) => entry.id === submitted.claimId);
    expect(item).toBeDefined();
    expect(item?.submitterName).toBeNull();
  });

  it("returns a typed duplicate conflict for concurrent receipt keys", async () => {
    const storageKey = "expenses/receipts/2026/audit-race-receipt.pdf";
    const results = await Promise.all([
      submitExpenseClaim(
        testEnv,
        "audit_expense_submitter",
        {
          recipientName: "Race One",
          description: "Receipt race one",
          amountCents: 1000,
          paymentMethod: "cash",
          bankAccount: "",
        },
        [{ storageKey, sizeBytes: 1024 }],
      ),
      submitExpenseClaim(
        testEnv,
        "audit_expense_submitter",
        {
          recipientName: "Race Two",
          description: "Receipt race two",
          amountCents: 1000,
          paymentMethod: "cash",
          bankAccount: "",
        },
        [{ storageKey, sizeBytes: 1024 }],
      ),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, code: "duplicate_receipt_key" },
    ]);
    const row = await testEnv.DB.prepare(
      "SELECT count(*) AS total FROM expense_receipts WHERE storage_key = ?",
    )
      .bind(storageKey)
      .first<{ total: number }>();
    expect(row?.total).toBe(1);
  });

  it("stores only SHA-256 hashes for alumni update tokens", async () => {
    const issued = await createAlumniUpdateToken(testEnv, "Hash.Alum@Example.com");
    expect(issued).not.toBeNull();
    if (!issued) return;
    const expectedHash = await sha256Hex(issued.token);
    const stored = await testEnv.DB.prepare(
      "SELECT token FROM alumni_update_tokens WHERE email = ?",
    )
      .bind("hash.alum@example.com")
      .first<{ token: string }>();
    expect(stored?.token).toBe(expectedHash);
    expect(stored?.token).not.toBe(issued.token);

    const verified = await verifyAlumniUpdateToken(testEnv, issued.token);
    expect(verified?.email).toBe("hash.alum@example.com");

    const updated = await submitAlumniUpdate(testEnv, issued.token, {
      fullName: "Hash Alum",
      payload: { city: "Åbo" },
    });
    expect(updated.ok).toBe(true);
    expect(await verifyAlumniUpdateToken(testEnv, issued.token)).toBeNull();

    await testEnv.DB.prepare(
      "INSERT INTO alumni_update_tokens (id, token, email, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(
        "legacy-plaintext-token",
        "legacy-plaintext",
        "legacy@example.com",
        Date.now() + 60_000,
        Date.now(),
      )
      .run();
    expect(await verifyAlumniUpdateToken(testEnv, "legacy-plaintext")).toBeNull();
  });
});
