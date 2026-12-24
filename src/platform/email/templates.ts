import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { helsinkiParts } from "@/platform/i18n/helsinki-time";

export interface RenderedMultipartEmail {
  subject: string;
  textBody: string;
  htmlBody: string;
  locale: SupportedLocale;
}

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function formatHelsinkiDate(date: Date): string {
  const p = helsinkiParts(date);
  return `${pad2(p.day)}.${pad2(p.month)}.${p.year}`;
}

export function formatHelsinkiTime(date: Date): string {
  const p = helsinkiParts(date);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function formatHelsinkiDateTime(date: Date): string {
  const p = helsinkiParts(date);
  return `${pad2(p.day)}.${pad2(p.month)}.${p.year} ${pad2(p.hour)}:${pad2(p.minute)}`;
}

function pickLocale<T>(locale: SupportedLocale, map: Record<SupportedLocale, T>): T {
  return map[locale] ?? map.sv;
}

/**
 * Renders a clean, mobile-friendly HTML email frame branded with the association's
 * palette and name while keeping all user-provided strings strictly HTML-escaped.
 */
export function renderBrandedEmailHtml(params: {
  association: AssociationConfig;
  heading: string;
  bodyHtml: string;
  footerLines?: string[];
  locale: SupportedLocale;
}): string {
  const accent = params.association.palette.primary || "#111111";
  const headerFg = params.association.palette.primaryForeground || "#ffffff";
  const siteUrl = params.association.siteUrl.replace(/\/+$/, "");
  const footerHtml = (params.footerLines ?? [])
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:4px 0;color:#6b7280;font-size:12px;">${escapeEmailHtml(line)}</p>`,
    )
    .join("");

  return [
    `<!DOCTYPE html><html lang="${params.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`,
    `<body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;line-height:1.55;">`,
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4e4e7;">`,
    `<tr><td style="background:${escapeEmailHtml(accent)};color:${escapeEmailHtml(headerFg)};padding:18px 24px;">`,
    `<div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.85;">${escapeEmailHtml(params.association.fullName)}</div>`,
    `<h1 style="margin:4px 0 0;font-size:20px;font-weight:700;line-height:1.3;">${escapeEmailHtml(params.heading)}</h1>`,
    `</td></tr>`,
    `<tr><td style="padding:24px;">${params.bodyHtml}</td></tr>`,
    `<tr><td style="padding:16px 24px;background:#fafafa;border-top:1px solid #e4e4e7;">`,
    footerHtml,
    `<p style="margin:8px 0 0;font-size:12px;"><a href="${escapeEmailHtml(siteUrl)}" style="color:#3f3f46;">${escapeEmailHtml(siteUrl)}</a></p>`,
    `</td></tr></table></body></html>`,
  ].join("");
}

export function renderKeyValueTableHtml(
  rows: Array<{ label: string; value: string; mono?: boolean }>,
): string {
  const body = rows
    .filter((row) => row.value.trim().length > 0)
    .map(
      (row) =>
        `<tr>` +
        `<td style="padding:7px 12px 7px 0;color:#52525b;font-size:13px;font-weight:600;vertical-align:top;white-space:nowrap;">${escapeEmailHtml(row.label)}</td>` +
        `<td style="padding:7px 0;color:#18181b;font-size:14px;${row.mono ? "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;" : ""}">${escapeEmailHtml(row.value)}</td>` +
        `</tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:14px 0;padding:12px 16px;background:#f9fafb;border:1px solid #e4e4e7;border-radius:8px;">${body}</table>`;
}

export function renderPrimaryButtonHtml(
  label: string,
  href: string,
  association: AssociationConfig,
): string {
  const bg = association.palette.primary || "#111111";
  const fg = association.palette.primaryForeground || "#ffffff";
  return `<p style="margin:18px 0;"><a href="${escapeEmailHtml(href)}" style="display:inline-block;padding:10px 18px;background:${escapeEmailHtml(bg)};color:${escapeEmailHtml(fg)};text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">${escapeEmailHtml(label)}</a></p>`;
}

function eventCommonCopy(locale: SupportedLocale, attendeeName: string, contactEmail: string) {
  return pickLocale(locale, {
    en: {
      greeting: `Hi ${attendeeName},`,
      noReply: `NOTE: Do not reply to this email. Direct any questions to ${contactEmail}.`,
      regards: "Best regards,",
    },
    fi: {
      greeting: `Hei ${attendeeName},`,
      noReply: `HUOM! Älä vastaa tähän viestiin. Kysymykset voi lähettää osoitteeseen ${contactEmail}.`,
      regards: "Ystävällisin terveisin,",
    },
    sv: {
      greeting: `Hej ${attendeeName},`,
      noReply: `OBS! Svara inte på detta mail utan frågor och dylikt skall riktas åt ${contactEmail}!`,
      regards: "Med vänliga hälsningar,",
    },
  });
}

function renderEventRegistrationEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  subject: string;
  greeting: string;
  intro: string;
  noReply: string;
  regards: string;
  extraTextLines: string[];
  extraBodyHtml: string;
}): RenderedMultipartEmail {
  const { association, locale, subject } = params;
  const textLines = [
    subject,
    "",
    params.greeting,
    "",
    params.intro,
    ...params.extraTextLines,
    "",
    params.noReply,
    "",
    params.regards,
    association.fullName,
    association.email,
    "",
  ];
  const bodyHtml = [
    `<p style="margin:0 0 12px;">${escapeEmailHtml(params.greeting)}</p>`,
    `<p style="margin:0 0 12px;">${escapeEmailHtml(params.intro)}</p>`,
    params.extraBodyHtml,
    `<p style="margin:16px 0 0;">${escapeEmailHtml(params.regards)}<br><strong>${escapeEmailHtml(association.fullName)}</strong><br>${escapeEmailHtml(association.email)}</p>`,
  ].join("");
  return {
    subject,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association,
      heading: subject,
      bodyHtml,
      footerLines: [params.noReply],
      locale,
    }),
    locale,
  };
}

export function buildBillingInvoiceEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  eventTitle: string;
  attendeeName: string;
  invoiceNumber: string;
  formattedReference: string;
  formattedAmount: string;
  currency: string;
  dueDate: Date;
  cancellingDeadline?: Date | null;
  recipient?: string;
  iban?: string;
  bic?: string;
}): RenderedMultipartEmail {
  const { locale, association } = params;
  const dueDateStr = formatHelsinkiDate(params.dueDate);
  const cancelStr = params.cancellingDeadline
    ? formatHelsinkiDate(params.cancellingDeadline)
    : null;
  const recipient = params.recipient?.trim() || association.fullName;
  const iban = params.iban?.trim() || "";
  const bic = params.bic?.trim() || "";
  const common = eventCommonCopy(locale, params.attendeeName, association.email);

  const copy = pickLocale(locale, {
    en: {
      subjectSuffix: "Payment details",
      intro: `You have registered for ${params.eventTitle}. Here are your payment details:`,
      recipient: "Recipient",
      invoiceNumber: "Invoice number",
      reference: "Reference number",
      amount: "Amount",
      dueDate: "Due date",
      refNote: "Please include the reference number when making the payment.",
      cancelNote: cancelStr
        ? `Please note that the cancellation deadline is ${cancelStr}. If you cancel after this date, you will be charged the full price.`
        : null,
    },
    fi: {
      subjectSuffix: "Maksutiedot",
      intro: `Olet ilmoittautunut tapahtumaan ${params.eventTitle}. Tässä ovat maksutietosi:`,
      recipient: "Saaja",
      invoiceNumber: "Laskunumero",
      reference: "Viitenumero",
      amount: "Summa",
      dueDate: "Eräpäivä",
      refNote: "Muista käyttää viitenumeroa maksaessasi.",
      cancelNote: cancelStr
        ? `Huomioithan, että viimeinen peruutuspäivä on ${cancelStr}. Jos perut ilmoittautumisen tämän jälkeen, sinulta veloitetaan täysi hinta.`
        : null,
    },
    sv: {
      subjectSuffix: "Betalningsuppgifter",
      intro: `Du har anmält dig till ${params.eventTitle}, här är dina betalningsuppgifter:`,
      recipient: "Mottagare",
      invoiceNumber: "Fakturanummer",
      reference: "Referensnummer",
      amount: "Summa",
      dueDate: "Sista betalningsdag",
      refNote: "Vid betalning bör referensnummer anges.",
      cancelNote: cancelStr
        ? `Vänligen notera att sista avanmälningsdatum är ${cancelStr}. Om du avanmäler dig efter detta datum kommer du att debiteras fullt pris.`
        : null,
    },
  });

  const rows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: copy.recipient, value: recipient },
    ...(iban ? [{ label: "IBAN", value: iban, mono: true }] : []),
    ...(bic ? [{ label: "BIC", value: bic, mono: true }] : []),
    { label: copy.invoiceNumber, value: params.invoiceNumber, mono: true },
    { label: copy.reference, value: params.formattedReference, mono: true },
    { label: copy.amount, value: `${params.formattedAmount} ${params.currency}` },
    { label: copy.dueDate, value: dueDateStr },
  ];

  return renderEventRegistrationEmail({
    association,
    locale,
    subject: `${params.eventTitle} - ${copy.subjectSuffix}`,
    ...common,
    intro: copy.intro,
    extraTextLines: [
      "",
      ...rows.map((r) => `${r.label}: ${r.value}`),
      "",
      copy.refNote,
      ...(copy.cancelNote ? ["", copy.cancelNote] : []),
    ],
    extraBodyHtml:
      renderKeyValueTableHtml(rows) +
      `<p style="margin:12px 0;">${escapeEmailHtml(copy.refNote)}</p>` +
      (copy.cancelNote
        ? `<p style="margin:12px 0;padding:10px 14px;background:#fefce8;border:1px solid #fde047;border-radius:6px;font-size:13px;color:#713f12;">${escapeEmailHtml(copy.cancelNote)}</p>`
        : ""),
  });
}

export function buildFreeEventConfirmationEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  eventTitle: string;
  attendeeName: string;
  cancellingDeadline?: Date | null;
}): RenderedMultipartEmail {
  const { locale, association } = params;
  const cancelStr = params.cancellingDeadline
    ? formatHelsinkiDate(params.cancellingDeadline)
    : null;
  const common = eventCommonCopy(locale, params.attendeeName, association.email);

  const copy = pickLocale(locale, {
    en: {
      subjectSuffix: "Confirmation",
      intro: `You have registered for ${params.eventTitle}!`,
      cancelNote: cancelStr ? `Please note that the cancellation deadline is ${cancelStr}.` : null,
    },
    fi: {
      subjectSuffix: "Vahvistus",
      intro: `Olet ilmoittautunut tapahtumaan ${params.eventTitle}!`,
      cancelNote: cancelStr ? `Huomioithan, että viimeinen peruutuspäivä on ${cancelStr}.` : null,
    },
    sv: {
      subjectSuffix: "Bekräftelse",
      intro: `Du har anmält dig till ${params.eventTitle}!`,
      cancelNote: cancelStr ? `Vänligen notera att sista avanmälningsdatum är ${cancelStr}.` : null,
    },
  });

  return renderEventRegistrationEmail({
    association,
    locale,
    subject: `${params.eventTitle} - ${copy.subjectSuffix}`,
    ...common,
    intro: copy.intro,
    extraTextLines: copy.cancelNote ? ["", copy.cancelNote] : [],
    extraBodyHtml: copy.cancelNote
      ? `<p style="margin:12px 0;">${escapeEmailHtml(copy.cancelNote)}</p>`
      : "",
  });
}

export function buildEventSignupManagementEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  eventTitle: string;
  eventDate: Date;
  deadline: Date;
  manageLinks: Array<{ attendeeName?: string; url: string }>;
}): RenderedMultipartEmail {
  const { locale, association } = params;
  const eventDateStr = formatHelsinkiDateTime(params.eventDate);
  const deadlineStr = formatHelsinkiDateTime(params.deadline);
  const siteUrl = association.siteUrl.replace(/\/+$/, "");

  const copy = pickLocale(locale, {
    en: {
      subject: `[${association.shortName}] Manage registration: ${params.eventTitle}`,
      heading: "Manage your registration",
      greeting: "Hi!",
      intro: "You requested a link to edit or cancel your registration.",
      eventLabel: "Event",
      openLink: "Open the link below:",
      buttonLabel: "Manage registration",
      deadlineNote: `The link is valid until ${deadlineStr}.`,
      ignoreNote: "If you did not request this, you can safely ignore this email.",
      contactNote: `If you have questions, contact the board via ${association.email}.`,
      regards: "Regards,",
      websiteLabel: "Website",
    },
    fi: {
      subject: `[${association.shortName}] Muokkaa ilmoittautumista: ${params.eventTitle}`,
      heading: "Muokkaa ilmoittautumistasi",
      greeting: "Hei!",
      intro: "Pyysit linkkiä ilmoittautumisesi muokkaamiseen tai peruuttamiseen.",
      eventLabel: "Tapahtuma",
      openLink: "Avaa alla oleva linkki:",
      buttonLabel: "Hallinnoi ilmoittautumista",
      deadlineNote: `Linkki on voimassa ${deadlineStr} saakka.`,
      ignoreNote: "Jos et pyytänyt tätä, voit jättää tämän viestin huomiotta.",
      contactNote: `Jos sinulla on kysyttävää, ota yhteyttä hallitukseen osoitteessa ${association.email}.`,
      regards: "Terveisin,",
      websiteLabel: "Verkkosivusto",
    },
    sv: {
      subject: `[${association.shortName}] Ändra eller avanmäl: ${params.eventTitle}`,
      heading: "Ändra eller avanmäl din anmälan",
      greeting: "Hej!",
      intro: "Du bad om en länk för att ändra eller avanmäla din anmälan.",
      eventLabel: "Evenemang",
      openLink: "Öppna länken nedan:",
      buttonLabel: "Hantera anmälan",
      deadlineNote: `Länken fungerar till ${deadlineStr}.`,
      ignoreNote: "Om du inte bad om det här kan du bortse från mejlet.",
      contactNote: `Har du frågor, kontakta styrelsen via ${association.email}.`,
      regards: "Hälsningar,",
      websiteLabel: "Webbplatsen",
    },
  });

  const linkTextBlocks = params.manageLinks.map((entry) =>
    entry.attendeeName && params.manageLinks.length > 1
      ? `${entry.attendeeName}: ${entry.url}`
      : entry.url,
  );

  const textLines = [
    copy.greeting,
    "",
    copy.intro,
    "",
    `${copy.eventLabel}: ${params.eventTitle}, ${eventDateStr}`,
    "",
    copy.openLink,
    ...linkTextBlocks,
    "",
    copy.deadlineNote,
    "",
    copy.ignoreNote,
    "",
    copy.contactNote,
    "",
    copy.regards,
    association.fullName,
    "",
    `${copy.websiteLabel}: ${siteUrl}`,
    "",
  ];

  const linksHtml = params.manageLinks
    .map((entry) => {
      const label =
        entry.attendeeName && params.manageLinks.length > 1
          ? `${copy.buttonLabel} (${entry.attendeeName})`
          : copy.buttonLabel;
      return (
        renderPrimaryButtonHtml(label, entry.url, association) +
        `<p style="margin:0 0 12px;font-size:12px;word-break:break-all;color:#52525b;"><a href="${escapeEmailHtml(entry.url)}" style="color:#52525b;">${escapeEmailHtml(entry.url)}</a></p>`
      );
    })
    .join("");

  const bodyHtml = [
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.greeting)}</p>`,
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.intro)}</p>`,
    renderKeyValueTableHtml([
      { label: copy.eventLabel, value: `${params.eventTitle} (${eventDateStr})` },
    ]),
    linksHtml,
    `<p style="margin:12px 0;font-size:13px;color:#52525b;">${escapeEmailHtml(copy.deadlineNote)}</p>`,
    `<p style="margin:12px 0;font-size:13px;color:#52525b;">${escapeEmailHtml(copy.ignoreNote)}</p>`,
    `<p style="margin:16px 0 0;">${escapeEmailHtml(copy.regards)}<br><strong>${escapeEmailHtml(association.fullName)}</strong></p>`,
  ].join("");

  return {
    subject: copy.subject,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association,
      heading: copy.heading,
      bodyHtml,
      footerLines: [copy.contactNote],
      locale,
    }),
    locale,
  };
}

export function buildBookingConfirmationEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  roomName: string;
  title: string;
  purpose?: string;
  startsAt: Date;
  endsAt: Date;
  cancelCode?: string;
  isMemberBooking?: boolean;
}): RenderedMultipartEmail {
  const { locale, association } = params;
  const siteUrl = association.siteUrl.replace(/\/+$/, "");
  const startDate = formatHelsinkiDate(params.startsAt);
  const startTime = formatHelsinkiTime(params.startsAt);
  const endDate = formatHelsinkiDate(params.endsAt);
  const endTime = formatHelsinkiTime(params.endsAt);
  const timeRange =
    startDate === endDate
      ? `${startDate} ${startTime} - ${endTime}`
      : `${startDate} ${startTime} - ${endDate} ${endTime}`;

  const cancelUrl = params.cancelCode
    ? `${siteUrl}/booking/cancel?code=${encodeURIComponent(params.cancelCode)}`
    : params.isMemberBooking
      ? `${siteUrl}/booking/mine`
      : null;

  const copy = pickLocale(locale, {
    en: {
      subject: `[${association.shortName}] Booking confirmed: ${params.roomName}`,
      heading: "Booking confirmed",
      roomLabel: "Room",
      timeLabel: "Time",
      titleLabel: "Title",
      descLabel: "Description",
      cancelHeading: "If the time no longer works",
      externalCancelText: "Cancel the booking on the cancellation page using the code below.",
      cancelCodeLabel: "Cancellation code",
      saveCodeNote: "Save this code. It is required to cancel the booking.",
      memberCancelText: "Sign in to My bookings to remove or manage your booking.",
      cancelButton: params.cancelCode ? "Cancel booking" : "Open My bookings",
      cancelLinkLabel: "Cancel booking",
      contactNote: `Questions about the booking? Contact the board via ${association.email}.`,
      reasonNote: "You received this email because you booked a room.",
    },
    fi: {
      subject: `[${association.shortName}] Varaus vahvistettu: ${params.roomName}`,
      heading: "Varaus vahvistettu",
      roomLabel: "Tila",
      timeLabel: "Aika",
      titleLabel: "Otsikko",
      descLabel: "Kuvaus",
      cancelHeading: "Jos aika ei enää sovi",
      externalCancelText: "Peruuta varaus peruutussivulla alla olevalla koodilla.",
      cancelCodeLabel: "Peruutuskoodi",
      saveCodeNote: "Säilytä koodi. Tarvitset sen varauksen peruuttamiseen.",
      memberCancelText: "Kirjaudu sisään Omat varaukset -sivulle poistaaksesi varauksen.",
      cancelButton: params.cancelCode ? "Peruuta varaus" : "Avaa Omat varaukset",
      cancelLinkLabel: "Peruuta varaus",
      contactNote: `Kysyttävää varauksesta? Ota yhteyttä hallitukseen: ${association.email}.`,
      reasonNote: "Sait tämän viestin, koska varasit tilan.",
    },
    sv: {
      subject: `[${association.shortName}] Bokningen är bekräftad: ${params.roomName}`,
      heading: "Bokningen är bekräftad",
      roomLabel: "Utrymme",
      timeLabel: "Tid",
      titleLabel: "Titel",
      descLabel: "Beskrivning",
      cancelHeading: "Om tiden inte passar",
      externalCancelText: "Avboka bokningen på avbokningssidan. Där anger du koden nedan.",
      cancelCodeLabel: "Avbokningskod",
      saveCodeNote: "Spara koden. Den behövs för att avboka bokningen.",
      memberCancelText: "Logga in på Mina bokningar och ta bort bokningen där.",
      cancelButton: params.cancelCode ? "Avboka bokningen" : "Öppna Mina bokningar",
      cancelLinkLabel: "Avboka bokningen",
      contactNote: `Har du frågor om bokningen, kontakta styrelsen via ${association.email}.`,
      reasonNote: "Du får det här meddelandet för att du bokade ett utrymme.",
    },
  });

  const rows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: copy.roomLabel, value: params.roomName },
    { label: copy.timeLabel, value: timeRange },
    ...(params.title.trim() ? [{ label: copy.titleLabel, value: params.title.trim() }] : []),
    ...(params.purpose?.trim() ? [{ label: copy.descLabel, value: params.purpose.trim() }] : []),
  ];

  const textLines = [
    copy.heading,
    "",
    ...rows.map((r) => `${r.label}: ${r.value}`),
    "",
    copy.cancelHeading,
    "",
    ...(params.cancelCode
      ? [
          copy.externalCancelText,
          `${copy.cancelCodeLabel}: ${params.cancelCode}`,
          "",
          copy.saveCodeNote,
        ]
      : [copy.memberCancelText]),
    ...(cancelUrl ? [`${copy.cancelLinkLabel}: ${cancelUrl}`] : []),
    "",
    copy.contactNote,
    copy.reasonNote,
    siteUrl,
    "",
  ];

  const cancelHtml = [
    `<h2 style="margin:20px 0 8px;font-size:15px;">${escapeEmailHtml(copy.cancelHeading)}</h2>`,
    `<p style="margin:0 0 10px;font-size:14px;">${escapeEmailHtml(params.cancelCode ? copy.externalCancelText : copy.memberCancelText)}</p>`,
    ...(params.cancelCode
      ? [
          `<div style="margin:12px 0;padding:12px 16px;background:#f4f4f5;border:1px solid #d4d4d8;border-radius:8px;text-align:center;">`,
          `<div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#52525b;">${escapeEmailHtml(copy.cancelCodeLabel)}</div>`,
          `<div style="margin-top:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:20px;font-weight:700;letter-spacing:0.12em;">${escapeEmailHtml(params.cancelCode)}</div>`,
          `</div>`,
          `<p style="margin:8px 0 0;font-size:12px;color:#52525b;">${escapeEmailHtml(copy.saveCodeNote)}</p>`,
        ]
      : []),
    cancelUrl ? renderPrimaryButtonHtml(copy.cancelButton, cancelUrl, association) : "",
  ].join("");

  return {
    subject: copy.subject,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association,
      heading: copy.heading,
      bodyHtml: renderKeyValueTableHtml(rows) + cancelHtml,
      footerLines: [copy.contactNote, copy.reasonNote],
      locale,
    }),
    locale,
  };
}

function buildAdminRedactedNotificationEmail(
  association: AssociationConfig,
  adminUrl: string,
  copyByLocale: Record<
    SupportedLocale,
    { subject: string; heading: string; intro: string; button: string; footer: string }
  >,
): RenderedMultipartEmail {
  const locale = association.defaultLocale;
  const copy = pickLocale(locale, copyByLocale);
  return {
    subject: copy.subject,
    textBody: `${copy.intro}\n\n${adminUrl}\n`,
    htmlBody: renderBrandedEmailHtml({
      association,
      heading: copy.heading,
      bodyHtml:
        `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.intro)}</p>` +
        renderPrimaryButtonHtml(copy.button, adminUrl, association),
      footerLines: [copy.footer],
      locale,
    }),
    locale,
  };
}

export function buildFeedbackAdminNotificationEmail(params: {
  association: AssociationConfig;
  auditLabel: string;
  submissionUrl: string;
}): RenderedMultipartEmail {
  const { association, auditLabel, submissionUrl } = params;
  return buildAdminRedactedNotificationEmail(association, submissionUrl, {
    en: {
      subject: `[${association.shortName}] New feedback (${auditLabel})`,
      heading: "New feedback received",
      intro: "A new feedback submission has been received. Open the admin panel to read it.",
      button: "Review in admin",
      footer: "Feedback contents are intentionally omitted from email notifications.",
    },
    fi: {
      subject: `[${association.shortName}] Uusi palaute (${auditLabel})`,
      heading: "Uusi palaute saapunut",
      intro: "Uusi palaute on vastaanotettu. Avaa hallintapaneeli lukeaksesi sen.",
      button: "Avaa hallintapaneelissa",
      footer: "Palautteen sisältöä ei lähetetä sähköpostitse.",
    },
    sv: {
      subject: `[${association.shortName}] Ny feedback har inkommit (${auditLabel})`,
      heading: "Ny feedback har inkommit",
      intro: "Ny feedback har inkommit. Öppna adminpanelen för att läsa meddelandet.",
      button: "Granska i admin",
      footer: "Innehållet skickas av integritetsskäl aldrig i e-post.",
    },
  });
}

export function buildHarassmentAdminNotificationEmail(params: {
  association: AssociationConfig;
  redactedLabel: string;
  reportUrl: string;
}): RenderedMultipartEmail {
  const { association, redactedLabel, reportUrl } = params;
  return buildAdminRedactedNotificationEmail(association, reportUrl, {
    en: {
      subject: `[${association.shortName}] New harassment report (${redactedLabel})`,
      heading: "New confidential report",
      intro:
        "A new confidential harassment report has been submitted. Open the admin panel to review it.",
      button: "Review in admin",
      footer: "Report contents are intentionally omitted from email notifications.",
    },
    fi: {
      subject: `[${association.shortName}] Uusi häirintäilmoitus (${redactedLabel})`,
      heading: "Uusi luottamuksellinen ilmoitus",
      intro:
        "Uusi luottamuksellinen häirintäilmoitus on vastaanotettu. Avaa hallintapaneeli käsitelläksesi sen.",
      button: "Avaa hallintapaneelissa",
      footer: "Ilmoituksen sisältöä ei lähetetä sähköpostitse.",
    },
    sv: {
      subject: `[${association.shortName}] Ny trakasserianmälan har inkommit (${redactedLabel})`,
      heading: "Ny trakasserianmälan har inkommit",
      intro:
        "En ny konfidentiell trakasserianmälan har inkommit. Öppna adminpanelen för att granska ärendet.",
      button: "Granska i admin",
      footer: "Anmälan skickas av sekretesskäl aldrig i e-post.",
    },
  });
}
