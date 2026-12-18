import type { ExpensePdfTextOverrides } from "@associations/schema";
import {
  degrees,
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  rgb,
  StandardFonts,
} from "pdf-lib";
import {
  DEFAULT_SIGNATURE_SCALE,
  formatIban,
  MAX_SIGNATURE_SCALE,
  MIN_SIGNATURE_SCALE,
} from "./validation";

const CM = 72 / 2.54;

/**
 * Exact point geometry of DaTe's official A4 reimbursement form (`KOSTNADSERSÄTTNING`),
 * ported from legacy `expenses/tasks.py` (PR #1285) so generated PDFs line up with the
 * printed Word form the treasurer files.
 */
export const EXPENSE_PDF_GEOMETRY = {
  PAGE_WIDTH: 595.28,
  PAGE_HEIGHT: 841.89,
  MARGIN: 2.54 * CM,
  CONTENT_WIDTH: 595.28 - 2 * 2.54 * CM,
  BODY_SIZE: 14,
  NAME_SIZE: 22,
  NAME_MIN_SIZE: 14,
  TITLE_SIZE: 18,
  LOGO_BOTTOM: 649.2,
  LOGO_WIDTH: 113.7,
  LOGO_HEIGHT: 111.6,
  HEADER_GAP: 12.0,
  LOGO_MIN_WIDTH: 36.0,
  NAME_BASELINE: 674.7,
  TITLE_BASELINE: 649.9,
  FIRST_ROW_BASELINE: 549.1,
  LABEL_X: 77.8,
  VALUE_X: 197.7,
  VALUE_WIDTH: 325.0,
  ROW_PITCH: 43.05,
  LINE_GAP: 16.1,
  CHECKBOX_X: 199.1,
  CHECKBOX_SIZE: 13.6,
  CHECKBOX_DROP: 1.7,
  CHECKBOX_GAP: 16.1,
  CHECKBOX_TEXT_X: 217.6,
  EURO_X: 236.5,
  DECISION_GAP: 63.85,
  SIGNATURE_GAP: 53.3,
  DATE_GAP: 32.0,
  RULE_GAP: 6.0,
  RULE_DROP: 1.8,
  DATE_RULE_LENGTH: 119.0,
  SIGNATURE_RULE_END: 461.5,
  SIGNATURE_WIDTH: 198.0,
  SIGNATURE_HEIGHT: 34.0,
  RECEIPT_GAP: 0.6 * CM,
} as const;

export interface ExpensePdfText {
  title: string;
  recipient: string;
  description: string;
  amount: string;
  payment: string;
  cash: string;
  bank: string;
  decisionDate: string;
  signature: string;
  date: string;
}

export const DEFAULT_EXPENSE_PDF_TEXT: ExpensePdfText = {
  title: "KOSTNADSERSÄTTNING",
  recipient: "Mottagare",
  description: "Vad",
  amount: "Summa",
  payment: "Ersättning",
  cash: "Kontant",
  bank: "Bank, kontonummer:",
  decisionDate: "Beslutsdatum:",
  signature: "Skattmästarens underskrift:",
  date: "Datum:",
};

export function resolveExpensePdfText(overrides?: ExpensePdfTextOverrides): ExpensePdfText {
  if (!overrides) return { ...DEFAULT_EXPENSE_PDF_TEXT };
  return {
    title: overrides.title ?? DEFAULT_EXPENSE_PDF_TEXT.title,
    recipient: overrides.recipient ?? DEFAULT_EXPENSE_PDF_TEXT.recipient,
    description: overrides.description ?? DEFAULT_EXPENSE_PDF_TEXT.description,
    amount: overrides.amount ?? DEFAULT_EXPENSE_PDF_TEXT.amount,
    payment: overrides.payment ?? DEFAULT_EXPENSE_PDF_TEXT.payment,
    cash: overrides.cash ?? DEFAULT_EXPENSE_PDF_TEXT.cash,
    bank: overrides.bank ?? DEFAULT_EXPENSE_PDF_TEXT.bank,
    decisionDate: overrides.decisionDate ?? DEFAULT_EXPENSE_PDF_TEXT.decisionDate,
    signature: overrides.signature ?? DEFAULT_EXPENSE_PDF_TEXT.signature,
    date: overrides.date ?? DEFAULT_EXPENSE_PDF_TEXT.date,
  };
}

export function detectEmbeddableImageMime(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

export function isPdfMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/**
 * Reads EXIF Orientation tag (0x0112) from a JPEG buffer so portrait phone photos
 * are drawn upright instead of sideways. Returns 1 when absent or unreadable.
 */
export function readJpegExifOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return 1;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    offset += 2;
    if (marker === undefined || marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue; // Standalone markers
    if (offset + 2 > bytes.length) break;
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break;

    if (marker === 0xe1 && segmentLength >= 16) {
      // APP1 Exif\0\0
      const headerStart = offset + 2;
      if (
        bytes[headerStart] === 0x45 &&
        bytes[headerStart + 1] === 0x78 &&
        bytes[headerStart + 2] === 0x69 &&
        bytes[headerStart + 3] === 0x66 &&
        bytes[headerStart + 4] === 0x00 &&
        bytes[headerStart + 5] === 0x00
      ) {
        const tiffStart = headerStart + 6;
        if (tiffStart + 8 > offset + segmentLength) return 1;
        const byteOrder = view.getUint16(tiffStart, false);
        const littleEndian = byteOrder === 0x4949;
        if (!littleEndian && byteOrder !== 0x4d4d) return 1;
        if (view.getUint16(tiffStart + 2, littleEndian) !== 0x002a) return 1;
        const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifdStart = tiffStart + ifdOffset;
        if (ifdStart + 2 > offset + segmentLength) return 1;
        const entryCount = view.getUint16(ifdStart, littleEndian);
        for (let i = 0; i < entryCount; i += 1) {
          const entryPos = ifdStart + 2 + i * 12;
          if (entryPos + 12 > offset + segmentLength) break;
          const tag = view.getUint16(entryPos, littleEndian);
          if (tag === 0x0112) {
            const orientation = view.getUint16(entryPos + 8, littleEndian);
            return orientation >= 1 && orientation <= 8 ? orientation : 1;
          }
        }
        return 1;
      }
    }
    offset += segmentLength;
  }
  return 1;
}

// WinAnsi / cp1252 characters outside ASCII and Latin-1 Supplement (0x80-0x9F slots).
const WIN_ANSI_EXTRA_CODEPOINTS = new Set<number>([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

/**
 * Keeps text in the cp1252 / WinAnsi repertoire used by the printed form so emojis or
 * rare Unicode symbols never crash PDF rendering.
 */
function sanitizeWinAnsi(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WIN_ANSI_EXTRA_CODEPOINTS.has(code)
    ) {
      out += ch;
    } else if (ch === "\t") {
      out += " ";
    } else if (ch === "\n" || ch === "\r") {
      out += ch;
    } else {
      out += "?";
    }
  }
  return out;
}

/**
 * Wraps long text cleanly to a maximum character width per line, preserving
 * explicit line breaks and splitting overlong tokens without overflowing margins.
 */
export function wrapPdfText(raw: string, maxChars = 76): string[] {
  const safeMax = Math.max(10, maxChars);
  const paragraphs = raw.replace(/\r\n?/g, "\n").split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      if (word.length > safeMax) {
        if (current) {
          lines.push(current);
          current = "";
        }
        for (let i = 0; i < word.length; i += safeMax) {
          lines.push(word.slice(i, i + safeMax));
        }
        continue;
      }
      const next = current ? `${current} ${word}` : word;
      if (next.length > safeMax) {
        lines.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) {
      lines.push(current);
    }
  }

  return lines.length > 0 ? lines : [""];
}

function breakWordByWidth(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const character of word) {
    const candidate = current + character;
    if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      pieces.push(current);
      current = character;
    } else {
      current = candidate;
    }
  }
  pieces.push(current);
  return pieces;
}

/**
 * Word-wraps text using actual font advance widths while preserving explicit
 * line breaks and splitting overlong tokens char-by-char (exact match to legacy `_wrap`).
 */
export function wrapPdfTextByWidth(
  raw: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  const sanitized = sanitizeWinAnsi(raw).replace(/\r\n?/g, "\n");
  const paragraphs = sanitized.length > 0 ? sanitized.split("\n") : [""];

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) {
        lines.push(current);
      }
      const pieces = breakWordByWidth(word, font, size, maxWidth);
      for (let i = 0; i < pieces.length - 1; i += 1) {
        lines.push(pieces[i] ?? "");
      }
      current = pieces[pieces.length - 1] ?? "";
    }
    lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

function fitFontSize(
  text: string,
  font: PDFFont,
  start: number,
  minimum: number,
  maxWidth: number,
): number {
  const sanitized = sanitizeWinAnsi(text);
  let size = start;
  while (size > minimum && font.widthOfTextAtSize(sanitized, size) > maxWidth) {
    size -= 1;
  }
  return size;
}

function formatHelsinkiDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  return `${day}.${month}.${year}`;
}

export interface ExpensePdfFormLogo {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg";
  /** Non-transparent bounding box in source pixels so the drawn mark aligns to the margin. */
  visibleBounds?: { left: number; top: number; right: number; bottom: number };
}

export interface ExpensePdfLogoGeometry {
  width: number;
  height: number;
  visibleLeft: number;
  visibleTop: number;
  visibleRight: number;
  visibleBottom: number;
}

export interface ExpensePdfHeaderLayout {
  nameSize: number;
  logoBox: { left: number; bottom: number; width: number; height: number } | null;
}

/**
 * Fits the association name and right-aligned mark against each other so they
 * never collide (exact port of legacy `_header_layout`).
 */
export function computeExpenseHeaderLayout(
  associationName: string,
  boldFont: PDFFont,
  logoGeometry: ExpensePdfLogoGeometry | null,
): ExpensePdfHeaderLayout {
  const {
    CONTENT_WIDTH,
    HEADER_GAP,
    LOGO_BOTTOM,
    LOGO_HEIGHT,
    LOGO_MIN_WIDTH,
    LOGO_WIDTH,
    MARGIN,
    NAME_MIN_SIZE,
    NAME_SIZE,
    PAGE_WIDTH,
  } = EXPENSE_PDF_GEOMETRY;

  const name = sanitizeWinAnsi(associationName);
  let nameSize = name
    ? fitFontSize(name, boldFont, NAME_SIZE, NAME_MIN_SIZE, CONTENT_WIDTH)
    : NAME_SIZE;
  if (!logoGeometry || logoGeometry.width <= 0 || logoGeometry.height <= 0) {
    return { nameSize, logoBox: null };
  }

  const { width: imageWidth, height: imageHeight, visibleLeft, visibleRight } = logoGeometry;
  let drawWidth: number = LOGO_WIDTH;
  let drawHeight: number = (LOGO_WIDTH * imageHeight) / imageWidth;
  if (drawHeight > LOGO_HEIGHT) {
    drawHeight = LOGO_HEIGHT;
    drawWidth = (LOGO_HEIGHT * imageWidth) / imageHeight;
  }

  const visibleSpan = Math.max(1, visibleRight - visibleLeft);
  const visibleWidth = (visibleSpan / imageWidth) * drawWidth;

  const room = CONTENT_WIDTH - visibleWidth - HEADER_GAP;
  if (name) {
    nameSize = fitFontSize(name, boldFont, NAME_SIZE, NAME_MIN_SIZE, Math.max(1.0, room));
  }
  const nameWidth = name ? boldFont.widthOfTextAtSize(name, nameSize) : 0;

  if (name && MARGIN + nameWidth + HEADER_GAP + visibleWidth > PAGE_WIDTH - MARGIN) {
    const remaining = CONTENT_WIDTH - nameWidth - HEADER_GAP;
    if (remaining < LOGO_MIN_WIDTH) {
      return { nameSize, logoBox: null };
    }
    const scale = remaining / visibleWidth;
    drawWidth *= scale;
    drawHeight *= scale;
  }

  const logoLeft = PAGE_WIDTH - MARGIN - (visibleRight / imageWidth) * drawWidth;
  return {
    nameSize,
    logoBox: {
      left: logoLeft,
      bottom: LOGO_BOTTOM,
      width: drawWidth,
      height: drawHeight,
    },
  };
}

export interface ExpensePdfSignatureImage {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg";
  scale: number;
}

export interface ExpensePdfReceiptInput {
  id?: string;
  legacyId?: number | null;
  storageKey: string;
  sizeBytes: number;
  isPdf?: boolean;
  imageBytes?: Uint8Array;
  pdfBytes?: Uint8Array;
  mimeType?: "image/png" | "image/jpeg" | "application/pdf";
  /** True when fetching the receipt from private storage failed; triggers the Swedish stand-in message. */
  loadError?: boolean;
}

export interface ExpensePdfClaimData {
  claimId: string;
  associationName: string;
  recipientName: string;
  submittedByName?: string;
  description: string;
  amountCents: number;
  paymentMethod: "bank" | "cash" | string;
  bankAccount: string;
  status: string;
  createdAt: Date;
  reviewedAt?: Date | null;
  decisionNote?: string | null;
  signedByName?: string | null;
  treasurerSignatureDate?: Date | null;
  signatureImage?: ExpensePdfSignatureImage | null;
  paidAt?: Date | null;
  formLogo?: ExpensePdfFormLogo | null;
  pdfText?: ExpensePdfTextOverrides;
  receipts: ExpensePdfReceiptInput[];
}

function receiptDisplayRef(receipt: ExpensePdfReceiptInput, index: number): string {
  if (receipt.legacyId != null) return String(receipt.legacyId);
  if (receipt.id) return receipt.id.slice(0, 8);
  return String(index + 1);
}

function isReceiptPdf(receipt: ExpensePdfReceiptInput): boolean {
  return (
    receipt.isPdf === true ||
    receipt.mimeType === "application/pdf" ||
    Boolean(receipt.pdfBytes) ||
    /\.pdf$/i.test(receipt.storageKey)
  );
}

function drawOrientedReceiptImage(
  page: PDFPage,
  image: PDFImage,
  left: number,
  bottom: number,
  drawVisW: number,
  drawVisH: number,
  orientation: number,
): void {
  if (orientation === 3) {
    page.drawImage(image, {
      x: left + drawVisW,
      y: bottom + drawVisH,
      width: drawVisW,
      height: drawVisH,
      rotate: degrees(180),
    });
    return;
  }
  if (orientation === 6 || orientation === 5) {
    // 90 deg CW (-90 deg CCW in PDF coordinates)
    page.drawImage(image, {
      x: left,
      y: bottom + drawVisH,
      width: drawVisH,
      height: drawVisW,
      rotate: degrees(-90),
    });
    return;
  }
  if (orientation === 8 || orientation === 7) {
    // 270 deg CW (+90 deg CCW in PDF coordinates)
    page.drawImage(image, {
      x: left + drawVisW,
      y: bottom,
      width: drawVisH,
      height: drawVisW,
      rotate: degrees(90),
    });
    return;
  }
  page.drawImage(image, {
    x: left,
    y: bottom,
    width: drawVisW,
    height: drawVisH,
  });
}

function drawCheckbox(page: PDFPage, y: number, checked: boolean): void {
  const { CHECKBOX_SIZE, CHECKBOX_X } = EXPENSE_PDF_GEOMETRY;
  const black = rgb(0, 0, 0);
  page.drawRectangle({
    x: CHECKBOX_X,
    y,
    width: CHECKBOX_SIZE,
    height: CHECKBOX_SIZE,
    borderColor: black,
    borderWidth: 1,
  });
  if (checked) {
    page.drawLine({
      start: { x: CHECKBOX_X + 3, y: y + 6.5 },
      end: { x: CHECKBOX_X + 5.5, y: y + 3 },
      thickness: 1.3,
      color: black,
    });
    page.drawLine({
      start: { x: CHECKBOX_X + 5.5, y: y + 3 },
      end: { x: CHECKBOX_X + 11, y: y + 11 },
      thickness: 1.3,
      color: black,
    });
  }
}

/**
 * Generates an A4 reimbursement claim PDF matching DaTe's official printed Swedish
 * form (`KOSTNADSERSÄTTNING`) from legacy PR #1285 using `pdf-lib` inside Cloudflare Workers.
 */
export async function generateExpenseClaimPdf(claim: ExpensePdfClaimData): Promise<Uint8Array> {
  const G = EXPENSE_PDF_GEOMETRY;
  const text = resolveExpensePdfText(claim.pdfText);
  const black = rgb(0, 0, 0);

  const pdf = await PDFDocument.create();
  pdf.setTitle(sanitizeWinAnsi(`${text.title} ${claim.claimId}`));
  pdf.setAuthor(sanitizeWinAnsi(claim.associationName));

  // Standard TimesRoman / TimesRomanBold match Times New Roman / Liberation Serif
  // advance widths with zero Worker bundle or fontkit CPU overhead.
  const bodyFont = await pdf.embedFont(StandardFonts.TimesRoman);
  const boldFont = await pdf.embedFont(StandardFonts.TimesRomanBold);

  let page = pdf.addPage([G.PAGE_WIDTH, G.PAGE_HEIGHT]);

  const ensureSpace = (y: number, needed: number): number => {
    if (y - needed < G.MARGIN) {
      page = pdf.addPage([G.PAGE_WIDTH, G.PAGE_HEIGHT]);
      return G.PAGE_HEIGHT - G.MARGIN;
    }
    return y;
  };

  const drawLabel = (x: number, y: number, rawLabel: string, limit: number): number => {
    const label = sanitizeWinAnsi(rawLabel);
    const size = fitFontSize(label, boldFont, G.BODY_SIZE, 8, Math.max(1.0, limit - x));
    page.drawText(label, { x, y, size, font: boldFont, color: black });
    return size;
  };

  // 1. Form header (first page only)
  let embeddedLogo: PDFImage | null = null;
  let logoGeometry: ExpensePdfLogoGeometry | null = null;
  if (claim.formLogo) {
    try {
      embeddedLogo =
        claim.formLogo.mimeType === "image/png"
          ? await pdf.embedPng(claim.formLogo.bytes)
          : await pdf.embedJpg(claim.formLogo.bytes);
      const bounds = claim.formLogo.visibleBounds;
      logoGeometry = {
        width: embeddedLogo.width,
        height: embeddedLogo.height,
        visibleLeft: bounds ? bounds.left : 0,
        visibleTop: bounds ? bounds.top : 0,
        visibleRight: bounds ? bounds.right : embeddedLogo.width,
        visibleBottom: bounds ? bounds.bottom : embeddedLogo.height,
      };
    } catch {
      // A mark that cannot be read is not worth failing a claim over.
      embeddedLogo = null;
      logoGeometry = null;
    }
  }

  const headerLayout = computeExpenseHeaderLayout(claim.associationName, boldFont, logoGeometry);
  if (embeddedLogo && headerLayout.logoBox) {
    const { left, bottom, width, height } = headerLayout.logoBox;
    page.drawImage(embeddedLogo, { x: left, y: bottom, width, height });
  }
  if (claim.associationName) {
    page.drawText(sanitizeWinAnsi(claim.associationName), {
      x: G.MARGIN,
      y: G.NAME_BASELINE,
      size: headerLayout.nameSize,
      font: boldFont,
      color: black,
    });
  }
  const titleText = sanitizeWinAnsi(text.title);
  const titleSize = fitFontSize(titleText, boldFont, G.TITLE_SIZE, 12, G.CONTENT_WIDTH);
  page.drawText(titleText, {
    x: G.MARGIN,
    y: G.TITLE_BASELINE,
    size: titleSize,
    font: boldFont,
    color: black,
  });

  // 2. Claim detail rows: Mottagare, Vad, Summa, Ersättning
  const drawField = (startY: number, label: string, value: string): number => {
    let y = ensureSpace(startY, 0);
    drawLabel(G.LABEL_X, y, label, G.VALUE_X - 4);
    const lines = wrapPdfTextByWidth(value, bodyFont, G.BODY_SIZE, G.VALUE_WIDTH);
    for (let i = 0; i < lines.length; i += 1) {
      if (i > 0) {
        y = ensureSpace(y, 0);
      }
      const line = lines[i] ?? "";
      if (line.length > 0) {
        page.drawText(line, {
          x: G.VALUE_X,
          y,
          size: G.BODY_SIZE,
          font: bodyFont,
          color: black,
        });
      }
      y -= G.LINE_GAP;
    }
    return y - (G.ROW_PITCH - G.LINE_GAP);
  };

  let y = drawField(G.FIRST_ROW_BASELINE, text.recipient, claim.recipientName);
  y = drawField(y, text.description, claim.description);

  // Summa
  y = ensureSpace(y, 0);
  drawLabel(G.LABEL_X, y, text.amount, G.VALUE_X - 4);
  const amountText = sanitizeWinAnsi((claim.amountCents / 100).toFixed(2).replace(".", ","));
  page.drawText(amountText, {
    x: G.VALUE_X,
    y,
    size: G.BODY_SIZE,
    font: bodyFont,
    color: black,
  });
  const euroX = Math.max(
    G.EURO_X,
    G.VALUE_X + bodyFont.widthOfTextAtSize(amountText, G.BODY_SIZE) + 4,
  );
  page.drawText("€", {
    x: euroX,
    y,
    size: G.BODY_SIZE,
    font: boldFont,
    color: black,
  });
  y -= G.ROW_PITCH;

  // Ersättning (Kontant / Bank, kontonummer)
  const formattedAccount = claim.bankAccount ? formatIban(claim.bankAccount) : "";
  const bankLineText = `${text.bank} ${formattedAccount}`.trim();
  const bankLines = wrapPdfTextByWidth(
    bankLineText,
    bodyFont,
    G.BODY_SIZE,
    G.PAGE_WIDTH - G.MARGIN - G.CHECKBOX_TEXT_X,
  );
  y = ensureSpace(y, G.CHECKBOX_GAP + (bankLines.length - 1) * G.LINE_GAP);
  drawLabel(G.LABEL_X, y, text.payment, G.VALUE_X - 4);
  const isBank = claim.paymentMethod === "bank";
  drawCheckbox(page, y - G.CHECKBOX_DROP, !isBank);
  drawCheckbox(page, y - G.CHECKBOX_DROP - G.CHECKBOX_GAP, isBank);
  page.drawText(sanitizeWinAnsi(text.cash), {
    x: G.CHECKBOX_TEXT_X,
    y,
    size: G.BODY_SIZE,
    font: bodyFont,
    color: black,
  });
  for (let i = 0; i < bankLines.length; i += 1) {
    const line = bankLines[i] ?? "";
    if (line.length > 0) {
      page.drawText(line, {
        x: G.CHECKBOX_TEXT_X,
        y: y - G.CHECKBOX_GAP - i * G.LINE_GAP,
        size: G.BODY_SIZE,
        font: bodyFont,
        color: black,
      });
    }
  }
  y -= G.ROW_PITCH + G.LINE_GAP + (bankLines.length - 1) * G.LINE_GAP;

  // 3. Decision & signature block (kept together on one page)
  if (y - (G.DECISION_GAP + G.SIGNATURE_GAP + G.DATE_GAP) < G.MARGIN) {
    page = pdf.addPage([G.PAGE_WIDTH, G.PAGE_HEIGHT]);
    y = G.PAGE_HEIGHT - G.MARGIN;
  }

  const drawDatedRule = (rowY: number, rawLabel: string, value?: Date | null) => {
    const label = sanitizeWinAnsi(rawLabel);
    const size = drawLabel(
      G.MARGIN,
      rowY,
      label,
      G.PAGE_WIDTH - G.MARGIN - G.DATE_RULE_LENGTH - G.RULE_GAP,
    );
    const ruleX = G.MARGIN + boldFont.widthOfTextAtSize(label, size) + G.RULE_GAP;
    page.drawLine({
      start: { x: ruleX, y: rowY - G.RULE_DROP },
      end: { x: ruleX + G.DATE_RULE_LENGTH, y: rowY - G.RULE_DROP },
      thickness: 1,
      color: black,
    });
    if (value) {
      page.drawText(formatHelsinkiDate(value), {
        x: ruleX + 2,
        y: rowY + 1,
        size: G.BODY_SIZE,
        font: bodyFont,
        color: black,
      });
    }
  };

  y -= G.DECISION_GAP;
  drawDatedRule(y, text.decisionDate, claim.reviewedAt);

  y -= G.SIGNATURE_GAP;
  const sigLabel = sanitizeWinAnsi(text.signature);
  const sigLabelSize = drawLabel(G.MARGIN, y, sigLabel, G.SIGNATURE_RULE_END - G.RULE_GAP);
  const sigRuleX = G.MARGIN + boldFont.widthOfTextAtSize(sigLabel, sigLabelSize) + G.RULE_GAP;
  page.drawLine({
    start: { x: sigRuleX, y: y - G.RULE_DROP },
    end: { x: G.SIGNATURE_RULE_END, y: y - G.RULE_DROP },
    thickness: 1,
    color: black,
  });

  if (claim.signatureImage) {
    const clampedScale = Math.min(
      MAX_SIGNATURE_SCALE,
      Math.max(MIN_SIGNATURE_SCALE, claim.signatureImage.scale || DEFAULT_SIGNATURE_SCALE),
    );
    const scale = clampedScale / 100;
    const sigImg =
      claim.signatureImage.mimeType === "image/png"
        ? await pdf.embedPng(claim.signatureImage.bytes)
        : await pdf.embedJpg(claim.signatureImage.bytes);
    const maxW = Math.min(G.SIGNATURE_WIDTH * scale, G.PAGE_WIDTH - G.MARGIN - sigRuleX - 2);
    const maxH = G.SIGNATURE_HEIGHT * scale;
    const fit = Math.min(maxW / sigImg.width, maxH / sigImg.height);
    page.drawImage(sigImg, {
      x: sigRuleX + 2,
      y: y - G.RULE_DROP,
      width: sigImg.width * fit,
      height: sigImg.height * fit,
    });
  }

  y -= G.DATE_GAP;
  drawDatedRule(y, text.date, claim.treasurerSignatureDate);

  // 4. Image receipts (flow multiple images per page, respecting EXIF orientation)
  const receiptPageHeight = G.PAGE_HEIGHT - 2 * G.MARGIN;
  let receiptY: number | null = null;
  for (let idx = 0; idx < claim.receipts.length; idx += 1) {
    const receipt = claim.receipts[idx];
    if (!receipt || isReceiptPdf(receipt)) continue;
    if (!receipt.imageBytes && !receipt.loadError) continue;

    let embedded: PDFImage | null = null;
    let drawVisW = 0;
    let drawVisH = 0;
    let orientation = 1;

    if (receipt.imageBytes && !receipt.loadError) {
      try {
        const mime =
          receipt.mimeType === "image/png" || receipt.mimeType === "image/jpeg"
            ? receipt.mimeType
            : detectEmbeddableImageMime(receipt.imageBytes);
        if (!mime) {
          throw new Error("Unsupported receipt image format");
        }
        embedded =
          mime === "image/png"
            ? await pdf.embedPng(receipt.imageBytes)
            : await pdf.embedJpg(receipt.imageBytes);
        orientation = mime === "image/jpeg" ? readJpegExifOrientation(receipt.imageBytes) : 1;
        const swapped = orientation >= 5 && orientation <= 8;
        const pixelW = swapped ? embedded.height : embedded.width;
        const pixelH = swapped ? embedded.width : embedded.height;
        const scale = Math.min(1.0, G.CONTENT_WIDTH / pixelW, receiptPageHeight / pixelH);
        drawVisW = pixelW * scale;
        drawVisH = pixelH * scale;
      } catch {
        embedded = null;
        drawVisH = G.BODY_SIZE + 6;
      }
    } else {
      drawVisH = G.BODY_SIZE + 6;
    }

    if (receiptY === null || receiptY - drawVisH < G.MARGIN) {
      page = pdf.addPage([G.PAGE_WIDTH, G.PAGE_HEIGHT]);
      receiptY = G.PAGE_HEIGHT - G.MARGIN;
    }

    if (embedded) {
      drawOrientedReceiptImage(
        page,
        embedded,
        G.MARGIN,
        receiptY - drawVisH,
        drawVisW,
        drawVisH,
        orientation,
      );
    } else {
      const ref = receiptDisplayRef(receipt, idx);
      page.drawText(sanitizeWinAnsi(`Kvitto #${ref} kunde inte bäddas in.`), {
        x: G.MARGIN,
        y: receiptY - 12,
        size: 12,
        font: bodyFont,
        color: black,
      });
    }
    receiptY -= drawVisH + G.RECEIPT_GAP;
  }

  // 5. PDF receipts (appended as intact pages after image receipt pages, capped to prevent CPU/memory exhaustion)
  const MAX_PDF_PAGES_PER_RECEIPT = 50;
  const MAX_PDF_PAGES_PER_CLAIM = 100;
  let totalCopiedPdfPages = 0;
  for (let idx = 0; idx < claim.receipts.length; idx += 1) {
    const receipt = claim.receipts[idx];
    if (!receipt || !isReceiptPdf(receipt)) continue;
    if (!receipt.pdfBytes && !receipt.loadError) continue;

    let appended = false;
    if (receipt.pdfBytes && !receipt.loadError) {
      try {
        const receiptPdf = await PDFDocument.load(receipt.pdfBytes);
        const pageIndices = receiptPdf.getPageIndices();
        if (
          pageIndices.length <= MAX_PDF_PAGES_PER_RECEIPT &&
          totalCopiedPdfPages + pageIndices.length <= MAX_PDF_PAGES_PER_CLAIM
        ) {
          const copiedPages = await pdf.copyPages(receiptPdf, pageIndices);
          for (const copied of copiedPages) {
            pdf.addPage(copied);
          }
          totalCopiedPdfPages += copiedPages.length;
          appended = true;
        }
      } catch {
        appended = false;
      }
    }
    if (!appended) {
      const failurePage = pdf.addPage([G.PAGE_WIDTH, G.PAGE_HEIGHT]);
      const ref = receiptDisplayRef(receipt, idx);
      failurePage.drawText(sanitizeWinAnsi(`Kvitto #${ref} kunde inte bifogas i PDF:en.`), {
        x: G.MARGIN,
        y: G.PAGE_HEIGHT / 2,
        size: 12,
        font: bodyFont,
        color: black,
      });
    }
  }

  return pdf.save();
}

/**
 * Generates a realistic sample claim PDF stamped with a treasurer signature at
 * the chosen scale so the treasurer can inspect exact placement on the real
 * form layout before activating it (exact match to legacy `build_signature_preview`).
 */
export async function generateSampleExpenseSignaturePdf(params: {
  associationName: string;
  signedByName?: string | null;
  signatureImage: ExpensePdfSignatureImage | null;
  formLogo?: ExpensePdfFormLogo | null;
  pdfText?: ExpensePdfTextOverrides;
  now?: Date;
}): Promise<Uint8Array> {
  const today = params.now ?? new Date();
  return generateExpenseClaimPdf({
    claimId: "SAMPLE-PREVIEW",
    associationName: params.associationName,
    recipientName: "Exempel Exempelsson",
    submittedByName: "Exempel Exempelsson",
    description: "Förhandsgranskning av signaturen",
    amountCents: 2550,
    paymentMethod: "bank",
    bankAccount: "FI21 1234 5600 0007 85",
    status: "approved",
    createdAt: today,
    reviewedAt: today,
    signedByName: params.signedByName ?? "Skattmästaren",
    treasurerSignatureDate: today,
    signatureImage: params.signatureImage,
    formLogo: params.formLogo,
    pdfText: params.pdfText,
    receipts: [],
  });
}
