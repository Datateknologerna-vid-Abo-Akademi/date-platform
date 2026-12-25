import { expect, test } from "@playwright/test";

test.describe("mobile public viewport smoke", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("public routes render cleanly at 390px without horizontal overflow or runtime errors", async ({
    page,
  }) => {
    const baseOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173").origin;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("response", (response) => {
      if (response.url().startsWith(baseOrigin) && response.status() >= 400) {
        errors.push(`http ${response.status()}: ${response.url()}`);
      }
    });

    for (const route of ["/", "/events", "/news", "/gallery"]) {
      const response = await page.goto(route, { waitUntil: "networkidle" });
      expect(response?.status(), `Unexpected status for ${route}`).toBe(200);
      await expect(page.locator("header").first()).toBeVisible();
      await expect(page.locator("main").first()).toBeVisible();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `Horizontal overflow on ${route} at 390px`).toBeLessThanOrEqual(1);
    }

    expect(errors).toEqual([]);
  });

  test("mobile navigation drawer opens and closes cleanly", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    const menuButton = page.getByRole("button", { name: /^(Meny|Menu|Valikko)$/i });
    await expect(menuButton).toBeVisible();
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");

    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");

    await page.keyboard.press("Escape");
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
  });
});
