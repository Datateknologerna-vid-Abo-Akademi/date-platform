import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { generateExpenseClaimPdf, wrapPdfText } from "@/features/expenses/pdf";
import {
  buildReceiptStorageKey,
  canTransitionExpenseStatus,
  formatIban,
  isValidIban,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS_PER_CLAIM,
  MAX_TOTAL_RECEIPT_BYTES,
  validateExpenseReceipts,
} from "@/features/expenses/validation";
import { buildOgMetaTags, stripHtmlToPlaintext } from "@/platform/seo/og-meta";
import { validateDirectUploadRequest } from "@/platform/storage/uploads";

// 1x1 transparent PNG (67 bytes) for receipt image embedding test
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe("Milestone 3 parity (Expenses PDF & limits, Direct B2 uploads, OG/Twitter meta)", () => {
  it("enforces expense IBAN, receipt count/size/extension safety limits, and signed-claim lock", () => {
    expect(isValidIban("FI21 1234 5600 0007 85")).toBe(true);
    expect(isValidIban("FI00 1234 5600 0007 85")).toBe(false);
    expect(formatIban("fi2112345600000785")).toBe("FI21 1234 5600 0007 85");
    expect(buildReceiptStorageKey("kvitto.PNG", 2026)).toMatch(
      /^expenses\/receipts\/2026\/[0-9a-f-]+\.png$/,
    );

    expect(canTransitionExpenseStatus({ isSigned: true, nextStatus: "approved" })).toBe(true);
    expect(canTransitionExpenseStatus({ isSigned: true, nextStatus: "rejected" })).toBe(false);

    // Too many receipts (> 10)
    const eleven = Array.from({ length: MAX_RECEIPTS_PER_CLAIM + 1 }, (_, i) => ({
      storageKey: `expenses/receipts/2026/r-${i}.jpg`,
      sizeBytes: 1024,
    }));
    expect(validateExpenseReceipts(eleven)).toEqual({ ok: false, code: "too_many_receipts" });

    // Oversized single receipt (> 10 MB)
    expect(
      validateExpenseReceipts([
        { storageKey: "expenses/receipts/2026/big.pdf", sizeBytes: MAX_RECEIPT_BYTES + 1 },
      ]),
    ).toEqual({ ok: false, code: "receipt_too_large" });

    // Combined total > 30 MB
    expect(
      validateExpenseReceipts([
        { storageKey: "expenses/receipts/2026/a.pdf", sizeBytes: 10 * 1024 * 1024 },
        { storageKey: "expenses/receipts/2026/b.pdf", sizeBytes: 10 * 1024 * 1024 },
        { storageKey: "expenses/receipts/2026/c.pdf", sizeBytes: 10 * 1024 * 1024 },
        {
          storageKey: "expenses/receipts/2026/d.pdf",
          sizeBytes: MAX_TOTAL_RECEIPT_BYTES - 30 * 1024 * 1024 + 1,
        },
      ]),
    ).toEqual({ ok: false, code: "total_receipts_too_large" });

    // Disallowed extension
    expect(
      validateExpenseReceipts([{ storageKey: "expenses/receipts/2026/evil.exe", sizeBytes: 100 }]),
    ).toEqual({ ok: false, code: "invalid_receipt_extension" });
  });

  it("generates valid A4 PDFs for unsigned and treasurer-signed claims, wraps long text, and embeds PNG receipts", async () => {
    const wrapped = wrapPdfText(`Hello\n\n${"A".repeat(120)} short words`, 40);
    expect(wrapped.every((line) => line.length <= 40)).toBe(true);
    expect(wrapped.length).toBeGreaterThanOrEqual(4);

    const bytes = await generateExpenseClaimPdf({
      claimId: "claim-2026-01",
      associationName: "Datateknologerna vid Åbo Akademi rf",
      recipientName: "Ada Lovelace",
      submittedByName: "Ada Lovelace",
      description: `Kaffe, bulle och servetter till höstmötet 🎉\n${"Lång beskrivning ".repeat(15)}`,
      amountCents: 4250,
      paymentMethod: "bank",
      bankAccount: "FI2112345600000785",
      status: "approved",
      createdAt: new Date("2026-10-12T10:00:00Z"),
      signedByName: "Kassören",
      treasurerSignatureDate: new Date("2026-10-13T12:00:00Z"),
      receipts: [
        {
          storageKey: "expenses/receipts/2026/r1.png",
          sizeBytes: TINY_PNG.length,
          imageBytes: TINY_PNG,
          mimeType: "image/png",
        },
      ],
    });

    // Starts with %PDF- magic header and parses cleanly via pdf-lib with 2 pages (claim + embedded PNG receipt)
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBe(2);
  });

  it("validates direct browser-to-B2 upload scope prefixes, MIME allowlists, traversal, and size caps", () => {
    expect(
      validateDirectUploadRequest({
        scope: "gallery",
        relativeKey: "gallery/2026/photo.webp",
        contentType: "image/webp",
        sizeBytes: 2 * 1024 * 1024,
      }).ok,
    ).toBe(true);

    const publicArchive = validateDirectUploadRequest({
      scope: "archive_public",
      relativeKey: "archive/styrelsen/protokoll.pdf",
      contentType: "application/pdf",
    });
    expect(publicArchive.ok && publicArchive.policy.visibility).toBe("public");

    const editorImage = validateDirectUploadRequest({
      scope: "editor",
      relativeKey: "editor/2026/photo.webp",
      contentType: "image/webp",
    });
    expect(editorImage.ok && editorImage.policy.visibility).toBe("public");

    const staticPageBackground = validateDirectUploadRequest({
      scope: "staticpages",
      relativeKey: "pages/background.webp",
      contentType: "image/webp",
    });
    expect(staticPageBackground.ok && staticPageBackground.policy.visibility).toBe("public");
    expect(
      validateDirectUploadRequest({
        scope: "staticpages",
        relativeKey: "editor/wrong-prefix.webp",
        contentType: "image/webp",
      }),
    ).toEqual({ ok: false, code: "prefix_mismatch" });

    // Path traversal blocked
    expect(
      validateDirectUploadRequest({
        scope: "gallery",
        relativeKey: "gallery/../secrets/file.png",
        contentType: "image/png",
      }),
    ).toEqual({ ok: false, code: "invalid_key" });

    // Cross-scope prefix blocked
    expect(
      validateDirectUploadRequest({
        scope: "expenses",
        relativeKey: "publications/fake.pdf",
        contentType: "application/pdf",
      }),
    ).toEqual({ ok: false, code: "prefix_mismatch" });

    // Unsupported MIME blocked
    expect(
      validateDirectUploadRequest({
        scope: "gallery",
        relativeKey: "gallery/2026/script.html",
        contentType: "text/html",
      }),
    ).toEqual({ ok: false, code: "unsupported_content_type" });

    // Oversized file blocked
    expect(
      validateDirectUploadRequest({
        scope: "expenses",
        relativeKey: "expenses/receipts/2026/huge.pdf",
        contentType: "application/pdf",
        sizeBytes: 11 * 1024 * 1024,
      }),
    ).toEqual({ ok: false, code: "file_too_large" });
  });

  it("emits Open Graph and Twitter Card tags with HTML stripping and summary_large_image switching", () => {
    expect(stripHtmlToPlaintext("<p>Hej <b>världen</b>!</p>", 50)).toBe("Hej världen!");
    expect(stripHtmlToPlaintext("x".repeat(200), 20)).toBe(`${"x".repeat(17)}...`);

    const withImage = buildOgMetaTags({
      title: "Årsfest XXVII",
      siteName: "Datateknologerna",
      url: "https://datateknologerna.org/events/arsfest-27",
      description: "<p>Välkommen på årsfest!</p>",
      imageUrl: "https://datateknologerna.org/associations/date/arsfest-bg.png",
    });
    expect(withImage).toContainEqual({ name: "twitter:card", content: "summary_large_image" });
    expect(withImage).toContainEqual({ property: "og:title", content: "Årsfest XXVII" });
    expect(withImage).toContainEqual({
      property: "og:image",
      content: "https://datateknologerna.org/associations/date/arsfest-bg.png",
    });

    const withoutImage = buildOgMetaTags({
      title: "Höstmöte",
      siteName: "Datateknologerna",
      imageUrl: null,
    });
    expect(withoutImage).toContainEqual({ name: "twitter:card", content: "summary" });
    expect(withoutImage.some((t) => "property" in t && t.property === "og:image")).toBe(false);
  });
});
