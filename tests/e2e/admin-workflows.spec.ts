import { type Cookie, expect, type Page, test } from "@playwright/test";

/**
 * Admin list/change workflows. The suite expects the local D1 fixture in
 * tests/e2e/admin-workflows.sql:
 * node scripts/d1-exec.mjs --local --file tests/e2e/admin-workflows.sql
 */
let cachedAdminCookies: Cookie[] | null = null;

async function signInAsAdmin(page: Page) {
  const baseUrl = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173";
  if (cachedAdminCookies && cachedAdminCookies.length > 0) {
    await page.context().addCookies(cachedAdminCookies);
    await page.context().addCookies([
      {
        name: "PARAGLIDE_LOCALE",
        value: "en",
        url: baseUrl,
      },
      {
        name: "DATE_ADMIN_LOCALE",
        value: "en",
        url: baseUrl,
      },
    ]);
    return;
  }
  await page.context().addCookies([
    {
      name: "PARAGLIDE_LOCALE",
      value: "en",
      url: baseUrl,
    },
    {
      name: "DATE_ADMIN_LOCALE",
      value: "en",
      url: baseUrl,
    },
  ]);
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto("/login");
    await page.fill("#login-identifier", "e2e-admin");
    await page.fill("#login-password", "e2e-admin-password-123");
    await page.locator('form button[type="submit"]').first().click();
    try {
      await page.waitForURL((url) => url.pathname === "/", { timeout: 5000 });
      cachedAdminCookies = await page.context().cookies();
      return;
    } catch {
      // Retry once if concurrent workers contended on the local D1 session write.
    }
  }
  throw new Error("Could not sign in as the e2e admin account.");
}

test.describe("admin shell localization", () => {
  test("serves explicit security headers on admin pages", async ({ page }) => {
    await signInAsAdmin(page);
    const response = await page.goto("/admin/ctf", { waitUntil: "networkidle" });
    expect(response).not.toBeNull();
    const headers = response?.headers() ?? {};
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["content-security-policy"]).toContain("object-src 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=(self)");
    expect(headers["strict-transport-security"]).toBeUndefined();
  });

  test("opens the admin visual help in the active language", async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto("/admin/ctf", { waitUntil: "networkidle" });

    // Visual help never auto-opens on arrival; it opens only when clicking the ? Help button.
    await expect(page.locator("dialog.admin-help-dialog[open]")).toHaveCount(0);

    const helpDialog = page.locator("dialog.admin-help-dialog[open]");
    await page.locator('[data-admin-tour="help-button"]').click();
    await expect(helpDialog).toBeVisible();
    await expect(helpDialog.getByRole("tab", { name: "Tour", selected: true })).toBeVisible();
    await expect(helpDialog.getByRole("heading", { name: "CTF", level: 1 })).toBeVisible();

    await helpDialog.getByRole("tab", { name: "Guide" }).click();
    await expect(
      helpDialog.getByText(
        "Delete controls always ask for a second confirmation before anything is removed.",
      ),
    ).toBeVisible();
    await helpDialog.getByRole("button", { name: "Close help" }).click();
    await expect(helpDialog).toHaveCount(0);

    await page.getByLabel("Language").selectOption("sv");
    await page.locator('[data-admin-tour="help-button"]').click();
    await expect(helpDialog).toBeVisible();
    await expect(helpDialog.getByRole("tab", { name: "Rundtur", selected: true })).toBeVisible();
    await helpDialog.getByRole("tab", { name: "Guide" }).click();
    await expect(helpDialog.getByText("Aktuell sida", { exact: true })).toBeVisible();
    await helpDialog.getByRole("button", { name: "Stäng hjälp" }).click();
    await expect(helpDialog).toHaveCount(0);
  });

  test("localizes the CTF admin flow in Swedish", async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto("/admin/ctf/e2e_ctf_alpha", { waitUntil: "networkidle" });
    await page.getByLabel("Language").selectOption("sv");
    await expect(page.getByRole("button", { name: "Ta bort CTF" })).toBeVisible();
    await expect(page.getByText("Beskrivning (SV)", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Lägg till flagga" })).toBeVisible();
    await page.getByRole("button", { name: "Lägg till flagga" }).click();
    await expect(page.getByText("Ledtrådar", { exact: true })).toBeVisible();
  });

  test("switches the admin shell between English and Swedish", async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto("/admin/ctf", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Search", exact: true })).toBeVisible();

    await page.getByLabel("Language").selectOption("sv");
    await expect(page.getByText("Kontrollpanel", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sök", exact: true })).toBeVisible();
    await expect(page.getByText(/Sida 1 av 2/)).toBeVisible();
    await expect(
      page.getByText("Publicerad", { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("Utkast", { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();

    await page.getByLabel("Språk").selectOption("en");
    await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
  });
});

test.describe("admin CTF workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, filters, and pages CTFs on a dedicated list route", async ({ page }) => {
    await page.goto("/admin/ctf", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "CTF", level: 1 })).toBeVisible();
    await expect(page.getByText("29 CTFs", { exact: true })).toBeVisible();
    await expect(page.getByText("Page 1 of 2")).toBeVisible();

    await page.getByLabel("Search").fill("Alpha");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/ctf\/?\?q=Alpha$/);
    await expect(page.getByRole("link", { name: "E2E Alpha CTF", exact: true })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByText("29 CTFs", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("draft");
    await expect(page).toHaveURL(/status=draft/);
    await expect(page.getByRole("link", { name: "E2E Beta CTF", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Alpha CTF", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
  });

  test("edits one CTF on its change route with lazy flag forms", async ({ page }) => {
    await page.goto("/admin/ctf/e2e_ctf_alpha", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Alpha CTF", level: 1 })).toBeVisible();
    await expect(page.getByText("Alpha description")).toBeVisible();
    await expect(page.getByText("E2E Beta CTF")).toHaveCount(0);

    await expect(page.getByRole("heading", { name: "Flags (2)" })).toBeVisible();
    await expect(page.getByText("First flag")).toBeVisible();
    await expect(page.getByText("Second flag")).toBeVisible();
    await expect(page.getByText("Solved by E2E Admin").last()).toBeVisible();

    await expect(page.getByRole("heading", { name: "Post-mortem" })).toBeVisible();
    await expect(page.getByText("Alpha write-up")).toBeVisible();

    await page.getByRole("button", { name: "Edit details" }).click();
    await expect(page.getByLabel("Title")).toHaveValue("E2E Alpha CTF");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Title")).toHaveCount(0);

    await page.getByRole("button", { name: "Add flag" }).first().click();
    await expect(page.getByRole("heading", { name: "New flag" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "New flag" })).toHaveCount(0);

    const firstFlagRow = page.locator("tr", { hasText: "First flag" });
    await firstFlagRow.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Edit flag: First flag" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Edit post-mortem" }).click();
    await expect(page.getByRole("button", { name: "Save post-mortem" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Edit details" }).click();
    await page.getByRole("button", { name: "Save details" }).click();
    await expect(page.getByRole("status")).toContainText("CTF details saved.");
  });

  test("confirms before deleting a flag", async ({ page }) => {
    await page.goto("/admin/ctf/e2e_ctf_alpha", { waitUntil: "networkidle" });
    const row = page.locator("tr", { hasText: "Second flag" });
    await row.getByRole("button", { name: "Delete" }).click();
    await expect(row.getByText("Delete?")).toBeVisible();
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByText("Delete?")).toHaveCount(0);
    await expect(page.getByText("Second flag")).toBeVisible();
  });
});

test.describe("admin pages workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters static pages", async ({ page }) => {
    await page.goto("/admin/pages", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Pages", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Published");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/pages\/?\?q=Published$/);
    await expect(page.getByRole("link", { name: "E2E Published page", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/pages\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("draft");
    await expect(page).toHaveURL(/status=draft/);
    await expect(page.getByRole("link", { name: "E2E Draft page", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Published page", exact: true })).toHaveCount(
      0,
    );

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByLabel("Audience").selectOption("members_only");
    await expect(page).toHaveURL(/audience=members_only/);
    await expect(page.getByRole("link", { name: "E2E Draft page", exact: true })).toBeVisible();
  });

  test("edits one page with a language switch and one mounted editor", async ({ page }) => {
    await page.goto("/admin/pages/e2e_page_published", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Published page", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toHaveValue("E2E Published page");
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Content language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByLabel("Title (EN)")).toHaveValue("E2E Published page EN");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);

    await page.getByRole("button", { name: "Save page" }).click();
    await expect(page.getByRole("status")).toContainText("Page saved.");

    await page.getByRole("button", { name: "Delete page" }).click();
    await expect(page.getByText("Permanently delete this page?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this page?")).toHaveCount(0);
  });

  test("opens the new page form with a single editor", async ({ page }) => {
    await page.goto("/admin/pages/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New page", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toBeVisible();
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Content language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.getByLabel("Title (FI)")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);

    // Optional "Add to header menu" toggle starts unchecked (standalone page by default)
    const addToMenuCheckbox = page.locator("#new-page-add-to-menu");
    await expect(addToMenuCheckbox).not.toBeChecked();
    await addToMenuCheckbox.check();
    await expect(page.locator("#new-page-menu-parent")).toBeVisible();
    await expect(page.locator("#new-page-menu-label")).toBeVisible();
  });

  test("combines Pages and Header menu under one sidebar workspace and links standalone/missing pages", async ({
    page,
  }) => {
    await page.goto("/admin/pages", { waitUntil: "networkidle" });

    // Single sidebar link "Pages & menu" instead of separate Pages and Navigation items
    const sidebar = page.locator("aside");
    const combinedLink = sidebar.getByRole("link", { name: "Pages & menu", exact: true });
    await expect(combinedLink).toBeVisible();
    await expect(combinedLink).toHaveClass(/is-active/);
    await expect(sidebar.getByRole("link", { name: "Navigation", exact: true })).toHaveCount(0);

    // Filter standalone pages on /admin/pages
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Header menu").selectOption("standalone");
    await expect(page).toHaveURL(/menu=standalone/);
    await expect(page.getByRole("link", { name: "E2E Published page", exact: true })).toBeVisible();

    // Switch to Header menu tab via PagesSectionNav
    const sectionNav = page.getByRole("navigation", { name: "Pages and menu sections" });
    await sectionNav.getByRole("link", { name: "Header menu", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/navigation\/?$/);
    await expect(combinedLink).toHaveClass(/is-active/);

    // Navigation item pointing to /pages/about shows Linked page card with Create page prefill
    await page.goto("/admin/navigation/e2e_nav_about", { waitUntil: "networkidle" });
    await expect(page.getByText("No static page exists at /pages/about yet.")).toBeVisible();
    await page.getByRole("link", { name: "Create page", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/pages\/new\?slug=about&title=E2E\+About/);
    await expect(page.getByLabel("Title (SV)")).toHaveValue("E2E About");
    await expect(page.locator("#new-page-slug")).toHaveValue("about");
  });
});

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

test.describe("admin publications workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters publication collections", async ({ page }) => {
    await page.goto("/admin/publications", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Publications", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Members");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/publications\/?\?q=Members$/);
    await expect(
      page.getByRole("link", { name: "E2E Members Collection", exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/publications\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Access").selectOption("membership_types");
    await expect(page).toHaveURL(/access=membership_types/);
    await expect(
      page.getByRole("link", { name: "E2E Members Collection", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Collection", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/publications\/?$/);
    await page.getByLabel("Status").selectOption("inactive");
    await expect(page).toHaveURL(/active=inactive/);
    await expect(
      page.getByRole("link", { name: "E2E Hidden Collection", exact: true }),
    ).toBeVisible();
  });

  test("edits a collection and manages issues on the change route", async ({ page }) => {
    await page.goto("/admin/publications/e2e_col_public", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Collection", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toHaveValue("E2E Collection");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Title language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByLabel("Title (EN)")).toHaveValue("E2E Collection EN");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);

    await page.getByLabel("Access mode").selectOption("password");
    await expect(page.locator("#collection-password")).toBeVisible();
    await page.getByLabel("Access mode").selectOption("public");
    await expect(page.locator("#collection-password")).toHaveCount(0);

    await page.getByRole("button", { name: "Save collection" }).click();
    await expect(page.getByRole("status")).toContainText("Collection saved.");

    await page.getByRole("button", { name: "Delete collection" }).click();
    await expect(page.getByText("Permanently delete this collection?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this collection?")).toHaveCount(0);

    await page.getByRole("link", { name: "Issues (2)" }).click();
    await expect(page).toHaveURL(/tab=issues/);
    await expect(page.getByRole("heading", { name: "Issues in this collection" })).toBeVisible();
    await expect(page.getByText("E2E Issue One")).toBeVisible();
    await expect(page.getByText("E2E Issue Two")).toBeVisible();

    await page.getByLabel("Search issues").fill("Two");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/issueQ=Two/);
    await expect(page.getByText("E2E Issue Two")).toBeVisible();
    await expect(page.getByText("E2E Issue One")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByText("E2E Issue One")).toBeVisible();

    await page.getByRole("button", { name: "Add issue" }).first().click();
    await expect(page.getByRole("heading", { name: "New issue" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    const issueRow = page.locator("tbody tr", { hasText: "E2E Issue One" });
    await issueRow.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Edit issue" })).toBeVisible();
    await page
      .getByRole("tablist", { name: "Issue title language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByLabel("Title (EN)")).toHaveValue("E2E Issue One EN");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "Edit issue" })).toHaveCount(0);

    await issueRow.getByRole("button", { name: "Delete" }).click();
    await expect(issueRow.getByText("Delete?")).toBeVisible();
    await issueRow.getByRole("button", { name: "Cancel" }).click();
    await expect(issueRow.getByText("Delete?")).toHaveCount(0);
  });

  test("opens the new collection form with a language switch", async ({ page }) => {
    await page.goto("/admin/publications/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New collection", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Title language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.getByLabel("Title (FI)")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
  });
});

test.describe("admin polls workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters polls", async ({ page }) => {
    await page.goto("/admin/polls", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Polls", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Draft");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/polls\/?\?q=Draft$/);
    await expect(page.getByRole("link", { name: "E2E Draft poll?", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/polls\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("ended");
    await expect(page).toHaveURL(/status=ended/);
    await expect(page.getByRole("link", { name: "E2E Ended poll?", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Open poll?", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/polls\/?$/);
    await page.getByLabel("Who can vote").selectOption("ordinary_members");
    await expect(page).toHaveURL(/restriction=ordinary_members/);
    await expect(page.getByRole("link", { name: "E2E Ended poll?", exact: true })).toBeVisible();
  });

  test("edits a poll with a language switch and locked choices after votes", async ({ page }) => {
    await page.goto("/admin/polls/e2e_poll_open", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Open poll?", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Question (SV)")).toHaveValue("E2E Open poll?");
    await expect(page.getByLabel(/^Question \(/)).toHaveCount(1);

    await page
      .getByRole("tablist", { name: "Poll content language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByLabel("Question (EN)")).toHaveValue("E2E Open poll EN?");
    await expect(page.getByLabel("Choice 1", { exact: true })).toHaveValue("First option EN");
    await expect(page.getByLabel("Choice 2", { exact: true })).toHaveValue("Second option EN");
    await expect(page.getByLabel(/^Question \(/)).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Add choice" })).toBeDisabled();
    await expect(page.getByText("This poll already has votes.")).toBeVisible();

    await page.getByRole("button", { name: "Save poll" }).click();
    await expect(page.getByRole("status")).toContainText("Poll saved.");

    await page.getByRole("button", { name: "Show results" }).click();
    await expect(page.getByRole("status")).toContainText("Results shown.");
    await expect(page.getByRole("button", { name: "Hide results" })).toBeVisible();
    await page.getByRole("button", { name: "Hide results" }).click();
    await expect(page.getByRole("status")).toContainText("Results hidden.");

    await page.getByRole("button", { name: "Delete poll" }).click();
    await expect(page.getByText("Permanently delete this poll")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this poll")).toHaveCount(0);
  });

  test("opens the new poll form with one mounted language input", async ({ page }) => {
    await page.goto("/admin/polls/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New poll", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Question (SV)")).toBeVisible();
    await expect(page.getByLabel("Choice 1", { exact: true })).toBeVisible();
    await expect(page.getByLabel(/^Choice \d+$/)).toHaveCount(2);
    await expect(page.getByLabel("Publish immediately")).toBeChecked();

    await page
      .getByRole("tablist", { name: "Poll content language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.getByLabel("Question (FI)")).toBeVisible();
    await expect(page.getByLabel(/^Question \(/)).toHaveCount(1);

    await page.getByRole("button", { name: "Add choice" }).click();
    await expect(page.getByLabel(/^Choice \d+$/)).toHaveCount(3);
    await page.getByRole("button", { name: "Remove choice 3" }).click();
    await expect(page.getByLabel(/^Choice \d+$/)).toHaveCount(2);
  });
});

test.describe("admin archive workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters archive collections", async ({ page }) => {
    await page.goto("/admin/archive", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Archive", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Hidden");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/archive\/?\?q=Hidden$/);
    await expect(page.getByRole("link", { name: "E2E Hidden Archive", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/archive\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Type").selectOption("public_files");
    await expect(page).toHaveURL(/type=public_files/);
    await expect(page.getByRole("link", { name: "E2E Public Files", exact: true })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "E2E Archive Collection", exact: true }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/archive\/?$/);
    await page.getByLabel("Freshmen").selectOption("hidden");
    await expect(page).toHaveURL(/freshmen=hidden/);
    await expect(page.getByRole("link", { name: "E2E Hidden Archive", exact: true })).toBeVisible();
  });

  test("edits a collection and manages its documents on the change route", async ({ page }) => {
    await page.goto("/admin/archive/e2e_arc_docs", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "E2E Archive Collection", level: 1 }),
    ).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toHaveValue("E2E Archive Collection");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Title language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByLabel("Title (EN)")).toHaveValue("E2E Archive EN");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);

    await page.getByRole("button", { name: "Save collection" }).click();
    await expect(page.getByRole("status")).toContainText("Collection saved.");

    await page.getByRole("button", { name: "Delete collection" }).click();
    await expect(
      page.getByText("Permanently delete this collection and its documents?"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByText("Permanently delete this collection and its documents?"),
    ).toHaveCount(0);

    await page.getByRole("link", { name: "Documents (2)" }).click();
    await expect(page).toHaveURL(/tab=documents/);
    await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload documents" })).toBeVisible();
    await expect(page.getByText("E2E Document One")).toBeVisible();
    await expect(page.getByText("E2E Document Two")).toBeVisible();

    await page.getByLabel("Search documents").fill("Two");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/docQ=Two/);
    await expect(page.getByText("E2E Document Two")).toBeVisible();
    await expect(page.getByText("E2E Document One")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByText("E2E Document One")).toBeVisible();

    const docRow = page.locator("tbody tr", { hasText: "E2E Document One" });
    await docRow.getByRole("button", { name: "Delete" }).click();
    await expect(docRow.getByText("Delete?")).toBeVisible();
    await docRow.getByRole("button", { name: "Cancel" }).click();
    await expect(docRow.getByText("Delete?")).toHaveCount(0);
  });

  test("opens the new archive collection form with a language switch", async ({ page }) => {
    await page.goto("/admin/archive/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New collection", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Title language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.getByLabel("Title (FI)")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
  });
});

test.describe("admin exam bank workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters exam archives", async ({ page }) => {
    await page.goto("/admin/exams", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Exam bank", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Access settings" })).toBeVisible();

    await page.getByLabel("Search").fill("Hidden");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/exams\/?\?q=Hidden$/);
    await expect(page.getByRole("link", { name: "E2E Hidden Physics", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/exams\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Freshmen").selectOption("hidden");
    await expect(page).toHaveURL(/freshmen=hidden/);
    await expect(page.getByRole("link", { name: "E2E Hidden Physics", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Mathematics", exact: true })).toHaveCount(0);
  });

  test("edits an archive and manages its files on the change route", async ({ page }) => {
    await page.goto("/admin/exams/e2e_exam_math", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Mathematics", level: 1 })).toBeVisible();
    await expect(page.locator("#archive-title")).toHaveValue("E2E Mathematics");
    await expect(page.locator("#archive-course-code")).toHaveValue("MAT111");

    await page.getByRole("button", { name: "Save archive" }).click();
    await expect(page.getByRole("status")).toContainText("Exam archive saved.");

    await page.getByRole("button", { name: "Delete archive" }).click();
    await expect(
      page.getByText("Permanently delete this archive and its exam files?"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this archive and its exam files?")).toHaveCount(
      0,
    );

    await page.getByRole("link", { name: "Files (2)" }).click();
    await expect(page).toHaveURL(/tab=files/);
    await expect(page.getByRole("heading", { name: "Exam files", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload exams" })).toBeVisible();
    await expect(page.getByText("E2E Exam One")).toBeVisible();
    await expect(page.getByText("E2E Exam Two")).toBeVisible();

    await page.getByLabel("Search exam files").fill("Two");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/fileQ=Two/);
    await expect(page.getByText("E2E Exam Two")).toBeVisible();
    await expect(page.getByText("E2E Exam One")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByText("E2E Exam One")).toBeVisible();

    const fileRow = page.locator("tbody tr", { hasText: "E2E Exam One" });
    await fileRow.getByRole("button", { name: "Delete" }).click();
    await expect(fileRow.getByText("Delete?")).toBeVisible();
    await fileRow.getByRole("button", { name: "Cancel" }).click();
    await expect(fileRow.getByText("Delete?")).toHaveCount(0);
  });

  test("opens the new exam archive form", async ({ page }) => {
    await page.goto("/admin/exams/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New exam archive", level: 1 })).toBeVisible();
    await expect(page.locator("#new-exam-slug")).toBeVisible();
    await expect(page.locator("#new-exam-title")).toBeVisible();
    await expect(page.locator("#new-exam-course-code")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create archive" })).toBeVisible();
  });

  test("saves exam bank access settings on their own route", async ({ page }) => {
    await page.goto("/admin/exams/settings", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Access settings", level: 1 })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /Require sign-in/ })).toBeChecked();
    await expect(page.locator("#exam-bank-password")).toBeVisible();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status")).toContainText("Access settings saved.");
  });
});

test.describe("admin booking workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters bookable rooms", async ({ page }) => {
    await page.goto("/admin/booking", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Booking", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Rooms", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Bookings", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("Small");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/booking\/?\?q=Small$/);
    await expect(page.getByRole("link", { name: "E2E Small Room", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/booking\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("inactive");
    await expect(page).toHaveURL(/active=inactive/);
    await expect(page.getByRole("link", { name: "E2E Small Room", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Grand Hall", exact: true })).toHaveCount(0);
  });

  test("edits a room and manages closures on the change route", async ({ page }) => {
    await page.goto("/admin/booking/e2e_room_grand", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Grand Hall", level: 1 })).toBeVisible();
    await expect(page.locator("#room-name-sv")).toHaveValue("E2E Grand Hall");
    await expect(page.getByLabel(/^Name \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Room language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.locator("#room-name-en")).toHaveValue("E2E Grand Hall EN");
    await expect(page.locator("#room-description-en")).toHaveValue("E2E grand room EN description");
    await expect(page.getByLabel(/^Name \(/)).toHaveCount(1);

    await page.getByRole("button", { name: "Save room" }).click();
    await expect(page.getByRole("status")).toContainText("Room saved.");

    await page.getByRole("button", { name: "Rotate code" }).click();
    await expect(page.getByRole("button", { name: "Confirm rotate" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Confirm rotate" })).toHaveCount(0);

    await page.getByRole("link", { name: "Closures (1)" }).click();
    await expect(page).toHaveURL(/tab=closures/);
    await expect(page.getByRole("heading", { name: "Closures", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "E2E Holiday" })).toBeVisible();
    await page.getByRole("button", { name: "Add closure" }).first().click();
    await expect(page.getByRole("heading", { name: "New closure" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "New closure" })).toHaveCount(0);

    const closureRow = page.locator("tbody tr", { hasText: "E2E Holiday" });
    await closureRow.getByRole("button", { name: "Delete" }).click();
    await expect(closureRow.getByText("Delete?")).toBeVisible();
    await closureRow.getByRole("button", { name: "Cancel" }).click();
    await expect(closureRow.getByText("Delete?")).toHaveCount(0);
  });

  test("opens the new room form with a language switch", async ({ page }) => {
    await page.goto("/admin/booking/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New room", level: 1 })).toBeVisible();
    await expect(page.locator("#new-room-name-sv")).toBeVisible();
    await expect(page.getByLabel(/^Name \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Room language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.locator("#new-room-name-fi")).toBeVisible();
    await expect(page.getByLabel(/^Name \(/)).toHaveCount(1);
    await expect(page.locator("#new-room-from")).toBeVisible();
  });

  test("lists, searches, and filters bookings", async ({ page }) => {
    await page.goto("/admin/booking/bookings", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Bookings", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Alice");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/booking\/bookings\/?\?q=Alice$/);
    await expect(page.getByRole("link", { name: "E2E Board meeting", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/booking\/bookings\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Room").selectOption("e2e_room_small");
    await expect(page).toHaveURL(/roomId=e2e_room_small/);
    await expect(page.getByRole("link", { name: "E2E Study session", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Board meeting", exact: true })).toHaveCount(0);
  });

  test("edits a booking and cancels and restores it", async ({ page }) => {
    await page.goto("/admin/booking/bookings/e2e_booking_confirmed", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Board meeting", level: 1 })).toBeVisible();
    await expect(page.locator("#booking-title")).toHaveValue("E2E Board meeting");
    await expect(page.locator("#booking-booker-name")).toHaveValue("Alice Booker");
    await expect(page.locator("#booking-room")).toHaveValue("e2e_room_grand");

    await page.getByRole("button", { name: "Save booking" }).click();
    await expect(page.getByRole("status")).toContainText("Booking saved.");

    await page.getByRole("button", { name: "Cancel booking" }).click();
    await expect(page.getByRole("status")).toContainText("Booking cancelled.");
    await expect(page.getByRole("button", { name: "Restore booking" })).toBeVisible();
    await page.getByRole("button", { name: "Restore booking" }).click();
    await expect(page.getByRole("status")).toContainText("Booking restored.");
    await expect(page.getByRole("button", { name: "Cancel booking" })).toBeVisible();
  });

  test("saves booking instructions on the settings route", async ({ page }) => {
    await page.goto("/admin/booking/settings", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Booking settings", level: 1 })).toBeVisible();
    await page.locator("#booking-instructions").fill("Ask the board for the booking code.");
    await page.getByRole("button", { name: "Save instructions" }).click();
    await expect(page.getByRole("status")).toContainText("Booking instructions saved.");
  });
});

test.describe("admin attendance workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters attendance events", async ({ page }) => {
    await page.goto("/admin/attendance", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Attendance", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Poll links", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Guests", exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("Members");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/attendance\/?\?q=Members$/);
    await expect(
      page.getByRole("link", { name: "E2E Members Meeting", exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/attendance\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Guests").selectOption("members_only");
    await expect(page).toHaveURL(/guests=members_only/);
    await expect(
      page.getByRole("link", { name: "E2E Members Meeting", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "E2E Attendance Meeting", exact: true }),
    ).toHaveCount(0);
  });

  test("edits an attendance event and opens its check-in links", async ({ page }) => {
    await page.goto("/admin/attendance/e2e_att_event_open", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "E2E Attendance Meeting", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("#event-title")).toHaveValue("E2E Attendance Meeting");
    await expect(
      page.getByRole("checkbox", { name: /Allow non-member guest check-ins/ }),
    ).toBeChecked();
    await expect(page.getByRole("link", { name: "Check-in page" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Live overview" })).toBeVisible();

    await page.getByRole("button", { name: "Save event" }).click();
    await expect(page.getByRole("status")).toContainText("Attendance event saved.");

    await page.getByRole("button", { name: "Delete event" }).click();
    await expect(
      page.getByText("Permanently delete this event and all its check-in history?"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByText("Permanently delete this event and all its check-in history?"),
    ).toHaveCount(0);
  });

  test("opens the new attendance event form", async ({ page }) => {
    await page.goto("/admin/attendance/new", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "New attendance event", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("#new-attendance-slug")).toBeVisible();
    await expect(page.locator("#new-attendance-title")).toBeVisible();
    await expect(page.locator("#new-attendance-start")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create attendance event" })).toBeVisible();
  });

  test("shows linked polls and confirms before unlinking", async ({ page }) => {
    await page.goto("/admin/attendance/polls", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Attendance polls", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Attendance event")).toBeVisible();
    await expect(page.getByLabel("Poll")).toBeVisible();

    await page.getByLabel("Search").fill("Ended");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/attendance\/polls\/?\?q=Ended$/);
    await expect(page.locator("tbody tr", { hasText: "E2E Ended poll?" })).toBeVisible();
    await expect(page.locator("tbody tr", { hasText: "E2E Open poll?" })).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).first().click();

    const linkRow = page.locator("tbody tr", { hasText: "E2E Open poll?" });
    await expect(linkRow).toBeVisible();
    await linkRow.getByRole("button", { name: "Unlink" }).click();
    await expect(linkRow.getByText("Unlink?")).toBeVisible();
    await linkRow.getByRole("button", { name: "Cancel" }).click();
    await expect(linkRow.getByText("Unlink?")).toHaveCount(0);
  });

  test("searches non-member guests and confirms before deleting", async ({ page }) => {
    await page.goto("/admin/attendance/guests", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Non-member guests", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Guest One");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/attendance\/guests\/?\?q=Guest\+One$/);
    await expect(page.getByText("E2E Guest One", { exact: true })).toBeVisible();
    await expect(page.getByText("E2E Guest Two", { exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    const guestRow = page.locator("tbody tr", { hasText: "E2E Guest One" });
    await guestRow.getByRole("button", { name: "Delete" }).click();
    await expect(guestRow.getByText("Delete guest?")).toBeVisible();
    await guestRow.getByRole("button", { name: "Cancel" }).click();
    await expect(guestRow.getByText("Delete guest?")).toHaveCount(0);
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

test.describe("admin sponsors workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters sponsor banners", async ({ page }) => {
    await page.goto("/admin/ads", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Sponsors", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Two");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/ads\/?\?q=Two$/);
    await expect(page.getByRole("link", { name: "E2E Sponsor Two", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/ads\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("hidden");
    await expect(page).toHaveURL(/active=hidden/);
    await expect(page.getByRole("link", { name: "E2E Sponsor Two", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Sponsor One", exact: true })).toHaveCount(0);
  });

  test("edits a sponsor banner and confirms delete", async ({ page }) => {
    await page.goto("/admin/ads/e2e_ad_1", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Sponsor One", level: 1 })).toBeVisible();
    await expect(page.locator("#banner-name")).toHaveValue("E2E Sponsor One");
    await expect(page.locator("#banner-target")).toHaveValue("https://sponsor-one.example");
    await expect(page.getByRole("link", { name: "Visit sponsor" })).toBeVisible();

    await page.getByRole("button", { name: "Save sponsor" }).click();
    await expect(page.getByRole("status")).toContainText("Sponsor saved.");

    await page.getByRole("button", { name: "Delete sponsor" }).click();
    await expect(page.getByText("Permanently delete this sponsor banner?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this sponsor banner?")).toHaveCount(0);
  });

  test("opens the new sponsor form", async ({ page }) => {
    await page.goto("/admin/ads/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New sponsor", level: 1 })).toBeVisible();
    await expect(page.locator("#new-banner-name")).toBeVisible();
    await expect(page.locator("#new-banner-target")).toBeVisible();
    await expect(page.locator("#new-banner-order")).toHaveValue("0");
    await expect(page.getByRole("button", { name: "Add sponsor" })).toBeVisible();
  });
});

test.describe("admin navigation workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters navigation items", async ({ page }) => {
    await page.goto("/admin/navigation", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Navigation", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("About");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/navigation\/?\?q=About$/);
    await expect(page.getByRole("link", { name: "E2E About", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/navigation\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Audience").selectOption("signed_in");
    await expect(page).toHaveURL(/audience=signed_in/);
    await expect(page.getByRole("link", { name: "E2E Member Area", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Home", exact: true })).toHaveCount(0);
  });

  test("edits one navigation item with a language switch and confirmed delete", async ({
    page,
  }) => {
    await page.goto("/admin/navigation/e2e_nav_child", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Member Area", level: 1 })).toBeVisible();
    await expect(page.locator("#item-label-sv")).toHaveValue("E2E Member Area");
    await expect(page.locator("#item-parent")).toHaveValue("e2e_nav_group");
    await expect(page.getByLabel(/^Label \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Label language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.locator("#item-label-en")).toHaveValue("E2E Member Area EN");
    await expect(page.getByLabel(/^Label \(/)).toHaveCount(1);

    await page.getByRole("button", { name: "Save item" }).click();
    await expect(page.getByRole("status")).toContainText("Navigation item saved.");

    await page.getByRole("button", { name: "Delete item" }).click();
    await expect(page.getByText("Permanently delete this navigation item?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this navigation item?")).toHaveCount(0);
  });

  test("opens the new navigation item form with a language switch", async ({ page }) => {
    await page.goto("/admin/navigation/new", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "New navigation item", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("#new-nav-label-sv")).toBeVisible();
    await expect(page.getByLabel(/^Label \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Label language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.locator("#new-nav-label-fi")).toBeVisible();
    await expect(page.getByLabel(/^Label \(/)).toHaveCount(1);
    await expect(page.locator("#new-nav-parent")).toBeVisible();
    await expect(page.locator("#new-nav-href")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add item" })).toBeVisible();
  });

  test("previews hover dropdowns, drags to reorder, navigates on click, and collapses menu tree groups", async ({
    page,
  }) => {
    await page.goto("/admin/navigation", { waitUntil: "networkidle" });
    const headerMenu = page.getByRole("region", { name: "Header menu" });
    await expect(headerMenu).toBeVisible();

    const membersTrigger = headerMenu.getByRole("button", { name: "E2E Members" });
    await membersTrigger.hover();
    const previewChild = headerMenu.getByRole("button", { name: "E2E Member Area" });
    await expect(previewChild).toBeVisible();

    // Pointer-drag E2E About before E2E Home and verify immediate optimistic reorder
    const aboutButton = headerMenu.getByRole("button", { name: "E2E About" });
    const homeButton = headerMenu.getByRole("button", { name: "E2E Home" });
    const aboutBox = await aboutButton.boundingBox();
    const homeBox = await homeButton.boundingBox();
    expect(aboutBox).not.toBeNull();
    expect(homeBox).not.toBeNull();
    if (aboutBox && homeBox) {
      await page.mouse.move(aboutBox.x + aboutBox.width / 2, aboutBox.y + aboutBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(homeBox.x + 6, homeBox.y + homeBox.height / 2, { steps: 6 });
      await page.mouse.up();
    }
    await expect(headerMenu.locator("ul > li > button").first()).toContainText("E2E About");

    // Restore original order by dragging E2E About back after E2E Members
    const restoredAboutBox = await aboutButton.boundingBox();
    const restoredMembersBox = await membersTrigger.boundingBox();
    if (restoredAboutBox && restoredMembersBox) {
      await page.mouse.move(
        restoredAboutBox.x + restoredAboutBox.width / 2,
        restoredAboutBox.y + restoredAboutBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        restoredMembersBox.x + restoredMembersBox.width - 4,
        restoredMembersBox.y + restoredMembersBox.height / 2,
        { steps: 6 },
      );
      await page.mouse.up();
    }
    await expect(headerMenu.locator("ul > li > button").first()).toContainText("E2E Home");

    await membersTrigger.hover();
    await expect(previewChild).toBeVisible();
    await previewChild.click();
    await expect(page).toHaveURL(/\/admin\/navigation\/e2e_nav_child$/);

    await page.goto("/admin/navigation", { waitUntil: "networkidle" });
    // Groups start collapsed by default
    await expect(page.getByRole("link", { name: "E2E Member Area", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Expand E2E Members" }).click();
    await expect(page.getByRole("link", { name: "E2E Member Area", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(page.getByRole("link", { name: "E2E Member Area", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(page.getByRole("link", { name: "E2E Member Area", exact: true })).toBeVisible();

    // Pointer-drag E2E About row above E2E Home row in the Menu tree
    const aboutRow = page.locator("tbody tr", { hasText: "E2E About" });
    const homeRow = page.locator("tbody tr", { hasText: "E2E Home" });
    await aboutRow.scrollIntoViewIfNeeded();
    const aboutRowBox = await aboutRow.boundingBox();
    const homeRowBox = await homeRow.boundingBox();
    expect(aboutRowBox).not.toBeNull();
    expect(homeRowBox).not.toBeNull();
    if (aboutRowBox && homeRowBox) {
      await page.mouse.move(aboutRowBox.x + 26, aboutRowBox.y + aboutRowBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(homeRowBox.x + 26, homeRowBox.y + 6, { steps: 6 });
      await page.mouse.up();
    }
    await expect(page.locator("tbody tr").first()).toContainText("E2E About");

    // Restore E2E About back to the end of top-level items
    await page.getByRole("button", { name: "Collapse all" }).click();
    const membersGroupRow = page.locator("tbody tr", { hasText: "E2E Members" });
    await membersGroupRow.scrollIntoViewIfNeeded();
    const movedAboutBox = await aboutRow.boundingBox();
    const membersGroupBox = await membersGroupRow.boundingBox();
    if (movedAboutBox && membersGroupBox) {
      await page.mouse.move(movedAboutBox.x + 26, movedAboutBox.y + movedAboutBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        membersGroupBox.x + 26,
        membersGroupBox.y + membersGroupBox.height - 4,
        { steps: 6 },
      );
      await page.mouse.up();
    }
    await expect(page.locator("tbody tr").first()).toContainText("E2E Home");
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

test.describe("admin events workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters events on the server-paged list route", async ({ page }) => {
    await page.goto("/admin/events", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Events", level: 1 })).toBeVisible();

    await page.getByLabel("Search").fill("Published");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/events\/?\?q=Published$/);
    await expect(
      page.getByRole("link", { name: "E2E Published event", exact: true }),
    ).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/events\/?$/);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("draft");
    await expect(page).toHaveURL(/status=draft/);
    await expect(page.getByRole("link", { name: "E2E Draft event", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Published event", exact: true })).toHaveCount(
      0,
    );

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/events\/?$/);
    await page.getByLabel("Registration").selectOption("closed");
    await expect(page).toHaveURL(/registration=closed/);
    await expect(page.getByRole("link", { name: "E2E Draft event", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Scheduled event", exact: true })).toHaveCount(
      0,
    );
  });

  test("edits one event with tabs for attendees and registration fields", async ({ page }) => {
    await page.goto("/admin/events/e2e_event_published", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "E2E Published event", level: 1 }),
    ).toBeVisible();
    await expect(page.getByLabel("Title (Swedish)")).toHaveValue("E2E Published event");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Content language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByLabel("Title (English)")).toHaveValue("");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);

    await page.getByRole("button", { name: "Delete event" }).click();
    await expect(page.getByText("Permanently delete this event")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("link", { name: "Attendees", exact: true }).click();
    await expect(page).toHaveURL(/tab=attendees/);
    await expect(page.getByRole("heading", { name: /Attendees \(2/ })).toBeVisible();
    await expect(page.getByText("First Attendee")).toBeVisible();
    await expect(page.getByText("Second Attendee")).toBeVisible();

    await page.getByLabel("Search attendee").fill("Second");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/attendeeQ=Second/);
    await expect(page.getByText("Second Attendee")).toBeVisible();
    await expect(page.getByText("First Attendee")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByText("First Attendee")).toBeVisible();

    const firstRow = page.locator("tbody tr", { hasText: "#10" });
    await firstRow.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(firstRow.getByLabel("First name")).toHaveValue("First");
    await firstRow.getByRole("button", { name: "Cancel" }).click();
    await firstRow.getByRole("button", { name: "Delete" }).click();
    await expect(firstRow.getByText("Delete?")).toBeVisible();
    await firstRow.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Add attendee" }).first().click();
    await expect(page.getByRole("heading", { name: "New attendee" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("link", { name: "Registration fields", exact: true }).click();
    await expect(page).toHaveURL(/tab=fields/);
    await expect(page.getByRole("heading", { name: "Registration fields" })).toBeVisible();
    await expect(page.getByText("Dietary needs")).toBeVisible();
    await page.getByRole("button", { name: "Add field" }).first().click();
    await expect(page.getByRole("heading", { name: "New registration field" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    const fieldRow = page.locator("tbody tr", { hasText: "Dietary needs" });
    await fieldRow.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { name: "Edit registration field" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await fieldRow.getByRole("button", { name: "Delete" }).click();
    await expect(fieldRow.getByText("Delete?")).toBeVisible();
    await fieldRow.getByRole("button", { name: "Cancel" }).click();
  });

  test("opens the new event form with a single editor", async ({ page }) => {
    await page.goto("/admin/events/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New event", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title")).toBeVisible();
    await expect(page.getByLabel("Slug")).toBeVisible();
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);
  });
});

test.describe("admin gallery workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters albums on the gallery list route", async ({ page }) => {
    await page.goto("/admin/gallery", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Gallery", level: 1 })).toBeVisible();
    await expect(page.getByText("2 albums", { exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("E2E Album");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/gallery\/?\?q=E2E\+Album$/);
    await expect(page.getByRole("link", { name: "E2E Album", exact: true })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page).toHaveURL(/\/admin\/gallery\/?$/);
    await expect(page.getByText("2 albums", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("draft");
    await expect(page).toHaveURL(/status=draft/);
    await expect(page.getByRole("link", { name: "E2E Draft Album", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Album", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByLabel("Year").selectOption("2025");
    await expect(page).toHaveURL(/year=2025/);
    await expect(page.getByRole("link", { name: "E2E Draft Album", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Album", exact: true })).toHaveCount(0);
  });

  test("edits one album and manages its photos on the change route", async ({ page }) => {
    await page.route("**/local-media-public/**", (route) => route.abort());
    await page.goto("/admin/gallery/e2e_gallery_album", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Album", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toHaveValue("E2E Album");
    await expect(
      page
        .getByRole("tablist", { name: "Album title language" })
        .getByRole("tab", { name: "English" }),
    ).toBeVisible();
    await page
      .getByRole("tablist", { name: "Album title language" })
      .getByRole("tab", { name: "English" })
      .click();
    await expect(page.getByLabel("Title (EN)")).toHaveValue("E2E Album EN");
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);

    await expect(page.getByRole("heading", { name: "Photos (2)" })).toBeVisible();
    const photos = page.getByRole("article");
    await expect(photos.getByTitle("gallery/2026/e2e-album/photo-a.jpg")).toBeVisible();
    await expect(photos.getByTitle("gallery/2026/e2e-album/photo-b.jpg")).toBeVisible();
    await expect(page.getByText("Cover", { exact: true })).toBeVisible();

    await page.getByLabel("Search photos").fill("photo-b");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(photos.getByTitle("gallery/2026/e2e-album/photo-b.jpg")).toBeVisible();
    await expect(photos.getByTitle("gallery/2026/e2e-album/photo-a.jpg")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear search" }).first().click();
    await expect(photos.getByTitle("gallery/2026/e2e-album/photo-a.jpg")).toBeVisible();

    const secondPhotoCard = page.locator("article", { hasText: "photo-b.jpg" });
    await secondPhotoCard.getByRole("button", { name: "Delete" }).click();
    await expect(secondPhotoCard.getByText("Delete?")).toBeVisible();
    await secondPhotoCard.getByRole("button", { name: "Cancel" }).click();
    await expect(secondPhotoCard.getByText("Delete?")).toHaveCount(0);

    await page.getByRole("button", { name: "Save album" }).click();
    await expect(page.getByRole("status")).toContainText("Album saved.");
  });

  test("opens the new album form with a language switch", async ({ page }) => {
    await page.goto("/admin/gallery/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New album", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
    await page
      .getByRole("tablist", { name: "Album title language" })
      .getByRole("tab", { name: "Suomi" })
      .click();
    await expect(page.getByLabel("Title (FI)")).toBeVisible();
    await expect(page.getByLabel(/^Title \(/)).toHaveCount(1);
  });
});

test.describe("admin news workflow", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("lists, searches, and filters posts on the news list route", async ({ page }) => {
    await page.goto("/admin/news", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "News", level: 1 })).toBeVisible();
    await expect(page.getByText("3 posts", { exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("Published");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/admin\/news\/?\?q=Published$/);
    await expect(page.getByRole("link", { name: "E2E Published post", exact: true })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByText("3 posts", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Status").selectOption("draft");
    await expect(page).toHaveURL(/status=draft/);
    await expect(page.getByRole("link", { name: "E2E Draft post", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Published post", exact: true })).toHaveCount(
      0,
    );

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByLabel("Category").selectOption("e2e_news_cat");
    await expect(page).toHaveURL(/category=e2e_news_cat/);
    await expect(page.getByRole("link", { name: "E2E Published post", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Scheduled post", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Draft post", exact: true })).toHaveCount(0);
  });

  test("edits one post on its change route with one mounted language editor", async ({ page }) => {
    await page.goto("/admin/news/e2e_news_published", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "E2E Published post", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toHaveValue("E2E Published post");
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);

    await page.getByRole("tab", { name: "English" }).click();
    await expect(page.getByLabel("Title (EN)")).toHaveValue("E2E Published story EN");
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);

    await page.getByRole("tab", { name: "Suomi" }).click();
    await expect(page.getByLabel("Title (FI)")).toHaveValue("");
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);

    await page.getByRole("tab", { name: "Svenska" }).click();
    await page.getByRole("button", { name: "Save post" }).click();
    await expect(page.getByRole("status")).toContainText("Post saved.");

    await page.getByRole("button", { name: "Delete post" }).click();
    await expect(page.getByText("Permanently delete this news post?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Permanently delete this news post?")).toHaveCount(0);
  });

  test("opens the new post form with a single editor", async ({ page }) => {
    await page.goto("/admin/news/new", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "New post", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Title (SV)")).toBeVisible();
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);
    await page.getByRole("tab", { name: "English" }).click();
    await expect(page.getByLabel("Title (EN)")).toBeVisible();
    await expect(page.locator(".ckeditor-field")).toHaveCount(1);
  });

  test("category names use a language switch instead of parallel fields", async ({ page }) => {
    await page.goto("/admin/news/categories/e2e_news_cat", { waitUntil: "networkidle" });
    await expect(page.getByLabel("Name (SV)")).toHaveValue("E2E Category");
    await expect(page.getByLabel(/^Name \(/)).toHaveCount(1);

    await page.getByRole("tab", { name: "English" }).click();
    await expect(page.getByLabel("Name (EN)")).toHaveValue("E2E Category EN");
    await expect(page.getByLabel(/^Name \(/)).toHaveCount(1);

    await page.goto("/admin/news/categories/new", { waitUntil: "networkidle" });
    await expect(page.getByLabel("Name (SV)")).toBeVisible();
    await page.getByRole("tab", { name: "Suomi" }).click();
    await expect(page.getByLabel("Name (FI)")).toBeVisible();
    await expect(page.getByLabel(/^Name \(/)).toHaveCount(1);
  });

  test("manages news categories with post counts and a filtered post link", async ({ page }) => {
    await page.goto("/admin/news/categories", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "News categories", level: 1 })).toBeVisible();
    await expect(page.getByText("2 categories", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Category", exact: true })).toBeVisible();

    await page.getByLabel("Search").fill("Second");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByRole("link", { name: "E2E Second", exact: true })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("link", { name: "E2E Category", exact: true }).click();
    await expect(page.getByRole("heading", { name: "E2E Category", level: 1 })).toBeVisible();
    await expect(page.getByText("2 posts")).toBeVisible();
    await expect(page.getByLabel("Name (SV)")).toHaveValue("E2E Category");

    await page.getByRole("button", { name: "Save category" }).click();
    await expect(page.getByRole("status")).toContainText("Category saved.");

    await page.getByRole("link", { name: "View posts" }).click();
    await expect(page).toHaveURL(/category=e2e_news_cat/);
    await expect(page.getByRole("link", { name: "E2E Published post", exact: true })).toBeVisible();
  });
});
