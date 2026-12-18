import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { loadAssociationsDirectory } from "../../associations/loader";
import { serveTestPdf } from "./publication-fixture";

const EXTERNAL_DIR = process.env.ASSOCIATIONS_DIR?.trim();
const EXTERNAL_CONFIGS = EXTERNAL_DIR ? loadAssociationsDirectory(EXTERNAL_DIR).configs : {};

const ASSOCIATIONS =
  Object.keys(EXTERNAL_CONFIGS).length > 0
    ? Object.values(EXTERNAL_CONFIGS).map((cfg) => ({
        id: cfg.id,
        expectedHeading:
          cfg.hero?.variant === "minimal-pattern" ? null : (cfg.hero?.title ?? cfg.name),
        hasSvgHero: Boolean(cfg.hero?.svgMarkup),
      }))
    : [{ id: "default", expectedHeading: "Example Student Association", hasSvgHero: false }];

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR;
if (SCREENSHOT_DIR) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function stubSlowExternalThirdParties(page: import("@playwright/test").Page) {
  await page.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith("https://cdn.example/")) {
      return route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG });
    }
    if (
      u.includes("lunchmenu.fi") ||
      u.includes("challenges.cloudflare.com") ||
      u.includes("fonts.googleapis.com") ||
      u.includes("fonts.gstatic.com") ||
      u.includes("cdnjs.cloudflare.com")
    ) {
      return route.abort();
    }
    return route.continue();
  });
}

for (const assoc of ASSOCIATIONS) {
  test(`desktop visual parity: ${assoc.id} (1440x900)`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubSlowExternalThirdParties(page);
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.addInitScript((id: string) => {
      window.localStorage.setItem(`cookie-consent:${id}`, "1");
    }, assoc.id);

    await page.goto(`/?assoc=${assoc.id}`, { waitUntil: "load" });
    await page.waitForTimeout(800);

    expect(pageErrors).toEqual([]);

    // Verify inline hero SVG is rendered and visible when the association provides one
    if (assoc.hasSvgHero) {
      const heroSvg = page.locator(`[data-hero-svg="${assoc.id}"] svg`);
      await expect(heroSvg).toBeVisible();
      const box = await heroSvg.boundingBox();
      expect(box).not.toBeNull();
      expect(box?.width ?? 0).toBeGreaterThan(100);
      expect(box?.height ?? 0).toBeGreaterThan(80);
    }

    if (assoc.expectedHeading) {
      await expect(page.locator("main h1").first()).toContainText(assoc.expectedHeading);
    }

    if (assoc.id === "pulterit") {
      await expect(page.locator("html")).toHaveAttribute("lang", "fi");
      await expect(page.locator("main")).toContainText("Uutiset");
      await expect(page.locator("main")).toContainText("Tapahtumat");
      const cookie = await page.evaluate(() => document.cookie);
      expect(cookie).not.toContain("PARAGLIDE_LOCALE=sv");
    }

    if (assoc.id === "impuls") {
      await expect(page.locator("body > header img").first()).toHaveClass(/rounded-full/);
    }

    if (assoc.id === "sf") {
      const logoFont = await page
        .locator("body > header a span")
        .first()
        .evaluate((el) => getComputedStyle(el).fontFamily);
      expect(logoFont.toLowerCase()).toContain("cinzel");
    }

    // Verify zero horizontal overflow and zero broken images
    const layoutMetrics = await page.evaluate(() => {
      const brokenImages = Array.from(document.querySelectorAll("img"))
        .filter((img) => {
          const style = getComputedStyle(img);
          if (style.display === "none" || style.visibility === "hidden") return false;
          return !img.complete || img.naturalWidth === 0;
        })
        .map((img) => img.getAttribute("src") ?? "(no-src)");
      return {
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        brokenImages,
      };
    });

    expect(layoutMetrics.overflowX).toBeLessThanOrEqual(0);
    expect(layoutMetrics.brokenImages).toEqual([]);

    // Footer renders cleanly with contact email
    await expect(page.locator("footer")).toBeVisible();

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${assoc.id}-desktop.png`),
        fullPage: true,
      });
    }
  });
}

for (const assoc of ASSOCIATIONS) {
  test(`mobile responsive parity: ${assoc.id} (375x812)`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await stubSlowExternalThirdParties(page);
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.addInitScript((id: string) => {
      window.localStorage.setItem(`cookie-consent:${id}`, "1");
    }, assoc.id);

    await page.goto(`/?assoc=${assoc.id}`, { waitUntil: "load" });
    await page.waitForTimeout(800);

    expect(pageErrors).toEqual([]);

    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowX).toBeLessThanOrEqual(0);

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${assoc.id}-mobile.png`),
        fullPage: true,
      });
    }

    // Account access stays visible even when no content menu has been configured.
    await expect(page.locator('body > header a[href^="/login"]')).toBeVisible();
  });
}

test("subpages render cleanly inside themed surfaces with zero overflow", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    window.localStorage.setItem("cookie-consent:date", "1");
  });

  for (const route of [
    "/events",
    "/news",
    "/polls",
    "/booking",
    "/signup",
    "/forms",
    "/social/harassment",
  ]) {
    await page.goto(`${route}?assoc=date`, { waitUntil: "networkidle" });
    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowX).toBeLessThanOrEqual(0);
    await expect(page.locator("main h1").first()).toBeVisible();

    if (SCREENSHOT_DIR && (route === "/events" || route === "/news" || route === "/signup")) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `date-${route.slice(1)}-desktop.png`),
        fullPage: true,
      });
    }
  }

  // Guests must sign in before viewing a members-only event.
  await page.goto("/events/host-sitz?assoc=date", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(
    (url) => url.pathname === "/login" && url.searchParams.get("redirect") === "/events/host-sitz",
  );
  await expect(page.locator("#login-identifier")).toBeVisible();

  await page.goto("/events/e2e-event-published?assoc=date", { waitUntil: "networkidle" });
  await expect(page.locator("main")).toContainText("Event body");
  await expect(page.locator("main")).not.toContainText("Slug:");
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "date-event-detail-desktop.png"),
      fullPage: true,
    });
  }
});

test("signature art-directed pages render with zero errors and zero overflow", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.addInitScript(() => {
    window.localStorage.setItem("cookie-consent:date", "1");
    window.localStorage.setItem("cookie-consent:kk", "1");
    window.localStorage.setItem("cookie-consent:pulterit", "1");
  });

  // 1. KK April Fools throwback takeover
  await page.goto("/?assoc=kk&april=1", { waitUntil: "networkidle" });
  await expect(page.getByText("Glad 1 April, önskar DaTe")).toBeVisible();
  await expect(page.locator("header nav")).toHaveCount(0);
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-kk-april-fools.png"),
      fullPage: true,
    });
  }

  // 2. KK Lucia crimson + snow takeover
  await page.goto("/lucia?assoc=kk", { waitUntil: "networkidle" });
  await expect(page.getByText("Lucia - Kemistklubben vid Åbo Akademi")).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-kk-lucia.png"),
      fullPage: true,
    });
  }

  // 3. DaTe Årsfest flagship gala shell
  await page.goto("/events/arsfest-27?assoc=date", { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Välkommen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Anmälan" })).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-date-arsfest.png"),
      fullPage: true,
    });
  }
  await page.getByRole("button", { name: "Anmälan" }).click();
  await expect(page.locator("main")).toContainText("Förnamn");
  const avecCheckbox = page.locator("#reg-avec");
  if ((await avecCheckbox.count()) > 0) {
    await avecCheckbox.check();
    await expect(page.locator("#avec-information")).toBeVisible();
  }

  // 4. Tomtejakt & Wappmiddag seasonal theme previews
  await page.goto("/events/arsfest-27?assoc=date&theme=tomtejakt", { waitUntil: "networkidle" });
  await expect(page.locator(".tomte-tree-glow").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Årsfest", level: 1 })).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-tomtejakt.png"),
      fullPage: true,
    });
  }

  await page.goto("/events/arsfest-27?assoc=kk&theme=wappmiddag", { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Välkommen" })).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-wappmiddag.png"),
      fullPage: true,
    });
  }

  // 5. Publications custom PDF stage viewer (dark DaTe + light stone Pulterit)
  await serveTestPdf(page);
  await page.goto("/publications/reader-test?assoc=date", { waitUntil: "networkidle" });
  await page.getByText("Test issue", { exact: true }).click();
  await expect(page.getByRole("toolbar", { name: "PDF-verktyg" })).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-publications-viewer.png"),
      fullPage: true,
    });
  }

  await page.goto("/publications/reader-test?assoc=pulterit", { waitUntil: "networkidle" });
  await page.getByText("Test issue", { exact: true }).click();
  await expect(page.getByRole("toolbar", { name: "PDF-verktyg" })).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-publications-pulterit.png"),
      fullPage: true,
    });
  }

  // 6. Gallery album & full-screen lightbox
  await page.goto("/gallery/e2e-album?assoc=date", { waitUntil: "networkidle" });
  await expect(page.locator("main h1").first()).toBeVisible();
  await page.getByRole("button", { name: /E2E First photo/ }).click();
  const lightbox = page.getByRole("dialog", { name: "Bildvisning" });
  await expect(lightbox).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-gallery-lightbox.png"),
      fullPage: false,
    });
  }
  await page.keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0);

  // 7. Digital Membership Card (Medlemspass)
  await page.goto("/members/cert?assoc=date", { waitUntil: "networkidle" });
  await expect(page.locator("h1").first()).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "sig-medlemspass.png"),
      fullPage: true,
    });
  }

  expect(pageErrors).toEqual([]);
});

test("booking room detail, slug lookup, cancel page, and header hover dropdowns work", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.addInitScript(() => {
    window.localStorage.setItem("cookie-consent:date", "1");
  });

  // 1. Booking index -> click room -> room detail page renders (not shadowed by /booking layout)
  await page.goto("/booking?assoc=date", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-surface", "dark");
  const bookingSurfaceToken = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--assoc-surface").trim(),
  );
  expect(bookingSurfaceToken).toBe("#202020");
  await expect(page.locator("main h1")).toBeVisible();
  await page.getByRole("link", { name: /E2E Grand Hall/i }).click();
  await expect(page).toHaveURL(/\/booking\/e2e-grand/);
  await expect(page.locator("main h1")).toContainText("E2E Grand Hall");
  await expect(page.locator("#booking-code")).toBeVisible();
  await expect(page.locator("#booking-title")).toHaveCount(0);

  // Verify KK keeps light subpage surfaces while Impuls uses dark navy surfaces
  await page.goto("/events?assoc=kk", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-surface", "light");
  const kkSurfaceToken = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--assoc-surface").trim(),
  );
  expect(kkSurfaceToken).toBe("#ffffff");

  await page.goto("/events?assoc=impuls", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-surface", "dark");
  const impulsSurfaceToken = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--assoc-surface").trim(),
  );
  expect(impulsSurfaceToken).toBe("#132744");

  // 2. Direct load by room ID and by slug do not redirect back to /booking
  await page.goto("/booking/e2e_room_grand?assoc=date", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/booking\/e2e_room_grand/);
  await expect(page.locator("main h1")).toContainText("E2E Grand Hall");

  await page.goto("/booking/e2e-grand?assoc=date", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/booking\/e2e-grand/);
  await expect(page.locator("main h1")).toContainText("E2E Grand Hall");

  // 3. Cancel/manage by code page renders cleanly
  await page.goto("/booking/cancel?assoc=date", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/booking\/cancel/);
  await expect(page.locator("main h1")).toContainText("Hantera bokning med kod");

  // 4. Desktop header hover opens dropdown without expanding header height
  const header = page.locator("body > header").first();
  const initialBox = await header.boundingBox();
  expect(initialBox).not.toBeNull();
  expect(initialBox?.height ?? 999).toBeLessThan(90);

  const langBtn = header.getByRole("button", { name: /språk|language/i });
  await langBtn.hover();
  await expect(langBtn).toHaveAttribute("aria-expanded", "true");
  const afterHoverBox = await header.boundingBox();
  expect(afterHoverBox?.height ?? 999).toBeLessThan(90);

  // If nav dropdown groups exist in DB, hovering opens floating menu without shifting header height
  const firstDropdownBtn = header.locator("nav button[aria-expanded]").first();
  if ((await firstDropdownBtn.count()) > 0) {
    await firstDropdownBtn.hover();
    await expect(firstDropdownBtn).toHaveAttribute("aria-expanded", "true");
    const boxWithNavOpen = await header.boundingBox();
    expect(boxWithNavOpen?.height ?? 999).toBeLessThan(90);
  }

  expect(pageErrors).toEqual([]);
});
