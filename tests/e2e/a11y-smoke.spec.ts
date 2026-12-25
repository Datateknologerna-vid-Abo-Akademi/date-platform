import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const WCAG_21_AA_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const BLOCKING_IMPACTS = new Set(["serious", "critical"]);
const PUBLIC_ROUTES = ["/", "/events", "/news", "/gallery", "/login"] as const;

type AxeViolation = Awaited<ReturnType<AxeBuilder["analyze"]>>["violations"][number];

function formatViolations(route: string, violations: AxeViolation[]): string {
  return [
    `Found ${violations.length} serious/critical WCAG 2.1 A/AA violation(s) on ${route}:`,
    ...violations.map((violation) => {
      const nodeDetails = violation.nodes
        .map((node) => {
          const selectors = node.target.map((part) => String(part)).join(", ");
          const summaryLines = (node.failureSummary ?? "No failure summary provided.")
            .split("\n")
            .map((line) => `      ${line}`)
            .join("\n");
          return `    - Target: ${selectors}\n${summaryLines}`;
        })
        .join("\n");

      return [
        `  [${violation.impact ?? "unknown"}] ${violation.id}: ${violation.help}`,
        `    Help: ${violation.helpUrl}`,
        nodeDetails,
      ].join("\n");
    }),
  ].join("\n");
}

for (const route of PUBLIC_ROUTES) {
  test(`public page ${route} has no serious or critical WCAG 2.1 A/AA violations`, async ({
    page,
  }) => {
    // Settle CSS fade-in animations (such as hero entrance fades) before sampling
    // computed contrast so axe checks the readable resting state rather than mid-fade opacity.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const response = await page.goto(route, { waitUntil: "networkidle" });
    expect(response?.ok(), `Expected ${route} to return an OK HTTP status`).toBeTruthy();
    await expect(page.locator("main")).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
    const blockingViolations = results.violations.filter(
      (violation) => violation.impact !== null && BLOCKING_IMPACTS.has(violation.impact ?? ""),
    );

    expect(blockingViolations, formatViolations(route, blockingViolations)).toEqual([]);
  });
}
