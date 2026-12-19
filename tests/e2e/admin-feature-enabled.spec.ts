import { expect, type Page, test } from "@playwright/test";

/**
 * Enabled-state admin checks for association-specific features.
 *
 * The default local Worker uses the built-in `default` association, where
 * Instagram, Klotterplanket, and Lucia are disabled. Start preview with an
 * external association that enables the feature (for example `kk` for Instagram
 * and Lucia, `sf` for Klotterplanket) and run this spec. Tests are skipped when
 * the active preview association has the feature disabled.
 */
async function signInAsAdmin(page: Page) {
  await page.context().addCookies([
    {
      name: "PARAGLIDE_LOCALE",
      value: "en",
      url: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173",
    },
  ]);
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto("/login");
    await page.fill("#login-identifier", "e2e-admin");
    await page.fill("#login-password", "e2e-admin-password-123");
    await page.locator('form button[type="submit"]').first().click();
    try {
      await page.waitForURL((url) => url.pathname === "/", { timeout: 5000 });
      return;
    } catch {
      // Retry when concurrent workers contend on the local D1 session write.
    }
  }
  throw new Error("Could not sign in as the e2e admin account.");
}

async function skipWhenDisabled(page: Page, feature: string) {
  if (
    new URL(page.url()).pathname === "/admin/feature-disabled" ||
    (await page.getByText(/not enabled for this association/).count())
  ) {
    test.skip(true, `${feature} is disabled for this preview association`);
  }
}

test("shows the enabled Instagram admin", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/admin/instagram", { waitUntil: "networkidle" });
  await skipWhenDisabled(page, "Instagram");
  await expect(page.getByRole("heading", { name: "Instagram", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "New embed" }).first()).toBeVisible();
  await expect(page.getByText("No Instagram embeds yet")).toBeVisible();
});

test("shows the enabled Lucia admin", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/admin/lucia", { waitUntil: "networkidle" });
  await skipWhenDisabled(page, "Lucia");
  await expect(page.getByRole("heading", { level: 1, name: /Lucia/i })).toBeVisible();
  await expect(page.getByRole("link", { name: "New candidate" }).first()).toBeVisible();
  await expect(page.getByText("No Lucia candidates yet")).toBeVisible();
});

test("shows the enabled Billing admin", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/admin/billing", { waitUntil: "networkidle" });
  await skipWhenDisabled(page, "Billing");
  await expect(page.getByRole("heading", { name: "Event billing", level: 1 })).toBeVisible();
  await page.goto("/admin/billing/invoices", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();
});

test("shows the enabled Klotterplanket admin", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/admin/klotterplanket", { waitUntil: "networkidle" });
  await skipWhenDisabled(page, "Klotterplanket");
  await expect(page.getByRole("heading", { level: 1, name: /Klotterplanket/i })).toBeVisible();
  await expect(page.getByText("No Klotterplanket posts yet")).toBeVisible();
});

test("serves a 404 for a public route disabled on the preview association", async ({ page }) => {
  const path = process.env.ASSOCIATIONS_DIR ? "/booking?assoc=kk" : "/klotterplanket";
  const response = await page.goto(path);
  expect(response?.status()).toBe(404);
});

test("serves an enabled public route on the preview association", async ({ page }) => {
  const path = process.env.ASSOCIATIONS_DIR ? "/events?assoc=kk" : "/events";
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
});
