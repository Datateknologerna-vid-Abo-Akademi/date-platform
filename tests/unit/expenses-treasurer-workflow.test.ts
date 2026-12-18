import { resolveAssociationConfig } from "@associations/index";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  buildExpenseBoardNotificationEmail,
  buildExpenseDecisionEmail,
} from "@/features/expenses/emails";
import { resolveExpenseFormLogo } from "@/features/expenses/form-assets";
import {
  computeExpenseHeaderLayout,
  detectEmbeddableImageMime,
  EXPENSE_PDF_GEOMETRY,
  generateExpenseClaimPdf,
  generateSampleExpenseSignaturePdf,
  readJpegExifOrientation,
} from "@/features/expenses/pdf";
import {
  buildSignatureStorageKey,
  ExpenseDecisionInputSchema,
  ExpenseSignatureCreateSchema,
  expenseStageLabel,
  expenseStageTone,
  formatExpenseStage,
  getExpenseStage,
  parseIsoDateNotFuture,
} from "@/features/expenses/validation";
import { validateDirectUploadRequest } from "@/platform/storage/uploads";

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe("Expenses treasurer workflow validation, emails, and PDF rendering", () => {
  it("computes 5-stage claim status, tones, and localized labels", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(getExpenseStage({ status: "pending" })).toBe("pending");
    expect(getExpenseStage({ status: "approved" })).toBe("approved");
    expect(getExpenseStage({ status: "rejected" })).toBe("rejected");
    expect(getExpenseStage({ status: "approved", treasurerSignatureDate: now })).toBe("signed");
    expect(getExpenseStage({ status: "approved", treasurerSignatureDate: now, paidAt: now })).toBe(
      "paid",
    );

    expect(expenseStageLabel("paid")).toBe("Paid");
    expect(expenseStageTone("rejected")).toBe("danger");
    expect(formatExpenseStage("paid", "sv")).toBe("Betald");
    expect(formatExpenseStage("signed", "fi")).toBe("Allekirjoitettu");
    expect(formatExpenseStage("approved", "en")).toBe("Approved");
  });

  it("validates decision dates (not future), rejection motivation, and signature scale", () => {
    const fixedNow = new Date("2026-12-17T10:00:00Z");
    expect(parseIsoDateNotFuture("2026-12-17", fixedNow)?.toISOString()).toBe(
      "2026-12-17T12:00:00.000Z",
    );
    expect(parseIsoDateNotFuture("2026-12-10", fixedNow)?.toISOString()).toBe(
      "2026-12-10T12:00:00.000Z",
    );
    expect(parseIsoDateNotFuture("2026-12-18", fixedNow)).toBeNull();
    expect(parseIsoDateNotFuture("2026-02-30", fixedNow)).toBeNull();
    expect(parseIsoDateNotFuture("not-a-date", fixedNow)).toBeNull();

    expect(
      ExpenseDecisionInputSchema.safeParse({
        decision: "rejected",
        decisionDate: "2026-12-17",
        decisionNote: "   ",
      }).success,
    ).toBe(false);
    expect(
      ExpenseDecisionInputSchema.safeParse({
        decision: "rejected",
        decisionDate: "2026-12-17",
        decisionNote: "Missing receipt",
      }).success,
    ).toBe(true);
    expect(
      ExpenseDecisionInputSchema.safeParse({
        decision: "approved",
        decisionDate: "2026-12-17",
        decisionNote: "",
      }).success,
    ).toBe(true);

    expect(
      ExpenseSignatureCreateSchema.safeParse({
        name: "Treasurer 2026",
        storageKey: "expenses/signatures/2026/sig.png",
        scale: 49,
      }).success,
    ).toBe(false);
    expect(
      ExpenseSignatureCreateSchema.safeParse({
        name: "Treasurer 2026",
        storageKey: "expenses/signatures/2026/sig.png",
        scale: 151,
      }).success,
    ).toBe(false);
    expect(
      ExpenseSignatureCreateSchema.safeParse({
        name: "Treasurer 2026",
        storageKey: "expenses/signatures/2026/sig.png",
        scale: 120,
        isActive: true,
      }).success,
    ).toBe(true);
  });

  it("builds opaque signature keys and enforces private expense_signatures upload policy", () => {
    const key = buildSignatureStorageKey("My Signature.PNG", 2026);
    expect(key).toMatch(/^expenses\/signatures\/2026\/[0-9a-f-]+\.png$/);

    expect(
      validateDirectUploadRequest({
        scope: "expense_signatures",
        relativeKey: key,
        contentType: "image/png",
        sizeBytes: 512_000,
      }).ok,
    ).toBe(true);
    expect(
      validateDirectUploadRequest({
        scope: "expense_signatures",
        relativeKey: key,
        contentType: "image/png",
        sizeBytes: 3 * 1024 * 1024,
      }),
    ).toEqual({ ok: false, code: "file_too_large" });
    expect(
      validateDirectUploadRequest({
        scope: "expense_signatures",
        relativeKey: "expenses/receipts/2026/wrong.png",
        contentType: "image/png",
        sizeBytes: 1000,
      }),
    ).toEqual({ ok: false, code: "prefix_mismatch" });
  });

  it("renders board and member plain-text emails without HTML entity escaping", () => {
    const association = resolveAssociationConfig("date");
    const boardAttached = buildExpenseBoardNotificationEmail({
      association,
      claim: {
        id: "claim-1",
        legacyId: 42,
        recipientName: "O'Brien & Co",
        amountCents: 2550,
        paymentMethod: "bank",
        description: "Coffee & cake",
      },
      submitterName: "Ada Lovelace",
      adminUrl: "https://datateknologerna.org/admin/expenses/claim-1",
      attached: true,
    });
    expect(boardAttached.to).toBe(association.email);
    expect(boardAttached.subject).toContain("#42");
    expect(boardAttached.textBody).toContain("O'Brien & Co");
    expect(boardAttached.textBody).not.toContain("&amp;");
    expect(boardAttached.textBody).toContain("bifogad som PDF");

    const boardFallback = buildExpenseBoardNotificationEmail({
      association,
      claim: {
        id: "claim-1",
        legacyId: 42,
        recipientName: "Ada",
        amountCents: 2550,
        paymentMethod: "cash",
        description: "Supplies",
      },
      submitterName: "Ada",
      adminUrl: "https://datateknologerna.org/admin/expenses/claim-1",
      attached: false,
    });
    expect(boardFallback.textBody).toContain("kunde inte bifogas");

    const decision = buildExpenseDecisionEmail({
      association,
      to: "ada@example.org",
      claim: {
        id: "claim-1",
        legacyId: 42,
        recipientName: "Ada",
        amountCents: 2550,
        status: "rejected",
        reviewedAt: new Date("2026-12-17T12:00:00Z"),
        decisionNote: "Receipt & date missing",
      },
      claimUrl: "https://datateknologerna.org/expenses/claim-1",
    });
    expect(decision.subject).toContain("nekats");
    expect(decision.textBody).toContain("Receipt & date missing");
    expect(decision.textBody).toContain("https://datateknologerna.org/expenses/claim-1");
  });

  it("embeds scaled PNG signature images in claim and sample preview PDFs", async () => {
    expect(detectEmbeddableImageMime(TINY_PNG)).toBe("image/png");
    expect(detectEmbeddableImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectEmbeddableImageMime(new Uint8Array([0x00, 0x01, 0x02]))).toBeNull();

    const claimPdf = await generateExpenseClaimPdf({
      claimId: "claim-sig-test",
      associationName: "Datateknologerna vid Åbo Akademi rf",
      recipientName: "Ada Lovelace",
      description: "Meeting snacks",
      amountCents: 1990,
      paymentMethod: "bank",
      bankAccount: "FI2112345600000785",
      status: "approved",
      createdAt: new Date("2026-12-15T10:00:00Z"),
      reviewedAt: new Date("2026-12-16T12:00:00Z"),
      decisionNote: "Approved at board meeting",
      signedByName: "Skattmästaren",
      treasurerSignatureDate: new Date("2026-12-17T12:00:00Z"),
      signatureImage: {
        bytes: TINY_PNG,
        mimeType: "image/png",
        scale: 125,
      },
      paidAt: new Date("2026-12-17T12:00:00Z"),
      receipts: [],
    });
    const parsedClaim = await PDFDocument.load(claimPdf);
    expect(parsedClaim.getPageCount()).toBe(1);

    const previewPdf = await generateSampleExpenseSignaturePdf({
      associationName: "Datateknologerna vid Åbo Akademi rf",
      signedByName: "Skattmästaren",
      signatureImage: {
        bytes: TINY_PNG,
        mimeType: "image/png",
        scale: 90,
      },
      formLogo: resolveExpenseFormLogo(resolveAssociationConfig("date")),
    });
    const parsedPreview = await PDFDocument.load(previewPdf);
    expect(parsedPreview.getPageCount()).toBe(1);
  });

  it("fits association header name against right-aligned form mark without collision (legacy PR #1285 parity)", async () => {
    const doc = await PDFDocument.create();
    const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
    const dateAssoc = resolveAssociationConfig("date");
    const logo = resolveExpenseFormLogo(dateAssoc);
    expect(logo).not.toBeNull();
    const geometry = {
      width: 600,
      height: 589,
      visibleLeft: logo?.visibleBounds?.left ?? 0,
      visibleTop: logo?.visibleBounds?.top ?? 0,
      visibleRight: logo?.visibleBounds?.right ?? 600,
      visibleBottom: logo?.visibleBounds?.bottom ?? 589,
    };

    const G = EXPENSE_PDF_GEOMETRY;
    const normal = computeExpenseHeaderLayout(dateAssoc.fullName, bold, geometry);
    expect(normal.logoBox).not.toBeNull();
    if (normal.logoBox) {
      const visibleLeft =
        normal.logoBox.left + (geometry.visibleLeft / geometry.width) * normal.logoBox.width;
      const visibleRight =
        normal.logoBox.left + (geometry.visibleRight / geometry.width) * normal.logoBox.width;
      const nameRight = G.MARGIN + bold.widthOfTextAtSize(dateAssoc.fullName, normal.nameSize);
      expect(nameRight + G.HEADER_GAP).toBeLessThanOrEqual(visibleLeft + 0.01);
      expect(visibleRight).toBeCloseTo(G.PAGE_WIDTH - G.MARGIN, 2);
      expect(normal.nameSize).toBeLessThan(G.NAME_SIZE);
    }

    // Long name shrinks the mark instead of touching it
    const longName = "W".repeat(28);
    const shrunk = computeExpenseHeaderLayout(longName, bold, geometry);
    expect(shrunk.logoBox).not.toBeNull();
    if (shrunk.logoBox) {
      expect(shrunk.logoBox.width).toBeLessThan(G.LOGO_WIDTH);
      const visibleLeft =
        shrunk.logoBox.left + (geometry.visibleLeft / geometry.width) * shrunk.logoBox.width;
      const nameRight = G.MARGIN + bold.widthOfTextAtSize(longName, shrunk.nameSize);
      expect(nameRight + G.HEADER_GAP).toBeLessThanOrEqual(visibleLeft + 0.01);
    }

    // Impossibly long name drops the mark instead of colliding
    const dropped = computeExpenseHeaderLayout("W".repeat(200), bold, geometry);
    expect(dropped.nameSize).toBe(G.NAME_MIN_SIZE);
    expect(dropped.logoBox).toBeNull();
  });

  it("flows small image receipts onto one page, appends multi-page PDF receipts, and adds fallback pages on corrupt receipts", async () => {
    const sampleReceiptDoc = await PDFDocument.create();
    sampleReceiptDoc.addPage([595.28, 841.89]);
    sampleReceiptDoc.addPage([595.28, 841.89]);
    const twoPageReceiptPdf = await sampleReceiptDoc.save();

    const pdfBytes = await generateExpenseClaimPdf({
      claimId: "claim-receipts-flow",
      associationName: "Datateknologerna vid Åbo Akademi rf",
      recipientName: "Eva Testare",
      description: "Första raden\nAndra raden",
      amountCents: 2550,
      paymentMethod: "bank",
      bankAccount: "FI21 1234 5600 0007 85",
      status: "approved",
      createdAt: new Date("2026-03-08T10:00:00Z"),
      reviewedAt: new Date("2026-03-10T12:00:00Z"),
      treasurerSignatureDate: new Date("2026-03-12T12:00:00Z"),
      formLogo: resolveExpenseFormLogo(resolveAssociationConfig("date")),
      pdfText: { title: "KOSTNADSERSÄTTNING" },
      receipts: [
        {
          id: "img-1",
          storageKey: "expenses/receipts/2026/a.png",
          sizeBytes: TINY_PNG.byteLength,
          imageBytes: TINY_PNG,
          mimeType: "image/png",
        },
        {
          id: "img-2",
          storageKey: "expenses/receipts/2026/b.png",
          sizeBytes: TINY_PNG.byteLength,
          imageBytes: TINY_PNG,
          mimeType: "image/png",
        },
        {
          id: "img-3",
          storageKey: "expenses/receipts/2026/c.png",
          sizeBytes: TINY_PNG.byteLength,
          imageBytes: TINY_PNG,
          mimeType: "image/png",
        },
        {
          id: "pdf-ok",
          storageKey: "expenses/receipts/2026/digital.pdf",
          sizeBytes: twoPageReceiptPdf.byteLength,
          isPdf: true,
          pdfBytes: twoPageReceiptPdf,
          mimeType: "application/pdf",
        },
        {
          id: "pdf-bad",
          legacyId: 77,
          storageKey: "expenses/receipts/2026/corrupt.pdf",
          sizeBytes: 12,
          isPdf: true,
          pdfBytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00]),
          mimeType: "application/pdf",
        },
      ],
    });

    const parsed = await PDFDocument.load(pdfBytes);
    // Page 1: claim form; Page 2: all 3 small PNGs sharing one page; Pages 3-4: digital.pdf; Page 5: stand-in failure page
    expect(parsed.getPageCount()).toBe(5);
  });

  it("parses JPEG EXIF orientation tag and fails build on corrupt signature image", async () => {
    // Minimal JPEG with APP1 Exif big-endian IFD0 tag 0x0112 = 6 (90 deg CW)
    const exifJpeg = new Uint8Array([
      0xff,
      0xd8, // SOI
      0xff,
      0xe1,
      0x00,
      0x22, // APP1 length 34
      0x45,
      0x78,
      0x69,
      0x66,
      0x00,
      0x00, // Exif\0\0
      0x4d,
      0x4d,
      0x00,
      0x2a,
      0x00,
      0x00,
      0x00,
      0x08, // MM TIFF header
      0x00,
      0x01, // 1 entry
      0x01,
      0x12,
      0x00,
      0x03,
      0x00,
      0x00,
      0x00,
      0x01,
      0x00,
      0x06,
      0x00,
      0x00, // Orientation = 6
      0x00,
      0x00,
      0x00,
      0x00, // next IFD
      0xff,
      0xd9, // EOI
    ]);
    expect(readJpegExifOrientation(exifJpeg)).toBe(6);
    expect(readJpegExifOrientation(TINY_PNG)).toBe(1);

    await expect(
      generateExpenseClaimPdf({
        claimId: "claim-corrupt-sig",
        associationName: "Datateknologerna vid Åbo Akademi rf",
        recipientName: "Eva Testare",
        description: "Corrupt signature test",
        amountCents: 1000,
        paymentMethod: "cash",
        bankAccount: "",
        status: "approved",
        createdAt: new Date("2026-03-08T10:00:00Z"),
        treasurerSignatureDate: new Date("2026-03-12T12:00:00Z"),
        signatureImage: {
          bytes: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
          mimeType: "image/png",
          scale: 100,
        },
        receipts: [],
      }),
    ).rejects.toThrow();
  });
});
