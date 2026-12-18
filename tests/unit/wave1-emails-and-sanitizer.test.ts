import { resolveAssociationConfig } from "@associations/index";
import { describe, expect, it } from "vitest";
import { buildAlumniWelcomeEmail } from "@/features/alumni/emails";
import { filterNavigationForActor } from "@/features/pages/validation";
import {
  buildBillingInvoiceEmail,
  buildBookingConfirmationEmail,
  buildEventSignupManagementEmail,
  buildFeedbackAdminNotificationEmail,
  buildFreeEventConfirmationEmail,
  buildHarassmentAdminNotificationEmail,
} from "@/platform/email/templates";
import { sanitizeRichHtml } from "@/platform/security/sanitize-html";
import { validateDirectUploadRequest } from "@/platform/storage/uploads";

describe("Wave 1 multipart email templates, sanitizer, upload policies, and Pulterit nav", () => {
  it("renders localized HTML + plaintext emails with full bank details and Helsinki timestamps", () => {
    const kk = resolveAssociationConfig("kk");
    const dateAssoc = resolveAssociationConfig("date");

    const alumniEmail = buildAlumniWelcomeEmail({
      association: kk,
      to: "alumn@example.org",
      fullName: "Ada Lovelace",
      reference: "240012345",
    });
    expect(alumniEmail.textBody).toContain("85 euro");
    expect(alumniEmail.textBody).toContain(kk.alumni?.iban ?? "");
    expect(alumniEmail.textBody).toContain(kk.alumni?.bic ?? "");
    expect(alumniEmail.textBody).toContain("240012345");
    expect(alumniEmail.htmlBody).toContain(kk.alumni?.iban ?? "");

    const invoiceEmail = buildBillingInvoiceEmail({
      association: dateAssoc,
      locale: "sv",
      eventTitle: "Årsfest",
      attendeeName: "Eva Testare",
      invoiceNumber: "2026-123456",
      formattedReference: "1234 5678 9",
      formattedAmount: "95,00",
      currency: "EUR",
      dueDate: new Date("2026-04-01T12:00:00Z"),
      cancellingDeadline: new Date("2026-03-20T12:00:00Z"),
      recipient: "Datateknologerna vid Åbo Akademi rf",
      iban: "FI21 1234 5600 0007 85",
      bic: "NDEAFIHH",
    });
    expect(invoiceEmail.subject).toBe("Årsfest - Betalningsuppgifter");
    expect(invoiceEmail.textBody).toContain("FI21 1234 5600 0007 85");
    expect(invoiceEmail.textBody).toContain("NDEAFIHH");
    expect(invoiceEmail.textBody).toContain("20.03.2026");
    expect(invoiceEmail.htmlBody).toContain("FI21 1234 5600 0007 85");

    const freeEmail = buildFreeEventConfirmationEmail({
      association: dateAssoc,
      locale: "en",
      eventTitle: "Game Night",
      attendeeName: "Ada",
      cancellingDeadline: new Date("2026-03-20T12:00:00Z"),
    });
    expect(freeEmail.subject).toBe("Game Night - Confirmation");
    expect(freeEmail.textBody).toContain(dateAssoc.email);
    expect(freeEmail.htmlBody).toContain("Game Night");

    const manageEmail = buildEventSignupManagementEmail({
      association: dateAssoc,
      locale: "sv",
      eventTitle: "Sitz",
      eventDate: new Date("2026-03-25T16:00:00Z"),
      deadline: new Date("2026-03-24T12:00:00Z"),
      manageLinks: [{ url: "https://datateknologerna.org/events/sitz/change/tok" }],
    });
    expect(manageEmail.textBody).toContain("25.03.2026 18:00");
    expect(manageEmail.textBody).toContain("24.03.2026 14:00");
    expect(manageEmail.htmlBody).toContain("Hantera anmälan");

    const bookingEmail = buildBookingConfirmationEmail({
      association: dateAssoc,
      locale: "sv",
      roomName: "Kansliet",
      title: "Styrelsemöte",
      purpose: "Veckomöte",
      startsAt: new Date("2026-03-25T14:00:00Z"),
      endsAt: new Date("2026-03-25T16:00:00Z"),
      isMemberBooking: true,
    });
    expect(bookingEmail.textBody).toContain("25.03.2026 16:00 - 18:00");
    expect(bookingEmail.textBody).toContain("Veckomöte");
    expect(bookingEmail.textBody).toContain("/booking/mine");
    expect(bookingEmail.htmlBody).toContain("Kansliet");

    const fbEmail = buildFeedbackAdminNotificationEmail({
      association: dateAssoc,
      auditLabel: "FB-123",
      submissionUrl: "https://datateknologerna.org/admin/feedback/1",
    });
    expect(fbEmail.subject).toContain("Ny feedback");
    expect(fbEmail.htmlBody).toContain("Granska i admin");

    const harEmail = buildHarassmentAdminNotificationEmail({
      association: dateAssoc,
      redactedLabel: "HR-123",
      reportUrl: "https://datateknologerna.org/admin/harassment/1",
    });
    expect(harEmail.subject).toContain("Ny trakasserianmälan");
    expect(harEmail.htmlBody).toContain("Granska i admin");
  });

  it("keeps /archive/exams navigation links when exambank is enabled and archive is disabled (Pulterit)", () => {
    const items = [
      {
        id: "1",
        parentKey: null,
        labelSv: "Arkiv",
        labelEn: "Archive",
        labelFi: "Arkisto",
        href: "/archive/documents",
        sortOrder: 10,
        membersOnly: false,
      },
      {
        id: "2",
        parentKey: null,
        labelSv: "Tentarkiv",
        labelEn: "Exam bank",
        labelFi: "Tenttiarkisto",
        href: "/archive/exams",
        sortOrder: 20,
        membersOnly: false,
      },
    ];
    const filtered = filterNavigationForActor(items, {
      isAuthenticated: false,
      archiveEnabled: false,
      exambankEnabled: true,
    });
    expect(filtered.map((item) => item.href)).toEqual(["/archive/exams"]);
  });

  it("supports CKEditor TodoList, FontFamily, and trusted YouTube/Vimeo embeds while stripping untrusted iframes", () => {
    const html = [
      '<p style="font-family: Georgia, serif;">Hello</p>',
      '<ul class="todo-list"><li><label class="todo-list__label"><input type="checkbox" checked><span class="todo-list__label__description">Task</span></label></li></ul>',
      '<figure class="media"><oembed url="https://youtu.be/dQw4w9WgXcQ"></oembed></figure>',
      '<iframe src="https://evil.example/phish">bad</iframe>',
      '<input type="text" value="nope">',
    ].join("");

    const clean = sanitizeRichHtml(html);
    expect(clean).toContain("font-family: Georgia, serif;");
    expect(clean).toContain('class="todo-list"');
    expect(clean).toContain('type="checkbox"');
    expect(clean).toContain('disabled="disabled"');
    expect(clean).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"');
    expect(clean).not.toContain("evil.example");
    expect(clean).not.toContain('type="text"');
  });

  it("allows Office, text, and archive formats in archive and exambank upload scopes", () => {
    expect(
      validateDirectUploadRequest({
        scope: "archive",
        relativeKey: "archive/2026/budget.xlsx",
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        sizeBytes: 5 * 1024 * 1024,
      }).ok,
    ).toBe(true);
    expect(
      validateDirectUploadRequest({
        scope: "exambank",
        relativeKey: "exambank/2026/old-exams.zip",
        contentType: "application/zip",
        sizeBytes: 120 * 1024 * 1024,
      }).ok,
    ).toBe(true);
  });
});
