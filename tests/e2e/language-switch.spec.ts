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
