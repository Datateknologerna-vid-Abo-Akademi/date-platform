import { expect, test } from "@playwright/test";
import { signInAsAdmin } from "./helpers/admin-auth";

/**
 * Expects the local D1 fixture in tests/e2e/admin-workflows.sql:
 *   node scripts/d1-exec.mjs --local --file tests/e2e/admin-workflows.sql
 */

test.describe("admin members workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("searches members and shows gated bulk controls", async ({ page }) => {
    await page.goto("/admin/members", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Members", level: 1 })).toBeVisible();
    await page.getByLabel("Search").fill("e2e-admin");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/q=e2e-admin/);
    const row = page.locator("tbody tr", { hasText: "E2E Admin" });
    await expect(row).toBeVisible();

    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await expect(page.getByLabel("Status")).toBeVisible();
    await expect(page.getByLabel("Membership")).toBeVisible();

    await row.getByRole("checkbox").check();
    await expect(page.getByRole("button", { name: "Activate", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Grant", exact: true })).toBeVisible();
  });
});

test.describe("admin functionaries workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters functionary roles", async ({ page }) => {
    await page.goto("/admin/functionaries", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Functionaries", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Assignments", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "History", exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("Tutor");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/functionaries\/?\?q=Tutor$/);
    await expect(page.getByRole("link", { name: "E2E Tutor", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/functionaries\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#functionary-role-section").selectOption("board");
    await expect(page).toHaveURL(/section=board/);
    await expect(page.getByRole("link", { name: "E2E Chairperson", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Tutor", exact: true })).toHaveCount(0);
  });

  test("edits a role with a language switch and confirmed delete", async ({ page }) => {
    await page.goto("/admin/functionaries/e2e_role_chair", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Chairperson", level: 1 })).toBeVisible();
    await expect(page.locator("#role-title-sv")).toHaveValue("E2E Chairperson");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Title language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.locator("#role-title-en")).toHaveValue("E2E Chair");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await expect(page.getByRole("checkbox", { name: /Board role/ })).toBeChecked();

    await page.getByRole("button", { name: "Save role" }).click();
    await expect(page.getByRole("status")).toContainText("Role saved.");

    await page.getByRole("button", { name: "Delete role" }).click();
    await expect(
      page.getByText("Permanently delete this role and all its assignments"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByText("Permanently delete this role and all its assignments"),
    ).toHaveCount(0);
  });

  test("opens the new role form with a language switch", async ({ page }) => {
    await page.goto("/admin/functionaries/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New role", level: 1 })).toBeVisible();
    await expect(page.locator("#new-role-title-sv")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Title language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.locator("#new-role-title-fi")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
  });

  test("lists, searches, and filters functionary assignments", async ({ page }) => {
    await page.goto("/admin/functionaries/assignments", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Assignments", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Guest Tutor");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/functionaries\/assignments\/?\?q=Guest\+Tutor$/);
    await expect(page.locator("tbody").getByText("E2E Guest Tutor", { exact: true })).toBeVisible();
    await expect(page.locator("tbody").getByText("E2E Admin", { exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/functionaries\/assignments\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Year").selectOption("2025");
    await expect(page).toHaveURL(/year=2025/);
    await expect(page.locator("tbody tr", { hasText: "E2E Admin" })).toHaveCount(1);
    await expect(page.getByText("E2E Committee Person", { exact: true })).toBeVisible();
    await expect(page.getByText("E2E Guest Tutor", { exact: true })).toHaveCount(0);

    const row = page.locator("tbody tr", { hasText: "E2E Committee Person" });
    await row.getByRole("button", { name: "Delete" }).click();
    await expect(row.getByText("Delete assignment?")).toBeVisible();
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByText("Delete assignment?")).toHaveCount(0);
  });

  test("opens the add assignment form", async ({ page }) => {
    await page.goto("/admin/functionaries/assignments/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Add assignment", level: 1 })).toBeVisible();
    await expect(page.locator("#new-assignment-role")).toBeVisible();
    await expect(page.locator("#new-assignment-member")).toBeVisible();
    await expect(page.locator("#new-assignment-name")).toBeVisible();
    await expect(page.locator("#new-assignment-year")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add assignment" })).toBeVisible();
  });

  test("shows one member functionary history with a language switch", async ({ page }) => {
    await page.goto("/admin/functionaries/history?memberId=e2e_admin", {
      waitUntil: "networkidle",
    });
    await expect(
      page.getByRole("heading", { name: "Functionary history", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("#functionary-history-member")).toHaveValue("e2e_admin");
    await expect(page.getByRole("cell", { name: "E2E Chairperson" })).toHaveCount(2);
    await page
      .getByRole("tablist", { name: "Role title language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByRole("cell", { name: "E2E Chair" })).toHaveCount(2);
  });
});

test.describe("admin alumni workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("manages alumni mailing recipients with search and confirmed delete", async ({ page }) => {
    await page.goto("/admin/alumni", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Alumni", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Submissions", exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("two");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/alumni\/?\?q=two$/);
    await expect(page.getByText("e2e-alumni-two@example.invalid")).toBeVisible();
    await expect(page.getByText("e2e-alumni-one@example.invalid")).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/alumni\/?$/);

    await page.getByRole("button", { name: "Add address" }).first().click();
    await expect(page.getByLabel("Email")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Email")).toHaveCount(0);

    const row = page.locator("tbody tr", { hasText: "e2e-alumni-one@example.invalid" });
    await row.getByRole("button", { name: "Delete" }).click();
    await expect(row.getByText("Remove recipient?")).toBeVisible();
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByText("Remove recipient?")).toHaveCount(0);
  });

  test("lists, searches, and filters alumni submissions", async ({ page }) => {
    await page.goto("/admin/alumni/submissions", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Alumni submissions", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Alice");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/alumni\/submissions\/?\?q=Alice$/);
    await expect(page.getByRole("link", { name: "E2E Alumni Alice", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/alumni\/submissions\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Sync state").selectOption("pending");
    await expect(page).toHaveURL(/sync=pending/);
    await expect(page.getByRole("link", { name: "E2E Alumni Bob", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Alumni Alice", exact: true })).toHaveCount(0);
  });

  test("opens one submission and marks it synced", async ({ page }) => {
    await page.goto("/admin/alumni/submissions/e2e_submission_3", {
      waitUntil: "networkidle",
    });
    await expect(page.getByRole("heading", { name: "E2E Alumni Carol", level: 1 })).toBeVisible();
    await expect(page.getByText("No extra fields were submitted.")).toBeVisible();
    await page.getByRole("button", { name: "Mark synced" }).click();
    await expect(page.getByRole("status")).toContainText("Submission marked synced.");
    await expect(page.getByRole("button", { name: "Mark synced" })).toHaveCount(0);
    await expect(page.getByText("Synced", { exact: true }).first()).toBeVisible();
  });
});

test.describe("admin membership types workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters membership types", async ({ page }) => {
    await page.goto("/admin/membership-types", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Membership types", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Senior");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/membership-types\/?\?q=Senior$/);
    await expect(page.getByRole("link", { name: "E2E Senior", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/membership-types\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Permission profile").selectOption("ordinary");
    await expect(page).toHaveURL(/profile=ordinary/);
    await expect(page.getByRole("link", { name: "E2E Member", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Senior", exact: true })).toHaveCount(0);
  });

  test("edits a membership type and confirms delete", async ({ page }) => {
    await page.goto("/admin/membership-types/e2e_mt_senior", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Senior", level: 1 })).toBeVisible();
    await expect(page.locator("#membership-type-name")).toHaveValue("E2E Senior");
    await expect(page.locator("#membership-type-profile")).toHaveValue("senior");

    await page.getByRole("button", { name: "Save membership type" }).click();
    await expect(page.getByRole("status")).toContainText("Membership type saved.");

    await page.getByRole("button", { name: "Delete membership type" }).click();
    await expect(page.getByText("Permanently delete this membership type?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this membership type?")).toHaveCount(0);
  });

  test("opens the new membership type form", async ({ page }) => {
    await page.goto("/admin/membership-types/new", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "New membership type", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("#new-membership-type-name")).toBeVisible();
    await expect(page.locator("#new-membership-type-profile")).toHaveValue("ordinary");
    await expect(page.getByRole("button", { name: "Create membership type" })).toBeVisible();
  });
});

test.describe("admin subscriptions workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters subscription plans", async ({ page }) => {
    await page.goto("/admin/subscriptions", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Subscriptions", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Lifetime");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/subscriptions\/?\?q=Lifetime$/);
    await expect(page.getByRole("link", { name: "E2E Lifetime", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/subscriptions\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Expiry").selectOption("lifetime");
    await expect(page).toHaveURL(/expiry=lifetime/);
    await expect(page.getByRole("link", { name: "E2E Lifetime", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Annual", exact: true })).toHaveCount(0);
  });

  test("edits a subscription plan and confirms delete", async ({ page }) => {
    await page.goto("/admin/subscriptions/e2e_sub_unused", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Monthly", level: 1 })).toBeVisible();
    await expect(page.locator("#subscription-name")).toHaveValue("E2E Monthly");
    await expect(page.locator("#subscription-price")).toHaveValue("5.00");
    await expect(page.getByRole("checkbox", { name: /Expires/ })).toBeChecked();

    await page.getByRole("button", { name: "Save subscription" }).click();
    await expect(page.getByRole("status")).toContainText("Subscription saved.");

    await page.getByRole("button", { name: "Delete subscription" }).click();
    await expect(page.getByText("Permanently delete this subscription plan?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this subscription plan?")).toHaveCount(0);
  });

  test("opens the new subscription form", async ({ page }) => {
    await page.goto("/admin/subscriptions/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New subscription", level: 1 })).toBeVisible();
    await expect(page.locator("#new-subscription-name")).toBeVisible();
    await expect(page.locator("#new-subscription-price")).toHaveValue("10.00");
    await expect(page.getByRole("checkbox", { name: /Expires/ })).toBeChecked();
    await expect(page.getByRole("button", { name: "Create subscription" })).toBeVisible();
  });
});

test.describe("admin staff groups workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters staff groups", async ({ page }) => {
    await page.goto("/admin/settings/groups", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Staff groups", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Custom");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/groups\/?\?q=Custom$/);
    await expect(page.getByRole("link", { name: "E2E Custom Group", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/settings\/groups\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Type").selectOption("system");
    await expect(page).toHaveURL(/kind=system/);
    await expect(page.getByRole("link", { name: "E2E System Group", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Custom Group", exact: true })).toHaveCount(0);
  });

  test("opens a staff group change route", async ({ page }) => {
    await page.goto("/admin/settings/groups/e2e_group_custom", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Custom Group", level: 1 })).toBeVisible();
    await expect(page.locator("#group-name")).toHaveValue("E2E Custom Group");
    await expect(page.locator("#group-desc")).toHaveValue("E2E custom group description");
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
    await page.locator("#group-member-search").fill("E2E Admin");
    await page.getByRole("button", { name: "Search members" }).click();
    const results = page.getByRole("list", { name: "Member search results" });
    await expect(results).toBeVisible();
    await expect(results.getByRole("button", { name: "Add" })).toBeVisible();
  });

  test("opens the new staff group form", async ({ page }) => {
    await page.goto("/admin/settings/groups/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New staff group", level: 1 })).toBeVisible();
    await expect(page.locator("#new-staff-group-name")).toBeVisible();
    await expect(page.locator("#new-staff-group-description")).toBeVisible();
    await expect(
      page.getByText(
        "Granting any action permission on the next screen gives members access to the control panel.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Create group" })).toBeVisible();
  });
});

test.describe("admin permissions and audit workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("searches and filters the permission catalogue", async ({ page }) => {
    await page.goto("/admin/settings/permissions", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "Permission catalogue", level: 1 }),
    ).toBeVisible();

    await page.getByLabel("Search").fill("events.event.view");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/permissions\/?\?q=events\.event\.view$/);
    await expect(page.getByText("events.event.view", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E System Group", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#permission-area-filter").selectOption("events");
    await expect(page).toHaveURL(/area=events/);
    await expect(page.getByText("events.event.view", { exact: true }).first()).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.locator("#permission-kind-filter").selectOption("scope");
    await expect(page).toHaveURL(/kind=scope/);
    await expect(
      page.getByText("members.member.manage_lifetime", { exact: true }).first(),
    ).toBeVisible();
  });

  test("searches and filters the admin audit log", async ({ page }) => {
    await page.goto("/admin/settings/audit", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Admin audit log", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("E2E created");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/audit\/?\?q=E2E(?:\+|%20)created$/);
    await expect(page.getByText("E2E created group", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#audit-action-filter").selectOption("group.create");
    await expect(page).toHaveURL(/action=group\.create/);
    await expect(page.getByText("E2E created group", { exact: true })).toBeVisible();
    await expect(page.getByText("E2E reset password", { exact: true })).toHaveCount(0);

    await page.locator("#audit-target-filter").selectOption("staff_group");
    await expect(page).toHaveURL(/targetType=staff_group/);
    await expect(page.getByText("E2E created group", { exact: true })).toBeVisible();
  });
});

test.describe("admin agent access workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters OAuth clients", async ({ page }) => {
    await page.goto("/admin/settings/agent-access/clients", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "OAuth clients", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Public");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/agent-access\/clients\/?\?q=Public$/);
    await expect(page.getByRole("link", { name: "E2E Public Client", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#oauth-client-kind-filter").selectOption("confidential");
    await expect(page).toHaveURL(/kind=confidential/);
    await expect(
      page.getByRole("link", { name: "E2E Confidential Client", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Public Client", exact: true })).toHaveCount(0);
  });

  test("edits an OAuth client and confirms delete", async ({ page }) => {
    await page.goto("/admin/settings/agent-access/clients/e2e_oauth_public", {
      waitUntil: "networkidle",
    });
    await expect(page.getByRole("heading", { name: "E2E Public Client", level: 1 })).toBeVisible();
    await expect(page.locator("#client-name")).toHaveValue("E2E Public Client");
    await expect(page.locator("#client-redirects")).toHaveValue("http://127.0.0.1:8788/callback");
    await expect(page.getByRole("checkbox", { name: /Public PKCE client/ })).toBeChecked();

    await page.getByRole("button", { name: "Save client" }).click();
    await expect(page.getByRole("status").filter({ hasText: "OAuth client saved." })).toBeVisible();

    await page.getByRole("button", { name: "Delete client" }).click();
    await expect(
      page.getByText("Permanently delete this OAuth client and revoke its active tokens?"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByText("Permanently delete this OAuth client and revoke its active tokens?"),
    ).toHaveCount(0);
  });

  test("opens the new OAuth client form", async ({ page }) => {
    await page.goto("/admin/settings/agent-access/clients/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New OAuth client", level: 1 })).toBeVisible();
    await expect(page.locator("#new-client-name")).toBeVisible();
    await expect(page.locator("#new-client-client-id")).toBeVisible();
    await expect(page.locator("#new-client-redirects")).toHaveValue(
      "http://127.0.0.1:8788/callback",
    );
    await expect(page.getByRole("checkbox", { name: /Public PKCE client/ })).toBeChecked();
    await expect(page.getByRole("button", { name: "Register client" })).toBeVisible();
  });

  test("lists, searches, and filters agent tokens", async ({ page }) => {
    await page.goto("/admin/settings/agent-access/tokens", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Agent tokens", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("E2E Active");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(
      /\/admin\/settings\/agent-access\/tokens\/?\?q=E2E(?:\+|%20)Active$/,
    );
    await expect(page.getByText("E2E Active Token", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#agent-token-status-filter").selectOption("revoked");
    await expect(page).toHaveURL(/status=revoked/);
    await expect(page.getByText("E2E Revoked Token", { exact: true })).toBeVisible();
    await expect(page.getByText("E2E Active Token", { exact: true })).toHaveCount(0);
  });

  test("lists, searches, and filters agent audit logs", async ({ page }) => {
    await page.goto("/admin/settings/agent-access/audit", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Agent audit log", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("events.list");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/agent-access\/audit\/?\?q=events\.list$/);
    await expect(page.getByText("events.list", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("#agent-audit-outcome-filter").selectOption("ok");
    await expect(page).toHaveURL(/outcome=ok/);
    await page.locator("#agent-audit-tool-filter").selectOption("token.revoke");
    await expect(page).toHaveURL(/toolName=token\.revoke/);
    await expect(page.getByText('{"revokedPrefix":"e2e_tok_r"}', { exact: true })).toBeVisible();
    await expect(page.locator("tbody").getByText("events.list", { exact: true })).toHaveCount(0);
  });

  test("opens dynamic client registration settings", async ({ page }) => {
    await page.goto("/admin/settings/agent-access/settings", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "Registration settings", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /(Enable|Disable) registration/ })).toBeVisible();
  });
});

test.describe("admin disabled feature workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  // `defaultAssociationConfig` enables `billing` (covered in `admin-feature-enabled.spec.ts`)
  // and disables `instagram`, `klotterplanket`, and `lucia`.
  for (const route of [
    "/admin/instagram",
    "/admin/instagram/new",
    "/admin/instagram/e2e-missing-embed",
    "/admin/klotterplanket",
    "/admin/klotterplanket/e2e-missing-post",
    "/admin/lucia",
    "/admin/lucia/new",
    "/admin/lucia/e2e-missing-candidate",
  ]) {
    test(`redirects the disabled route ${route} to the shared disabled page`, async ({ page }) => {
      await page.goto(route, { waitUntil: "networkidle" });
      await expect(page).toHaveURL(/\/admin\/feature-disabled$/);
      await expect(page.getByRole("heading", { name: "Feature disabled", level: 1 })).toBeVisible();
      await expect(page.getByText(/This app is not enabled for this association/)).toBeVisible();
      await expect(page.getByText(/not found/i)).toHaveCount(0);
    });
  }
});
