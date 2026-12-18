import { expect, test } from "@playwright/test";

test("public homepage and health endpoint respond cleanly", async ({ page, request }) => {
  const health = await request.get("/api/v1/health");
  expect(health.ok()).toBeTruthy();

  await page.goto("/");
  await expect(page.locator("header").first()).toBeVisible();
  await expect(page.locator("footer")).toBeVisible();
});
