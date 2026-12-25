import { expect, test } from "@playwright/test";
import { signInAsAdmin } from "./helpers/admin-auth";

/**
 * Expects the local D1 fixture in tests/e2e/admin-workflows.sql:
 *   node scripts/d1-exec.mjs --local --file tests/e2e/admin-workflows.sql
 */

test.describe("admin payments workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters subscription payments", async ({ page }) => {
    await page.goto("/admin/payments", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "Subscription payments", level: 1 }),
    ).toBeVisible();

    await page.getByLabel("Search").fill("Lifetime");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/payments\/?\?q=Lifetime$/);
    await expect(page.locator("tbody tr", { hasText: "E2E Lifetime" })).toHaveCount(1);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/payments\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("expired");
    await expect(page).toHaveURL(/status=expired/);
    const expiredRow = page.locator("tbody tr", { hasText: "E2E Annual" });
    await expect(expiredRow).toHaveCount(1);
    await expect(expiredRow).toContainText("Expired");
  });

  test("edits a payment and confirms delete", async ({ page }) => {
    await page.goto("/admin/payments/e2e_pay_1", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Admin", level: 1 })).toBeVisible();
    await expect(page.locator("#payment-amount")).toHaveValue("15.00");
    await expect(page.getByRole("checkbox", { name: /Non-expiring/ })).not.toBeChecked();

    await page.getByRole("button", { name: "Save payment" }).click();
    await expect(page.getByRole("status")).toContainText("Payment saved.");

    await page.getByRole("button", { name: "Delete payment" }).click();
    await expect(page.getByText("Permanently delete this payment?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this payment?")).toHaveCount(0);
  });

  test("opens the record payment form", async ({ page }) => {
    await page.goto("/admin/payments/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Record payment", level: 1 })).toBeVisible();
    await expect(page.locator("#new-payment-member")).toBeVisible();
    await expect(page.locator("#new-payment-sub")).toBeVisible();
    await expect(page.locator("#new-payment-paid")).toBeVisible();
    await expect(page.locator("#new-payment-amount")).toBeVisible();
    await expect(page.getByRole("button", { name: "Record payment" })).toBeVisible();
  });
});

test.describe("admin expenses workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters expense claims", async ({ page }) => {
    await page.goto("/admin/expenses", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Expense claims", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("E2E pending claim");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/expenses\/?\?q=E2E(?:\+|%20)pending(?:\+|%20)claim$/);
    await expect(page.getByRole("link", { name: "E2E pending claim", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/expenses\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("rejected");
    await expect(page).toHaveURL(/status=rejected/);
    await expect(page.getByRole("link", { name: "E2E rejected claim", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E pending claim", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByLabel("Signing").selectOption("signed");
    await expect(page).toHaveURL(/signed=signed/);
    await expect(page.getByRole("link", { name: "E2E approved claim", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E pending claim", exact: true })).toHaveCount(0);
  });

  test("edits, reviews, signs, pays, and undoes a claim", async ({ page }) => {
    await page.goto("/admin/expenses/e2e_claim_action", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E action claim", level: 1 })).toBeVisible();
    await expect(page.locator("#claim-recipient")).toHaveValue("E2E Action Recipient");
    await expect(page.locator("#claim-amount")).toHaveValue("10.00");

    await page.getByRole("button", { name: "Save claim" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Expense claim saved." }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Approve" }).first().click();
    await page.locator("#expense-step-decision-note").fill("Approved in E2E");
    await page
      .locator("form")
      .filter({ has: page.locator("#expense-step-decision-date") })
      .getByRole("button", { name: "Approve" })
      .click();
    await expect(page.getByRole("status").filter({ hasText: "Claim approved." })).toBeVisible();

    await page.getByRole("button", { name: "Sign claim" }).first().click();
    await page
      .locator("form")
      .filter({ hasText: "Active signature" })
      .getByRole("button", { name: "Sign claim" })
      .click();
    await expect(page.getByRole("status").filter({ hasText: "Claim signed." })).toBeVisible();
    await expect(page.getByText("This claim is signed and locked.")).toBeVisible();

    await page.getByRole("button", { name: "Mark paid" }).first().click();
    await page
      .locator("form")
      .filter({ has: page.locator("#expense-step-paid-date") })
      .getByRole("button", { name: "Mark paid" })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Claim marked as paid." }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Undo payment" }).click();
    await page.getByRole("button", { name: "Undo payment" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Payment undone." })).toBeVisible();

    await page.getByRole("button", { name: "Remove signature" }).click();
    await page.getByRole("button", { name: "Remove signature" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Signature cleared." })).toBeVisible();
  });

  test("locks a signed claim and shows receipts state", async ({ page }) => {
    await page.goto("/admin/expenses/e2e_claim_approved", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E approved claim", level: 1 })).toBeVisible();
    await expect(
      page.getByText(
        "This claim is signed and locked. Remove the signature before editing its values.",
      ),
    ).toBeVisible();
    await expect(page.locator("#claim-recipient")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "PDF" })).toBeVisible();
    await expect(page.getByText("No receipts attached.")).toBeVisible();
  });
});

test.describe("admin feedback workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters feedback submissions", async ({ page }) => {
    await page.goto("/admin/feedback", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Feedback", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("Alice");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/feedback\/?\?q=Alice$/);
    await expect(
      page.getByRole("link", { name: "alice.feedback@example.invalid", exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/feedback\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Contact").selectOption("anonymous");
    await expect(page).toHaveURL(/contact=anonymous/);
    await expect(
      page.getByRole("cell", { name: "E2E anonymous feedback", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "alice.feedback@example.invalid", exact: true }),
    ).toHaveCount(0);
  });

  test("opens one feedback submission", async ({ page }) => {
    await page.goto("/admin/feedback/e2e_fb_sub_2", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Anonymous feedback", level: 1 })).toBeVisible();
    await expect(page.getByText("E2E anonymous feedback")).toBeVisible();
  });

  test("manages feedback recipients with filters and add panel", async ({ page }) => {
    await page.goto("/admin/feedback/settings", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Feedback settings", level: 1 })).toBeVisible();

    await page.getByLabel("Search recipients").fill("two");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/recipientQ=two/);
    await expect(page.getByText("feedback-two@example.invalid")).toBeVisible();
    await expect(page.getByText("feedback-one@example.invalid")).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Recipient status").selectOption("paused");
    await expect(page).toHaveURL(/recipientActive=paused/);
    await expect(page.getByText("feedback-two@example.invalid")).toBeVisible();
    await expect(page.getByText("feedback-one@example.invalid")).toHaveCount(0);

    await page.getByRole("button", { name: "Add recipient" }).first().click();
    await expect(page.locator("#feedback-recipient-email")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#feedback-recipient-email")).toHaveCount(0);

    const row = page.locator("tbody tr", { hasText: "feedback-two@example.invalid" });
    await row.getByRole("button", { name: "Delete" }).click();
    await expect(row.getByText("Remove recipient?")).toBeVisible();
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByText("Remove recipient?")).toHaveCount(0);
  });

  test("edits feedback intro copy with a language switch", async ({ page }) => {
    await page.goto("/admin/feedback/settings", { waitUntil: "networkidle" });
    await expect(page.locator("#intro-text-sv")).toBeVisible();
    await expect(page.getByLabel(/^Intro text \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Intro language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.locator("#intro-text-en")).toBeVisible();
    await expect(page.getByLabel(/^Intro text \(/)).toHaveCount(1);
    await page.locator("#intro-text-en").fill("English feedback intro");
    await page.getByRole("button", { name: "Save intro settings" }).click();
    await expect(page.getByRole("status")).toContainText("Feedback intro text saved.");
  });
});

test.describe("admin harassment workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters harassment reports", async ({ page }) => {
    await page.goto("/admin/harassment", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Harassment reports", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Recipients", exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("Alice");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/harassment\/?\?q=Alice$/);
    await expect(
      page.getByRole("link", { name: "alice.report@example.invalid", exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/harassment\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("reviewed");
    await expect(page).toHaveURL(/status=reviewed/);
    await expect(page.getByRole("link", { name: "Anonymous", exact: true })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "alice.report@example.invalid", exact: true }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/harassment\/?$/);
    await page.getByLabel("Contact").selectOption("anonymous");
    await expect(page).toHaveURL(/contact=anonymous/);
    await expect(
      page.getByRole("link", { name: "bob.report@example.invalid", exact: true }),
    ).toHaveCount(0);
  });

  test("opens one report and toggles reviewed state", async ({ page }) => {
    await page.goto("/admin/harassment/e2e_har_rep_3", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "bob.report@example.invalid", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("E2E report from Bob")).toBeVisible();

    await page.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(page.getByRole("status")).toContainText("Report marked reviewed.");
    await expect(page.getByRole("button", { name: "Mark unreviewed" })).toBeVisible();
    await page.getByRole("button", { name: "Mark unreviewed" }).click();
    await expect(page.getByRole("status")).toContainText("Report marked unreviewed.");
    await expect(page.getByRole("button", { name: "Mark reviewed" })).toBeVisible();
  });

  test("manages harassment contact recipients with filters and add panel", async ({ page }) => {
    await page.goto("/admin/harassment/recipients", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "Harassment contact recipients", level: 1 }),
    ).toBeVisible();

    await page.getByLabel("Search recipients").fill("two");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/recipientQ=two/);
    await expect(page.getByText("harassment-two@example.invalid")).toBeVisible();
    await expect(page.getByText("harassment-one@example.invalid")).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Recipient status").selectOption("paused");
    await expect(page).toHaveURL(/recipientActive=paused/);
    await expect(page.getByText("harassment-two@example.invalid")).toBeVisible();
    await expect(page.getByText("harassment-one@example.invalid")).toHaveCount(0);

    await page.getByRole("button", { name: "Add recipient" }).first().click();
    await expect(page.locator("#harassment-recipient-email")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#harassment-recipient-email")).toHaveCount(0);

    const row = page.locator("tbody tr", { hasText: "harassment-two@example.invalid" });
    await row.getByRole("button", { name: "Delete" }).click();
    await expect(row.getByText("Remove recipient?")).toBeVisible();
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByText("Remove recipient?")).toHaveCount(0);
  });
});
