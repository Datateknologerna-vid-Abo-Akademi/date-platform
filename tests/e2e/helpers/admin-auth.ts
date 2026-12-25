import type { Cookie, Page } from "@playwright/test";

let cachedAdminCookies: Cookie[] | null = null;

/**
 * Signs in as the seeded local E2E admin account (`tests/e2e/admin-workflows.sql`)
 * and caches the session cookies per Playwright worker for faster subsequent tests.
 */
export async function signInAsAdmin(page: Page) {
  const baseUrl = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173";
  if (cachedAdminCookies && cachedAdminCookies.length > 0) {
    await page.context().addCookies(cachedAdminCookies);
    await page.context().addCookies([
      {
        name: "PARAGLIDE_LOCALE",
        value: "en",
        url: baseUrl,
      },
      {
        name: "DATE_ADMIN_LOCALE",
        value: "en",
        url: baseUrl,
      },
    ]);
    return;
  }
  await page.context().addCookies([
    {
      name: "PARAGLIDE_LOCALE",
      value: "en",
      url: baseUrl,
    },
    {
      name: "DATE_ADMIN_LOCALE",
      value: "en",
      url: baseUrl,
    },
  ]);
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto("/login");
    await page.fill("#login-identifier", "e2e-admin");
    await page.fill("#login-password", "e2e-admin-password-123");
    await page.locator('form button[type="submit"]').first().click();
    try {
      await page.waitForURL((url) => url.pathname === "/", { timeout: 5000 });
      cachedAdminCookies = await page.context().cookies();
      return;
    } catch {
      // Retry when concurrent workers contend on the local D1 session write.
    }
  }
  throw new Error("Could not sign in as the e2e admin account.");
}
