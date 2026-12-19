import { expect, test } from "@playwright/test";
import { QRCodeSVG } from "qrcode.react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultAssociationConfig } from "../../associations/default";
import { generateAttendanceTotp } from "../../src/features/attendance/validation";
import { serveTestPdf } from "./publication-fixture";

test("signup and alumni forms require consent and link to the register description", async ({
  page,
}) => {
  for (const path of ["/signup", "/alumni/signup", "/alumni/update"]) {
    await page.goto(path);
    const form = page.locator("main form");
    await expect(form.locator('input[name="consent"]')).toHaveAttribute("required", "");
    await expect(form.locator('a[href="/pages/registerbeskrivning/"]')).toBeVisible();
    if (path === "/signup") {
      for (const field of ["phone", "address", "postalCode", "country"])
        await expect(form.locator(`[name="${field}"]`)).toBeVisible();
    }
  }
});

test("invalid links offer recovery and unsupported passkeys stay hidden", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "PublicKeyCredential", { value: undefined });
  });
  await page.goto("/login", { waitUntil: "networkidle" });
  await expect(page.locator('main form a[href="/signup"]')).toBeVisible();
  await expect(page.locator('main form button[type="button"]')).toHaveCount(0);
  await page.goto("/reset-password");
  await expect(page.locator('main a[href="/forgot-password"]')).toBeVisible();
  await page.goto("/alumni/update/expired-test-link");
  await expect(page).toHaveURL(/\/alumni\/update\/?$/);
  await expect(page.locator("#alumni-update-email")).toBeVisible();
  await page.goto("/booking/cancel?code=invalid");
  await expect(page.locator('main [role="alert"]')).toBeVisible();
  await expect(page.locator("#cancel-booking-title")).toHaveCount(0);
});

test("publication reader renders each PDF page and stops at the actual page count", async ({
  page,
}) => {
  await serveTestPdf(page);
  await page.goto("/publications/reader-test", { waitUntil: "networkidle" });
  await expect(page.getByText("Test collection", { exact: true })).toBeVisible();
  await page.getByText("Test issue", { exact: true }).click();
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    "content",
    "Test issue",
  );
  const canvas = page.locator("main canvas");
  const next = page.getByRole("button", { name: "Nästa sida" });
  await expect(canvas).toBeVisible();
  const landscape = () => canvas.evaluate((el: HTMLCanvasElement) => el.width > el.height);
  expect(await landscape()).toBe(false);
  await next.click();
  await expect(next).toBeDisabled();
  await expect.poll(landscape).toBe(true);
  await page.getByRole("button", { name: "Föregående sida" }).click();
  await expect.poll(landscape).toBe(false);
});

test("legacy publication links open external issues as full pages", async ({ request }) => {
  const legacy = await request.get("/publications/test-external", { maxRedirects: 0 });
  expect(legacy.status()).toBe(307);
  expect(legacy.headers().location).toBe("/publications/reader-test?issue=test-external");
  const issue = await request.get("/publications/reader-test?issue=test-external", {
    maxRedirects: 0,
  });
  expect(issue.status()).toBe(307);
  expect(issue.headers().location).toBe("https://example.org/read");
});

test("guest scans a meeting QR, enters and leaves", async ({ page }) => {
  await page.goto("/attendance/scan-test", { waitUntil: "networkidle" });
  const code = await generateAttendanceTotp("test-meeting");
  const svg = renderToStaticMarkup(
    createElement(QRCodeSVG, {
      xmlns: "http://www.w3.org/2000/svg",
      value: `${page.url()}?code=${code}`,
      size: 360,
      marginSize: 4,
    }),
  );
  await page.evaluate((svg) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 360;
      const stream = canvas.captureStream(10);
      canvas.getContext("2d")?.drawImage(img, 0, 0);
      return stream;
    };
  }, svg);
  await page.fill("#attendance-name", `Guest ${crypto.randomUUID()}`);
  await page.getByRole("button", { name: "Skanna QR-kod" }).click();
  await expect(page.locator("#attendance-code")).toHaveValue(code);
  const submit = page.locator('main form button[type="submit"]');
  await submit.click();
  await expect(page.locator("#attendance-type")).toHaveValue("LEAVE");
  await expect(page.locator("#attendance-code")).toHaveValue("");
  await page.fill("#attendance-code", code);
  await submit.click();
  await expect(page.locator("#attendance-type")).toHaveValue("ENTER");
});

test("restricted pages retain their destination through sign-in", async ({ page }) => {
  for (const path of ["/members/funktionar", "/archive/documents/test-minutes"]) {
    await page.goto(`${path}/`);
    const location = new URL(page.url());
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("redirect")).toBe(path);
  }
});

test("association previews scope news badges, site names and the mineral background", async ({
  page,
}) => {
  if (process.env.ASSOCIATIONS_DIR) {
    for (const [assoc, name] of [
      ["pulterit", "Pulterit"],
      ["kk", "Kemistklubben"],
      ["date", "Datateknologerna"],
    ] as const) {
      await page.goto(`/news/test-badge?assoc=${assoc}`, { waitUntil: "networkidle" });
      await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute("content", name);
      await expect(page.locator("main").getByRole("img", { name: "Albins Angels" })).toHaveCount(
        assoc === "kk" ? 0 : 1,
      );
      await page.goto(`/members/functionaries?assoc=${assoc}`);
      await expect(page.locator("body")).toHaveCSS(
        "background-image",
        assoc === "pulterit" ? /mineral\.jpg/ : "none",
      );
    }
    return;
  }

  // Without external association bundles, unknown ?assoc= preview parameters
  // fall back to the built-in default association config.
  await page.goto("/news/test-badge?assoc=unknown-assoc", { waitUntil: "networkidle" });
  await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute(
    "content",
    defaultAssociationConfig.name,
  );
  await expect(page.locator("main").getByRole("img", { name: "Albins Angels" })).toHaveCount(0);
  await page.goto("/members/functionaries?assoc=unknown-assoc");
  await expect(page.locator("body")).toHaveCSS("background-image", "none");
});
