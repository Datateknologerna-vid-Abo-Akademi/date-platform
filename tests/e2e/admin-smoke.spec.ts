import { expect, test } from "@playwright/test";
import { signInAsAdmin } from "./helpers/admin-auth";

/**
 * Fast admin smoke suite run on PRs that touch admin, auth, or permission code.
 * Expects `tests/e2e/admin-workflows.sql` to be applied to local D1.
 */
test.describe("admin smoke", () => {
  test("authenticates, renders admin overview with security headers, and navigates core admin sections without errors", async ({
    page,
  }) => {
    const baseOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173").origin;
    await signInAsAdmin(page);

    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("response", (response) => {
      if (response.url().startsWith(baseOrigin) && response.status() >= 400) {
        errors.push(`http ${response.status()}: ${response.url()}`);
      }
    });

    const response = await page.goto("/admin", { waitUntil: "networkidle" });
    expect(response).not.toBeNull();
    expect(response?.status()).toBe(200);
    const headers = response?.headers() ?? {};
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const navTargets = [
      { href: "/admin/events", heading: /Events/i },
      { href: "/admin/members", heading: /Members/i },
      { href: "/admin/pages", heading: /Pages/i },
      { href: "/admin/news", heading: /News/i },
    ];

    for (const target of navTargets) {
      await page.locator(`aside a[href="${target.href}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${target.href}/?$`));
      await expect(page.getByRole("heading", { level: 1, name: target.heading })).toBeVisible();
    }

    await page.goto("/admin/events/new", { waitUntil: "networkidle" });
    await expect(page.locator("form").first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("rejects unauthenticated access to /admin by redirecting to /login", async ({ page }) => {
    await page.goto("/admin", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/login/);
  });
});
