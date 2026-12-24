import { applyD1Migrations, env } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { PDFDocument } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import { expenseSignatures } from "@/features/expenses/schema";
import {
  decideExpenseClaim,
  getExpenseClaimWithReceipts,
  renderExpenseClaimPdfForClaim,
  signExpenseClaim,
  submitExpenseClaim,
} from "@/features/expenses/service";
import { createAuth } from "@/platform/auth";
import { account, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

function extractCookieHeader(res: Response): string {
  const raw = res.headers.get("set-cookie") ?? "";
  return raw
    .split(",")
    .map((part) => part.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

async function makeSampleReceiptPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]);
  return doc.save();
}

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function withB2UploadStub<T>(run: () => Promise<T>): Promise<T> {
  const samplePdf = await makeSampleReceiptPdf();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request =
      input instanceof Request
        ? input
        : new Request(input instanceof URL ? input.toString() : String(input), init);
    if (new URL(request.url).hostname === "s3.eu-central-003.backblazeb2.com") {
      if (request.method === "GET" && request.url.endsWith(".pdf")) {
        return new Response(samplePdf.slice(), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      if (request.method === "GET" && request.url.endsWith(".png")) {
        return new Response(TINY_PNG.slice(), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response(null, { status: 200, headers: { etag: '"test-etag"' } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe("Milestone 3 Workers runtime parity (Expenses PDF & receipt limits, Direct B2 presign+finalize API)", () => {
  let staffUserId = "";
  let memberUserId = "";
  let staffCookie = "";
  let memberCookie = "";

  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const authEnv: PlatformEnv = {
      ...testEnv,
      BETTER_AUTH_SECRET: testEnv.BETTER_AUTH_SECRET || "test-secret-for-m3-workers-32-chars",
      BETTER_AUTH_URL: "https://datateknologerna.org",
    };
    const auth = createAuth(authEnv);
    const db = createDb(testEnv.DB);

    const now = new Date();
    const passwordHash = await hashPassword("StrongPassword123!");
    staffUserId = "user_m3_staff";
    memberUserId = "user_m3_member";

    await db.insert(user).values([
      {
        id: staffUserId,
        name: "M3 Staff",
        email: "m3-staff@abo.fi",
        emailVerified: true,
        username: "m3-staff",
        displayUsername: "m3-staff",
        twoFactorEnabled: false,
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: memberUserId,
        name: "M3 Member",
        email: "m3-member@abo.fi",
        emailVerified: true,
        username: "m3-member",
        displayUsername: "m3-member",
        twoFactorEnabled: false,
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await db.insert(account).values([
      {
        id: "account_m3_staff",
        accountId: staffUserId,
        providerId: "credential",
        userId: staffUserId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "account_m3_member",
        accountId: memberUserId,
        providerId: "credential",
        userId: memberUserId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const staffRes = await auth.api.signInEmail({
      body: {
        email: "m3-staff@abo.fi",
        password: "StrongPassword123!",
      },
      asResponse: true,
    });
    staffCookie = extractCookieHeader(staffRes);

    const memberRes = await auth.api.signInEmail({
      body: {
        email: "m3-member@abo.fi",
        password: "StrongPassword123!",
      },
      asResponse: true,
    });
    memberCookie = extractCookieHeader(memberRes);
  });

  it("expenses: rejects unsafe receipts, generates unsigned and signed PDFs in Workers runtime, and locks signed claims", async () => {
    const tooBig = await submitExpenseClaim(
      testEnv,
      memberUserId,
      {
        recipientName: "M3 Member",
        description: "Coffee",
        amountCents: 1200,
        paymentMethod: "cash",
        bankAccount: "",
      },
      [{ storageKey: "expenses/receipts/2026/r1.exe", sizeBytes: 100 }],
    );
    expect(tooBig).toEqual({ ok: false, code: "invalid_receipt_extension" });

    const created = await submitExpenseClaim(
      testEnv,
      memberUserId,
      {
        recipientName: "M3 Member",
        description: "Mat och dryck till arbetskväll",
        amountCents: 2450,
        paymentMethod: "bank",
        bankAccount: "FI2112345600000785",
      },
      [{ storageKey: "expenses/receipts/2026/kvitto.pdf", sizeBytes: 42_000 }],
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const claimDetail = await getExpenseClaimWithReceipts(testEnv, created.claimId);
    expect(claimDetail).not.toBeNull();
    const unsignedPdf = claimDetail
      ? await renderExpenseClaimPdfForClaim(testEnv, claimDetail.claim, claimDetail.receipts)
      : null;
    expect(unsignedPdf).not.toBeNull();
    if (unsignedPdf) {
      const doc = await PDFDocument.load(unsignedPdf);
      expect(doc.getPageCount()).toBe(1);
    }

    // Pending claim cannot be signed before review approval
    const prematureSign = await signExpenseClaim(testEnv, created.claimId, staffUserId);
    expect(prematureSign).toEqual({ ok: false, code: "not_approved" });

    const decisionDate = new Date().toISOString().slice(0, 10);
    expect(
      await decideExpenseClaim(testEnv, created.claimId, staffUserId, {
        decision: "approved",
        decisionDate,
        decisionNote: "",
      }),
    ).toEqual({ ok: true });

    const b2Env: PlatformEnv = {
      ...testEnv,
      B2_ACCESS_KEY_ID: "test-key-id",
      B2_SECRET_ACCESS_KEY: "test-secret-key",
    };

    // Approved claim cannot be signed without an active treasurer signature
    expect(await signExpenseClaim(b2Env, created.claimId, staffUserId)).toEqual({
      ok: false,
      code: "no_active_signature",
    });

    const db = createDb(testEnv.DB);
    const sigNow = new Date();
    await db.insert(expenseSignatures).values({
      id: "m3_active_sig",
      name: "M3 Active Treasurer Signature",
      storageKey: "expenses/signatures/2026/m3-sig.png",
      scale: 100,
      isActive: true,
      createdById: staffUserId,
      createdAt: sigNow,
      updatedAt: sigNow,
    });

    const signed = await withB2UploadStub(() =>
      signExpenseClaim(b2Env, created.claimId, staffUserId),
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    expect(signed.pdfStorageKey).toMatch(/^expenses\/pdfs\/\d{4}\//);
    expect(signed.pdfBytes).not.toBeNull();
    if (signed.pdfBytes) {
      const doc = await PDFDocument.load(signed.pdfBytes);
      // 1 claim form page + 1 appended PDF receipt page
      expect(doc.getPageCount()).toBe(2);
    }

    // Re-signing an already signed claim is rejected so history cannot be overwritten
    expect(await signExpenseClaim(testEnv, created.claimId, staffUserId)).toEqual({
      ok: false,
      code: "already_signed",
    });

    // Signed claim cannot be rejected afterwards
    expect(
      await decideExpenseClaim(testEnv, created.claimId, staffUserId, {
        decision: "rejected",
        decisionDate,
        decisionNote: "Cannot reject signed",
      }),
    ).toEqual({
      ok: false,
      code: "signed_claim_locked",
    });
  });

  it("uploads API: enforces auth, staff scope, prefix pinning, MIME allowlist, ownership, and single-use finalize", async () => {
    const uploadEnv: PlatformEnv = {
      ...testEnv,
      BETTER_AUTH_SECRET: testEnv.BETTER_AUTH_SECRET || "test-secret-for-m3-workers-32-chars",
      BETTER_AUTH_URL: "https://datateknologerna.org",
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_REGION: "eu-central-003",
      B2_PUBLIC_BUCKET: "date-media-public",
      B2_PRIVATE_BUCKET: "date-media-private",
      B2_PUBLIC_PREFIX: "date/public",
      B2_PRIVATE_PREFIX: "date/media",
      B2_ACCESS_KEY_ID: "test-key-id",
      B2_SECRET_ACCESS_KEY: "test-secret-key",
    };

    // Unauthenticated presign -> 401
    const unauthRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "expenses",
          relativeKey: "expenses/receipts/2026/a.pdf",
          contentType: "application/pdf",
        }),
      }),
      uploadEnv,
    );
    expect(unauthRes.status).toBe(401);

    // Non-staff member cannot upload to gallery -> 403
    const forbiddenGallery = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: memberCookie,
        },
        body: JSON.stringify({
          scope: "gallery",
          relativeKey: "gallery/2026/pic.jpg",
          contentType: "image/jpeg",
        }),
      }),
      uploadEnv,
    );
    expect(forbiddenGallery.status).toBe(403);

    // Active member CAN presign an expense receipt, and wrong MIME is rejected with 400
    const badMime = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: memberCookie,
        },
        body: JSON.stringify({
          scope: "expenses",
          relativeKey: "expenses/receipts/2026/a.html",
          contentType: "text/html",
        }),
      }),
      uploadEnv,
    );
    expect(badMime.status).toBe(400);

    const okPresign = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: memberCookie,
        },
        body: JSON.stringify({
          scope: "expenses",
          relativeKey: "expenses/receipts/2026/receipt-1.pdf",
          contentType: "application/pdf",
          sizeBytes: 12_345,
        }),
      }),
      uploadEnv,
    );
    expect(okPresign.status).toBe(200);
    const presignData = (await okPresign.json()) as {
      url: string;
      uploadToken: string;
      objectKey: string;
    };
    expect(presignData.url).toContain("X-Amz-Signature=");
    expect(presignData.uploadToken).toBeTruthy();

    // Another user cannot finalize this upload token -> 403
    const wrongOwnerFinalize = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/finalize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: staffCookie,
        },
        body: JSON.stringify({ uploadToken: presignData.uploadToken }),
      }),
      uploadEnv,
    );
    expect(wrongOwnerFinalize.status).toBe(403);

    // Owner finalizes cleanly -> 200; replaying finalize -> 404 (single-use)
    const okFinalize = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/finalize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: memberCookie,
        },
        body: JSON.stringify({ uploadToken: presignData.uploadToken }),
      }),
      uploadEnv,
    );
    expect(okFinalize.status).toBe(200);
    expect(await okFinalize.json()).toEqual({
      ok: true,
      scope: "expenses",
      storageKey: "expenses/receipts/2026/receipt-1.pdf",
      visibility: "private",
      contentType: "application/pdf",
    });

    const replayFinalize = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/finalize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: memberCookie,
        },
        body: JSON.stringify({ uploadToken: presignData.uploadToken }),
      }),
      uploadEnv,
    );
    expect(replayFinalize.status).toBe(404);
  });
});
