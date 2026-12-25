import { expect, test } from "@playwright/test";
import { signInAsAdmin } from "./helpers/admin-auth";

/**
 * Expects the local D1 fixture in tests/e2e/admin-workflows.sql:
 *   node scripts/d1-exec.mjs --local --file tests/e2e/admin-workflows.sql
 */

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
