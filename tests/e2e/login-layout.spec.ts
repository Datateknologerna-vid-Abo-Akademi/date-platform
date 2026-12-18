import { expect, test } from "@playwright/test";

for (const width of [390, 1280]) {
  test(`login has one panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/login");

    const main = page.getByRole("main");
    const form = main.locator("form");
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(form.locator('[autocomplete="username"]')).toBeVisible();
    await expect(form.locator('[autocomplete="current-password"]')).toBeVisible();

    const layout = await form.evaluate((element) => {
      let panels = 0;
      for (
        let node = element.parentElement;
        node && node.tagName !== "BODY";
        node = node.parentElement
      ) {
        if (getComputedStyle(node).backgroundColor !== "rgba(0, 0, 0, 0)") panels++;
      }
      return { panels, overflow: document.documentElement.scrollWidth > window.innerWidth };
    });
    expect(layout).toEqual({ panels: 1, overflow: false });
  });
}
