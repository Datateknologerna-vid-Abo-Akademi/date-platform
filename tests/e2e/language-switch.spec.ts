import { expect, test } from "@playwright/test";
import { defaultAssociationConfig } from "../../associations/default";

test("language is a saved preference without changing public URLs", async ({ page }) => {
  await page.goto("/news?source=language-test", { waitUntil: "networkidle" });
  const originalUrl = page.url();
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  const siteName =
    (await page.locator('meta[property="og:site_name"]').getAttribute("content")) ??
    defaultAssociationConfig.name;

  const header = page.locator("body > header");
  await header.getByRole("button", { name: "Språk" }).click();
  await header.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL(originalUrl);
  await expect(
    page.getByRole("main").getByRole("heading", { name: "News", exact: true }),
  ).toBeVisible();
  await expect(header.getByRole("link", { name: siteName })).toHaveAttribute("href", "/");
  await expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", /^\/login\?/);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await header.getByRole("button", { name: "Language" }).click();
  await header.getByRole("button", { name: "Svenska" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  await expect(page).toHaveURL(originalUrl);
});

test("language switcher stays open on desktop hover-then-click and closes on second click", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/news?source=language-hover-click", { waitUntil: "networkidle" });

  const header = page.locator("body > header");
  const trigger = header.getByRole("button", { name: "Språk" });

  // Hover long enough for mouseenter to commit open=true, then click the trigger.
  await trigger.hover();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await page.waitForTimeout(50);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(header.getByRole("button", { name: "English" })).toBeVisible();

  // A second deliberate click closes the pinned menu.
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");

  // Move away so hover resets, then perform a slower click (simulating CI event jitter).
  await page.mouse.move(0, 0);
  await page.waitForTimeout(180);
  await trigger.click({ delay: 30 });
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await header.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
