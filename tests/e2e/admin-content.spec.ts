import { expect, test } from "@playwright/test";
import { signInAsAdmin } from "./helpers/admin-auth";

/**
 * Expects the local D1 fixture in tests/e2e/admin-workflows.sql:
 *   node scripts/d1-exec.mjs --local --file tests/e2e/admin-workflows.sql
 */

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

    // Visual help never auto-opens on arrival; it opens only when clicking the ? Help button or pressing ?.
    await expect(page.locator("dialog.admin-help-dialog[open]")).toHaveCount(0);

    const helpDialog = page.locator("dialog.admin-help-dialog[open]");
    await page.locator('[data-admin-tour="help-button"]').click();
    await expect(helpDialog).toBeVisible();
    await expect(helpDialog.getByRole("tab", { name: "Guide", selected: true })).toBeVisible();
    await expect(helpDialog.getByRole("heading", { name: "CTF", level: 2 })).toBeVisible();
    await expect(
      helpDialog.getByText(
        "Delete controls always ask for a second confirmation before anything is removed.",
      ),
    ).toBeVisible();

    // Switch into Start here onboarding panel and visual Tour spotlight mode.
    await helpDialog.getByRole("tab", { name: "Start here" }).click();
    await expect(helpDialog.getByText("How things work here")).toBeVisible();

    await helpDialog.getByRole("tab", { name: "Tour" }).click();
    await expect(helpDialog.getByRole("tab", { name: "Tour", selected: true })).toBeVisible();
    await expect(helpDialog.getByRole("heading", { name: "CTF", level: 1 })).toBeVisible();

    await helpDialog.getByRole("button", { name: "Close help" }).click();
    await expect(helpDialog).toHaveCount(0);

    await page.getByLabel("Language").selectOption("sv");
    await page.locator('[data-admin-tour="help-button"]').click();
    await expect(helpDialog).toBeVisible();
    await expect(helpDialog.getByRole("tab", { name: "Guide", selected: true })).toBeVisible();
    await expect(helpDialog.getByText("Aktuell sida", { exact: true })).toBeVisible();
    await helpDialog.getByRole("tab", { name: "Rundtur" }).click();
    await expect(helpDialog.getByRole("tab", { name: "Rundtur", selected: true })).toBeVisible();
    await helpDialog.getByRole("button", { name: "Stäng hjälp" }).click();
    await expect(helpDialog).toHaveCount(0);
  });

  test("shows the first-visit help cue once per user and persists dismissal across devices", async ({
    browser,
  }) => {
    const baseUrl = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173";

    async function signInAsNewAdmin(context: Awaited<ReturnType<typeof browser.newContext>>) {
      await context.addCookies([
        { name: "PARAGLIDE_LOCALE", value: "en", url: baseUrl },
        { name: "DATE_ADMIN_LOCALE", value: "en", url: baseUrl },
      ]);
      const p = await context.newPage();
      await p.goto("/login");
      await p.fill("#login-identifier", "e2e-new-admin");
      await p.fill("#login-password", "e2e-admin-password-123");
      await p.locator('form button[type="submit"]').first().click();
      await p.waitForURL((url) => url.pathname === "/", { timeout: 10000 });
      return p;
    }

    // Device 1: first time visiting admin -> help cue points at the Help button.
    const device1 = await browser.newContext();
    try {
      const page1 = await signInAsNewAdmin(device1);
      await page1.goto("/admin", { waitUntil: "networkidle" });
      const hint = page1.locator('[data-admin-help-hint="true"]');
      await expect(hint).toBeVisible();
      await expect(hint).toContainText("Need a hand?");
      await expect(page1.locator("dialog.admin-help-dialog[open]")).toHaveCount(0);

      // Dismissing records admin_help_seen_at in D1.
      const seenResponse = page1.waitForResponse(
        (res) => res.request().method() === "POST" && res.status() === 200,
      );
      await hint.getByRole("button", { name: "Got it" }).click();
      await expect(hint).toHaveCount(0);
      await seenResponse;
    } finally {
      await device1.close();
    }

    // Device 2: brand-new browser context (no shared cookies/localStorage) -> cue stays dismissed.
    const device2 = await browser.newContext();
    try {
      const page2 = await signInAsNewAdmin(device2);
      await page2.goto("/admin", { waitUntil: "networkidle" });
      await expect(page2.locator('[data-admin-tour="help-button"]')).toBeVisible();
      await expect(page2.locator('[data-admin-help-hint="true"]')).toHaveCount(0);
    } finally {
      await device2.close();
    }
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

  test("lists Pages and Navigation as separate sidebar apps while keeping direct links between them", async ({
    page,
  }) => {
    await page.goto("/admin/pages", { waitUntil: "networkidle" });

    // Separate sidebar links for Pages and Navigation (no combined tab bar)
    const sidebar = page.locator("aside");
    const pagesLink = sidebar.getByRole("link", { name: "Pages", exact: true });
    const navLink = sidebar.getByRole("link", { name: "Navigation", exact: true });
    await expect(pagesLink).toBeVisible();
    await expect(pagesLink).toHaveClass(/is-active/);
    await expect(navLink).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Pages & menu", exact: true })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Pages and menu sections" })).toHaveCount(0);

    // Filter standalone pages on /admin/pages
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByLabel("Header menu").selectOption("standalone");
    await expect(page).toHaveURL(/menu=standalone/);
    await expect(page.getByRole("link", { name: "E2E Published page", exact: true })).toBeVisible();

    // Switch to Navigation via the sidebar
    await navLink.click();
    await expect(page).toHaveURL(/\/admin\/navigation\/?$/);
    await expect(navLink).toHaveClass(/is-active/);
    await expect(pagesLink).not.toHaveClass(/is-active/);

    // Navigation row pointing to missing /pages/about offers Create page directly in the list and detail view
    const aboutRow = page.locator("tr", { hasText: "E2E About" }).first();
    await expect(aboutRow.getByRole("link", { name: "Create page", exact: true })).toBeVisible();

    await page.goto("/admin/navigation/e2e_nav_about", { waitUntil: "networkidle" });
    await expect(page.getByText("No static page exists at /pages/about yet.")).toBeVisible();
    await page.getByRole("link", { name: "Create page", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/pages\/new\?slug=about&title=E2E\+About/);
    await expect(page.getByLabel("Title (SV)")).toHaveValue("E2E About");
    await expect(page.locator("#new-page-slug")).toHaveValue("about");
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
