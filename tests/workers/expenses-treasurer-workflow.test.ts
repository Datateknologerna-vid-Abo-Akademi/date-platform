import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { expenseClaims, expenseSignatures } from "@/features/expenses/schema";
import {
  bulkDecideExpenseClaims,
  bulkMarkExpenseClaimsPaid,
  bulkSignExpenseClaims,
  createExpenseSignatureAdmin,
  decideExpenseClaim,
  deleteExpenseClaimAdmin,
  deleteExpenseSignatureAdmin,
  listExpenseClaimsForReviewAdminPage,
  listExpenseSignaturesAdmin,
  markExpenseClaimPaid,
  renderExpenseSignaturePreviewPdf,
  resetExpenseClaimToPending,
  signExpenseClaim,
  submitExpenseClaim,
  unpayExpenseClaim,
  unsignExpenseClaim,
  updateExpenseClaimAdmin,
  updateExpenseSignatureAdmin,
} from "@/features/expenses/service";
import { todayHelsinkiIsoDate } from "@/features/expenses/validation";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch } from "@/platform/jobs/consumer";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

function makeQueueCollector() {
  const sent: unknown[] = [];
  const queue = {
    send: async (body: unknown) => {
      sent.push(body);
    },
    sendBatch: async (messages: Array<{ body: unknown }>) => {
      for (const msg of messages) sent.push(msg.body);
    },
  } as unknown as Queue;
  return { queue, sent };
}

async function withB2Stub<T>(run: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request =
      input instanceof Request
        ? input
        : new Request(input instanceof URL ? input.toString() : String(input), init);
    if (new URL(request.url).hostname === "s3.eu-central-003.backblazeb2.com") {
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-length": String(TINY_PNG.byteLength), "content-type": "image/png" },
        });
      }
      if (request.method === "GET") {
        return new Response(TINY_PNG, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response(null, { status: 200, headers: { etag: '"ok"' } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe("Expenses treasurer 5-stage workflow, signatures, archive, and emails", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const now = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('wf_member', 'Member One', 'wf-member@example.org', 1, 1, 0, ?, ?)`,
      ).bind(now, now),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('wf_treasurer', 'Treasurer One', 'wf-treasurer@example.org', 1, 1, 0, ?, ?)`,
      ).bind(now, now),
    ]);
  });

  it("manages treasurer signatures with single-active switching, preview PDF, and in-use lock", async () => {
    const envWithB2: PlatformEnv = {
      ...testEnv,
      B2_ACCESS_KEY_ID: "key",
      B2_SECRET_ACCESS_KEY: "secret",
    };

    const sigA = await withB2Stub(() =>
      createExpenseSignatureAdmin(envWithB2, "wf_treasurer", {
        name: "Treasurer 2025",
        storageKey: "expenses/signatures/2026/sig-a.png",
        scale: 100,
        isActive: true,
      }),
    );
    expect(sigA.ok).toBe(true);
    if (!sigA.ok) return;

    const sigB = await withB2Stub(() =>
      createExpenseSignatureAdmin(envWithB2, "wf_treasurer", {
        name: "Treasurer 2026",
        storageKey: "expenses/signatures/2026/sig-b.png",
        scale: 115,
        isActive: true,
      }),
    );
    expect(sigB.ok).toBe(true);
    if (!sigB.ok) return;

    const list = await listExpenseSignaturesAdmin(envWithB2);
    const rowA = list.find((s) => s.id === sigA.signatureId);
    const rowB = list.find((s) => s.id === sigB.signatureId);
    expect(rowA?.isActive).toBe(false);
    expect(rowB?.isActive).toBe(true);

    // Unused signature can be deleted cleanly
    expect(
      await withB2Stub(() =>
        deleteExpenseSignatureAdmin(envWithB2, sigA.signatureId, "wf_treasurer"),
      ),
    ).toEqual({
      ok: true,
    });

    // Preview PDF renders cleanly
    const preview = await withB2Stub(() =>
      renderExpenseSignaturePreviewPdf(envWithB2, {
        signatureId: sigB.signatureId,
        scale: 120,
        signedByName: "Treasurer One",
      }),
    );
    expect(preview).not.toBeNull();
    if (preview) {
      const pdf = await PDFDocument.load(preview);
      expect(pdf.getPageCount()).toBe(1);
    }

    // Sign a claim using sigB, then verify sigB image/scale/delete are locked while rename/active still work
    const { queue } = makeQueueCollector();
    const envAll: PlatformEnv = { ...envWithB2, JOBS: queue };
    const created = await submitExpenseClaim(envAll, "wf_member", {
      recipientName: "Member One",
      description: "Lock signature test",
      amountCents: 1800,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const today = todayHelsinkiIsoDate();
    expect(
      await decideExpenseClaim(envAll, created.claimId, "wf_treasurer", {
        decision: "approved",
        decisionDate: today,
        decisionNote: "OK",
      }),
    ).toEqual({ ok: true });

    const signed = await withB2Stub(() =>
      signExpenseClaim(envAll, created.claimId, "wf_treasurer"),
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    expect(signed.signatureId).toBe(sigB.signatureId);

    // Changing scale or image while in use is refused
    expect(
      await withB2Stub(() =>
        updateExpenseSignatureAdmin(envAll, sigB.signatureId, "wf_treasurer", {
          name: "Treasurer 2026",
          scale: 95,
          isActive: true,
        }),
      ),
    ).toEqual({ ok: false, code: "signature_in_use" });

    // Deleting while in use is refused
    expect(
      await withB2Stub(() => deleteExpenseSignatureAdmin(envAll, sigB.signatureId, "wf_treasurer")),
    ).toEqual({ ok: false, code: "signature_in_use" });

    // Renaming / deactivating while in use is allowed
    expect(
      await withB2Stub(() =>
        updateExpenseSignatureAdmin(envAll, sigB.signatureId, "wf_treasurer", {
          name: "Treasurer 2026 (Archived)",
          scale: 115,
          isActive: false,
        }),
      ),
    ).toEqual({ ok: true });

    const db = createDb(testEnv.DB);
    const updatedSig = await db.query.expenseSignatures.findFirst({
      where: eq(expenseSignatures.id, sigB.signatureId),
    });
    expect(updatedSig?.name).toBe("Treasurer 2026 (Archived)");
    expect(updatedSig?.isActive).toBe(false);
  });

  it("runs the full 5-stage workflow, paid archive filtering, reverse-order undo, and emails", async () => {
    const { queue, sent } = makeQueueCollector();
    const envWithQueue: PlatformEnv = {
      ...testEnv,
      JOBS: queue,
      B2_ACCESS_KEY_ID: "key",
      B2_SECRET_ACCESS_KEY: "secret",
    };
    const today = todayHelsinkiIsoDate();

    const submitted = await submitExpenseClaim(envWithQueue, "wf_member", {
      recipientName: "Member One",
      description: "Full 5-stage lifecycle",
      amountCents: 3250,
      paymentMethod: "bank",
      bankAccount: "FI21 1234 5600 0007 85",
    });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    // Board notification job queued after D1 commit
    expect(sent).toContainEqual(
      expect.objectContaining({ type: "expense.notify_board", claimId: submitted.claimId }),
    );

    // Reject requires a reason
    expect(
      await decideExpenseClaim(envWithQueue, submitted.claimId, "wf_treasurer", {
        decision: "rejected",
        decisionDate: today,
        decisionNote: "",
      }),
    ).toEqual({ ok: false, code: "rejection_note_required" });

    // Approve with date + note enqueues member decision email
    expect(
      await decideExpenseClaim(envWithQueue, submitted.claimId, "wf_treasurer", {
        decision: "approved",
        decisionDate: today,
        decisionNote: "Board meeting 12/2026",
      }),
    ).toEqual({ ok: true });
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: "email.send",
        to: "wf-member@example.org",
      }),
    );

    // Cannot mark paid before signing
    expect(
      await markExpenseClaimPaid(envWithQueue, submitted.claimId, "wf_treasurer", {
        paidDate: today,
      }),
    ).toEqual({ ok: false, code: "not_signed" });

    // Cannot sign when no active treasurer signature is configured
    expect(
      await withB2Stub(() => signExpenseClaim(envWithQueue, submitted.claimId, "wf_treasurer")),
    ).toEqual({ ok: false, code: "no_active_signature" });

    // Create an active treasurer signature, then sign claim
    const activeSig = await withB2Stub(() =>
      createExpenseSignatureAdmin(envWithQueue, "wf_treasurer", {
        name: "Active Treasurer Workflow Sig",
        storageKey: "expenses/signatures/2026/wf-active-sig.png",
        scale: 100,
        isActive: true,
      }),
    );
    expect(activeSig.ok).toBe(true);
    if (!activeSig.ok) return;

    const signed = await withB2Stub(() =>
      signExpenseClaim(envWithQueue, submitted.claimId, "wf_treasurer"),
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    expect(signed.signatureId).toBe(activeSig.signatureId);

    // Cannot reset to pending while signed
    expect(
      await resetExpenseClaimToPending(envWithQueue, submitted.claimId, "wf_treasurer"),
    ).toEqual({ ok: false, code: "signed_claim_locked" });

    // Mark paid -> moves out of default unpaid list into paid archive
    expect(
      await markExpenseClaimPaid(envWithQueue, submitted.claimId, "wf_treasurer", {
        paidDate: today,
      }),
    ).toEqual({ ok: true });

    const unpaidList = await listExpenseClaimsForReviewAdminPage(envWithQueue, {
      query: "Full 5-stage lifecycle",
    });
    expect(unpaidList.items).toHaveLength(0);

    const paidList = await listExpenseClaimsForReviewAdminPage(envWithQueue, {
      archive: "paid",
      query: "Full 5-stage lifecycle",
    });
    expect(paidList.items).toHaveLength(1);
    expect(paidList.items[0]?.stage).toBe("paid");
    expect(paidList.counts.paid).toBeGreaterThanOrEqual(1);

    // Reverse-order undo guards while paid
    expect(
      await withB2Stub(() => unsignExpenseClaim(envWithQueue, submitted.claimId, "wf_treasurer")),
    ).toEqual({ ok: false, code: "paid_claim_locked" });
    expect(
      await updateExpenseClaimAdmin(envWithQueue, submitted.claimId, {
        recipientName: "Changed",
        description: "Changed",
        amountCents: 100,
        paymentMethod: "cash",
        bankAccount: "",
      }),
    ).toEqual({ ok: false, code: "paid_claim_locked" });
    expect(await deleteExpenseClaimAdmin(envWithQueue, submitted.claimId, "wf_treasurer")).toEqual({
      ok: false,
      code: "paid_claim_locked",
    });

    // Undo in reverse order: unpay -> unsign -> reset to pending -> delete
    expect(await unpayExpenseClaim(envWithQueue, submitted.claimId, "wf_treasurer")).toEqual({
      ok: true,
    });
    expect(
      await withB2Stub(() => unsignExpenseClaim(envWithQueue, submitted.claimId, "wf_treasurer")),
    ).toEqual({ ok: true });
    expect(
      await resetExpenseClaimToPending(envWithQueue, submitted.claimId, "wf_treasurer"),
    ).toEqual({ ok: true });

    const db = createDb(testEnv.DB);
    const resetRow = await db.query.expenseClaims.findFirst({
      where: eq(expenseClaims.id, submitted.claimId),
    });
    expect(resetRow?.status).toBe("pending");
    expect(resetRow?.reviewedAt).toBeNull();
    expect(resetRow?.decisionNote).toBe("");
    expect(resetRow?.paidAt).toBeNull();

    expect(await deleteExpenseClaimAdmin(envWithQueue, submitted.claimId, "wf_treasurer")).toEqual({
      ok: true,
    });
  });

  it("supports bulk decide, bulk sign, and bulk mark paid skipping ineligible claims", async () => {
    const { queue } = makeQueueCollector();
    const envBulk: PlatformEnv = {
      ...testEnv,
      JOBS: queue,
      B2_ACCESS_KEY_ID: "key",
      B2_SECRET_ACCESS_KEY: "secret",
    };
    const today = todayHelsinkiIsoDate();

    const c1 = await submitExpenseClaim(envBulk, "wf_member", {
      recipientName: "Member One",
      description: "Bulk claim 1",
      amountCents: 1000,
      paymentMethod: "cash",
      bankAccount: "",
    });
    const c2 = await submitExpenseClaim(envBulk, "wf_treasurer", {
      recipientName: "Treasurer Self",
      description: "Bulk claim self",
      amountCents: 1100,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(c1.ok && c2.ok).toBe(true);
    if (!c1.ok || !c2.ok) return;

    // Bulk approve: c1 succeeds, c2 skipped (self_approval_forbidden)
    const approved = await bulkDecideExpenseClaims(
      envBulk,
      [c1.claimId, c2.claimId],
      "wf_treasurer",
      {
        decision: "approved",
        decisionDate: today,
        decisionNote: "",
      },
    );
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.updatedCount).toBe(1);
    expect(approved.skippedCount).toBe(1);
    expect(approved.skipped[0]?.code).toBe("self_approval_forbidden");

    // Bulk sign: c1 succeeds, c2 skipped (self_sign_forbidden)
    const signed = await withB2Stub(() =>
      bulkSignExpenseClaims(envBulk, [c1.claimId, c2.claimId], "wf_treasurer"),
    );
    expect(signed.updatedCount).toBe(1);
    expect(signed.skippedCount).toBe(1);

    // Bulk mark paid: c1 succeeds, c2 skipped (not_signed)
    const paid = await bulkMarkExpenseClaimsPaid(
      envBulk,
      [c1.claimId, c2.claimId],
      "wf_treasurer",
      {
        paidDate: today,
      },
    );
    expect(paid.ok).toBe(true);
    if (!paid.ok) return;
    expect(paid.updatedCount).toBe(1);
    expect(paid.skippedCount).toBe(1);
  });

  it("delivers board notification email with PDF attachment and falls back to link-only on attachment rejection", async () => {
    const submitted = await submitExpenseClaim(testEnv, "wf_member", {
      recipientName: "Member One",
      description: "Board email consumer test",
      amountCents: 1450,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    const sentCalls: Array<{ to: string; subject: string; text: string; attachments?: unknown[] }> =
      [];
    let rejectFirstWithAttachment = true;
    const emailEnv = {
      ...testEnv,
      EMAIL: {
        send: async (msg: {
          to: string;
          subject: string;
          text: string;
          attachments?: unknown[];
        }) => {
          sentCalls.push(msg);
          if (rejectFirstWithAttachment && msg.attachments && msg.attachments.length > 0) {
            rejectFirstWithAttachment = false;
            throw new TypeError("Attachment rejected by provider");
          }
          return { messageId: "msg-ok" };
        },
      },
    } as unknown as PlatformEnv;

    let acked = false;
    const batch = {
      queue: "date-jobs",
      messages: [
        {
          id: `board-notify-${submitted.claimId}`,
          body: {
            type: "expense.notify_board",
            claimId: submitted.claimId,
            originUrl: "https://datateknologerna.org",
          },
          ack: () => {
            acked = true;
          },
          retry: () => {},
        },
      ],
    } as unknown as MessageBatch<unknown>;

    await handleQueueBatch(batch, emailEnv, {} as ExecutionContext);
    expect(acked).toBe(true);
    expect(sentCalls).toHaveLength(2);
    expect(sentCalls[0]?.attachments?.length).toBe(1);
    expect(sentCalls[1]?.attachments).toBeUndefined();
    expect(sentCalls[1]?.text).toContain(`/admin/expenses/${submitted.claimId}`);
  });
});
