import type { Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

export async function serveTestPdf(page: Page) {
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 480]).drawText("First page");
  pdf.addPage([480, 320]).drawText("Last page");
  const body = Buffer.from(await pdf.save());
  await page.route("**/api/v1/publications/*/*/file", (route) =>
    route.fulfill({ contentType: "application/pdf", body }),
  );
}
