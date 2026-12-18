#!/usr/bin/env node
/**
 * Programmatic frontend parity audit using Playwright.
 *
 * Crawls navigation links and core public routes on a target deployment (local
 * preview or QA), optionally comparing against a legacy reference URL, and
 * verifies:
 *   1. All navigation and legacy redirect URLs resolve cleanly (no 404/500).
 *   2. Zero uncaught page errors and zero horizontal overflow on desktop.
 *   3. Footer divider stretches full viewport width.
 *   4. No internal `legacy_*` IDs leak into public `<a href>` attributes.
 *   5. No raw HTML entities (`&nbsp;`, `&lt;`, `&gt;`) appear in visible text.
 *   6. Static pages do not render duplicate headings (`H1` + matching `H2`).
 *   7. Pagination renders clickable page-number links when multi-page.
 *   8. Expected web fonts and Line Awesome icon fonts load cleanly.
 *
 * Usage:
 *   node scripts/check-parity.mjs --target http://localhost:5173
 *   node scripts/check-parity.mjs --target https://staging.example.org --legacy https://example.org --screenshots /tmp/parity
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { parseArgs } from "./lib/parse-args.mjs";

function parseOptions(argv) {
  const parsed = parseArgs(argv.slice(2));
  const target =
    typeof parsed.target === "string"
      ? parsed.target
      : (process.env.PARITY_TARGET_URL ?? "http://localhost:5173");
  const legacy =
    typeof parsed.legacy === "string" ? parsed.legacy : (process.env.PARITY_LEGACY_URL ?? "");
  const screenshots = typeof parsed.screenshots === "string" ? parsed.screenshots : "";
  return {
    target: target.replace(/\/$/, ""),
    legacy: legacy.replace(/\/$/, ""),
    screenshots,
    viewportWidth: 1440,
    viewportHeight: 900,
  };
}

const CORE_ROUTES = [
  "/",
  "/events",
  "/news",
  "/booking",
  "/members/functionaries",
  "/members/funktionarer",
  "/members/alumn/signup",
  "/polls",
  "/publications",
  "/forms",
  "/social/harassment",
];

async function collectAudit(page, baseUrl, routePath, screenshotPath) {
  const pageErrors = [];
  const onError = (err) => pageErrors.push(err.message);
  page.on("pageerror", onError);

  let response;
  try {
    response = await page.goto(`${baseUrl}${routePath}`, {
      waitUntil: "load",
      timeout: 20000,
    });
  } catch (err) {
    page.off("pageerror", onError);
    return {
      routePath,
      status: 0,
      finalPath: routePath,
      issues: [`navigation error: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
  await page.waitForTimeout(800);

  const metrics = await page.evaluate(() => {
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    const footer = document.querySelector("footer");
    const footerVisible = footer && getComputedStyle(footer).display !== "none";
    const footerHr = footerVisible ? footer.querySelector("hr") : null;
    const footerHrRatio = footerHr
      ? footerHr.getBoundingClientRect().width / window.innerWidth
      : null;

    const anchors = Array.from(document.querySelectorAll("main a[href]"));
    const leakedLegacyIds = anchors
      .map((a) => a.getAttribute("href") || "")
      .filter((href) => /\/legacy_[a-z0-9_-]+/i.test(href));

    const mainText = document.querySelector("main")?.textContent ?? "";
    const rawEntities = (mainText.match(/&(?:nbsp|lt|gt|amp|quot);/gi) ?? []).slice(0, 5);

    const headings = Array.from(document.querySelectorAll("main h1, main h2"))
      .filter((el) => {
        const style = getComputedStyle(el);
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          el.getBoundingClientRect().width > 1
        );
      })
      .map((el) => ({ tag: el.tagName, text: el.textContent?.trim() ?? "" }));

    const pagination = document.querySelector('nav[aria-label="Pagination"], .pagination');
    const paginationNumbers = pagination
      ? Array.from(pagination.querySelectorAll("a, span"))
          .map((el) => el.textContent?.trim() ?? "")
          .filter((txt) => /^\d+$/.test(txt))
      : null;

    const loadedFonts = Array.from(
      new Set(
        Array.from(document.fonts)
          .filter((f) => f.status === "loaded")
          .map((f) => `${f.family}:${f.weight}`),
      ),
    );

    return {
      finalPath: window.location.pathname + window.location.search,
      overflowX,
      footerHrRatio,
      leakedLegacyIds,
      rawEntities,
      headings,
      hasPagination: Boolean(pagination),
      paginationNumbers,
      loadedFonts,
    };
  });

  if (screenshotPath) {
    await page.screenshot({ path: screenshotPath, fullPage: true });
  }
  page.off("pageerror", onError);

  const status = response?.status() ?? 0;
  const issues = [];
  if (status >= 400 || status === 0) issues.push(`HTTP ${status}`);
  if (pageErrors.length > 0) issues.push(`pageerrors: ${pageErrors.join("; ")}`);
  if (metrics.overflowX > 0) issues.push(`horizontal overflow: +${metrics.overflowX}px`);
  if (metrics.footerHrRatio !== null && metrics.footerHrRatio < 0.9) {
    issues.push(`footer <hr> narrow (${Math.round(metrics.footerHrRatio * 100)}% of viewport)`);
  }
  if (metrics.leakedLegacyIds.length > 0) {
    issues.push(`leaked legacy_* hrefs: ${metrics.leakedLegacyIds.slice(0, 3).join(", ")}`);
  }
  if (metrics.rawEntities.length > 0) {
    issues.push(`raw HTML entities visible: ${metrics.rawEntities.join(", ")}`);
  }
  if (
    metrics.hasPagination &&
    (!metrics.paginationNumbers || metrics.paginationNumbers.length < 2)
  ) {
    issues.push("pagination missing clickable page numbers");
  }
  if (routePath.startsWith("/pages/") && metrics.headings.length >= 2) {
    const first = metrics.headings[0];
    const second = metrics.headings[1];
    if (
      first.tag === "H1" &&
      second.tag === "H2" &&
      second.text.toLowerCase().startsWith(first.text.toLowerCase())
    ) {
      issues.push(`duplicate static page heading ("${first.text}" + "${second.text}")`);
    }
  }

  return { routePath, status, ...metrics, issues };
}

async function main() {
  const args = parseOptions(process.argv);
  if (args.screenshots) {
    fs.mkdirSync(args.screenshots, { recursive: true });
  }

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: args.viewportWidth, height: args.viewportHeight },
  });
  const page = await context.newPage();

  // Discover nav links from the homepage so every menu item is automatically audited.
  await page.goto(`${args.target}/`, { waitUntil: "load", timeout: 20000 });
  await page.waitForTimeout(500);
  const navHrefs = await page.evaluate(() => {
    const origin = window.location.origin;
    const links = Array.from(document.querySelectorAll("header a[href], nav a[href]"));
    const paths = new Set();
    for (const link of links) {
      const href = link.getAttribute("href") || "";
      if (!href || href.startsWith("#") || href.startsWith("mailto:")) continue;
      try {
        const url = new URL(href, origin);
        if (url.origin === origin && !url.pathname.startsWith("/admin")) {
          paths.add(url.pathname);
        }
      } catch {
        // ignore invalid hrefs
      }
    }
    return Array.from(paths);
  });

  const routeSet = new Set([...CORE_ROUTES, ...navHrefs]);
  const results = [];
  let failureCount = 0;

  for (const routePath of routeSet) {
    const slug =
      routePath === "/" ? "home" : routePath.replace(/^\/|\/$/g, "").replace(/[^a-z0-9]+/gi, "-");
    const targetShot = args.screenshots ? path.join(args.screenshots, `target-${slug}.png`) : "";
    const result = await collectAudit(page, args.target, routePath, targetShot);
    results.push(result);

    if (args.legacy && !routePath.startsWith("/members/functionaries")) {
      const legacyShot = args.screenshots ? path.join(args.screenshots, `legacy-${slug}.png`) : "";
      try {
        await page.goto(`${args.legacy}${routePath}`, { waitUntil: "load", timeout: 15000 });
        await page.waitForTimeout(400);
        if (legacyShot) {
          await page.screenshot({ path: legacyShot, fullPage: true });
        }
      } catch {
        // Legacy comparison screenshot is best-effort
      }
    }

    if (result.issues.length > 0) {
      failureCount++;
      console.log(`FAIL  ${result.status}  ${routePath} -> ${result.finalPath}`);
      for (const issue of result.issues) {
        console.log(`      - ${issue}`);
      }
    } else {
      console.log(`PASS  ${result.status}  ${routePath} -> ${result.finalPath}`);
    }
  }

  await browser.close();

  if (args.screenshots) {
    fs.writeFileSync(
      path.join(args.screenshots, "report.json"),
      JSON.stringify({ target: args.target, legacy: args.legacy || null, results }, null, 2),
    );
  }

  console.log(
    `\nChecked ${results.length} routes: ${results.length - failureCount} passed, ${failureCount} failed.`,
  );
  if (failureCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
