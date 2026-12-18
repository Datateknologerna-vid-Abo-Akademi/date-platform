import type { AssociationConfig, SupportedLocale } from "@associations/schema";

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

function formatHelsinkiDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "numeric",
    year: "numeric",
  }).formatToParts(date);
  const d = parts.find((p) => p.type === "day")?.value ?? "1";
  const m = parts.find((p) => p.type === "month")?.value ?? "1";
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  return `${d}.${m}.${y}`;
}

function formatHelsinkiDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const d = parts.find((p) => p.type === "day")?.value ?? "1";
  const m = parts.find((p) => p.type === "month")?.value ?? "1";
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${d}.${m}.${y} ${hh}:${mm}`;
}

function formatHelsinkiTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hh}:${mm}`;
}

function sameHelsinkiDay(a: Date, b: Date): boolean {
  return formatHelsinkiDate(a) === formatHelsinkiDate(b);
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

function renderKeyValueTableHtml(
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

function renderPrimaryButtonHtml(
  label: string,
  href: string,
  association: AssociationConfig,
): string {
  const bg = association.palette.primary || "#111111";
  const fg = association.palette.primaryForeground || "#ffffff";
  return `<p style="margin:18px 0;"><a href="${escapeEmailHtml(href)}" style="display:inline-block;padding:10px 18px;background:${escapeEmailHtml(bg)};color:${escapeEmailHtml(fg)};text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">${escapeEmailHtml(label)}</a></p>`;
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
  const locale = params.locale;
  const dueDateStr = formatHelsinkiDate(params.dueDate);
  const cancelStr = params.cancellingDeadline
    ? formatHelsinkiDate(params.cancellingDeadline)
    : null;
  const recipient = params.recipient?.trim() || params.association.fullName;
  const iban = params.iban?.trim() || "";
  const bic = params.bic?.trim() || "";
  const contactEmail = params.association.email;

  const copy =
    locale === "en"
      ? {
          subjectSuffix: "Payment details",
          greeting: `Hi ${params.attendeeName},`,
          intro: `You have registered for ${params.eventTitle}. Here are your payment details:`,
          recipient: "Recipient",
          iban: "IBAN",
          bic: "BIC",
          invoiceNumber: "Invoice number",
          reference: "Reference number",
          amount: "Amount",
          dueDate: "Due date",
          refNote: "Please include the reference number when making the payment.",
          cancelNote: cancelStr
            ? `Please note that the cancellation deadline is ${cancelStr}. If you cancel after this date, you will be charged the full price.`
            : null,
          noReply: `NOTE: Do not reply to this email. Direct any questions to ${contactEmail}.`,
          regards: "Best regards,",
        }
      : locale === "fi"
        ? {
            subjectSuffix: "Maksutiedot",
            greeting: `Hei ${params.attendeeName},`,
            intro: `Olet ilmoittautunut tapahtumaan ${params.eventTitle}. Tässä ovat maksutietosi:`,
            recipient: "Saaja",
            iban: "IBAN",
            bic: "BIC",
            invoiceNumber: "Laskunumero",
            reference: "Viitenumero",
            amount: "Summa",
            dueDate: "Eräpäivä",
            refNote: "Muista käyttää viitenumeroa maksaessasi.",
            cancelNote: cancelStr
              ? `Huomioithan, että viimeinen peruutuspäivä on ${cancelStr}. Jos perut ilmoittautumisen tämän jälkeen, sinulta veloitetaan täysi hinta.`
              : null,
            noReply: `HUOM! Älä vastaa tähän viestiin. Kysymykset voi lähettää osoitteeseen ${contactEmail}.`,
            regards: "Ystävällisin terveisin,",
          }
        : {
            subjectSuffix: "Betalningsuppgifter",
            greeting: `Hej ${params.attendeeName},`,
            intro: `Du har anmält dig till ${params.eventTitle}, här är dina betalningsuppgifter:`,
            recipient: "Mottagare",
            iban: "IBAN",
            bic: "BIC",
            invoiceNumber: "Fakturanummer",
            reference: "Referensnummer",
            amount: "Summa",
            dueDate: "Sista betalningsdag",
            refNote: "Vid betalning bör referensnummer anges.",
            cancelNote: cancelStr
              ? `Vänligen notera att sista avanmälningsdatum är ${cancelStr}. Om du avanmäler dig efter detta datum kommer du att debiteras fullt pris.`
              : null,
            noReply: `OBS! Svara inte på detta mail utan frågor och dylikt skall riktas åt ${contactEmail}!`,
            regards: "Med vänliga hälsningar,",
          };

  const rows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: copy.recipient, value: recipient },
    ...(iban ? [{ label: copy.iban, value: iban, mono: true }] : []),
    ...(bic ? [{ label: copy.bic, value: bic, mono: true }] : []),
    { label: copy.invoiceNumber, value: params.invoiceNumber, mono: true },
    { label: copy.reference, value: params.formattedReference, mono: true },
    { label: copy.amount, value: `${params.formattedAmount} ${params.currency}` },
    { label: copy.dueDate, value: dueDateStr },
  ];

  const textLines = [
    `${params.eventTitle} - ${copy.subjectSuffix}`,
    "",
    copy.greeting,
    "",
    copy.intro,
    "",
    ...rows.map((r) => `${r.label}: ${r.value}`),
    "",
    copy.refNote,
    ...(copy.cancelNote ? ["", copy.cancelNote] : []),
    "",
    copy.noReply,
    "",
    copy.regards,
    params.association.fullName,
    contactEmail,
    "",
  ];

  const bodyHtml = [
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.greeting)}</p>`,
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.intro)}</p>`,
    renderKeyValueTableHtml(rows),
    `<p style="margin:12px 0;">${escapeEmailHtml(copy.refNote)}</p>`,
    copy.cancelNote
      ? `<p style="margin:12px 0;padding:10px 14px;background:#fefce8;border:1px solid #fde047;border-radius:6px;font-size:13px;color:#713f12;">${escapeEmailHtml(copy.cancelNote)}</p>`
      : "",
    `<p style="margin:16px 0 0;">${escapeEmailHtml(copy.regards)}<br><strong>${escapeEmailHtml(params.association.fullName)}</strong><br>${escapeEmailHtml(contactEmail)}</p>`,
  ].join("");

  return {
    subject: `${params.eventTitle} - ${copy.subjectSuffix}`,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association: params.association,
      heading: `${params.eventTitle} - ${copy.subjectSuffix}`,
      bodyHtml,
      footerLines: [copy.noReply],
      locale,
    }),
    locale,
  };
}

export function buildFreeEventConfirmationEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  eventTitle: string;
  attendeeName: string;
  cancellingDeadline?: Date | null;
}): RenderedMultipartEmail {
  const locale = params.locale;
  const cancelStr = params.cancellingDeadline
    ? formatHelsinkiDate(params.cancellingDeadline)
    : null;
  const contactEmail = params.association.email;

  const copy =
    locale === "en"
      ? {
          subjectSuffix: "Confirmation",
          greeting: `Hi ${params.attendeeName},`,
          intro: `You have registered for ${params.eventTitle}!`,
          cancelNote: cancelStr
            ? `Please note that the cancellation deadline is ${cancelStr}.`
            : null,
          noReply: `NOTE: Do not reply to this email. Direct any questions to ${contactEmail}.`,
          regards: "Best regards,",
        }
      : locale === "fi"
        ? {
            subjectSuffix: "Vahvistus",
            greeting: `Hei ${params.attendeeName},`,
            intro: `Olet ilmoittautunut tapahtumaan ${params.eventTitle}!`,
            cancelNote: cancelStr
              ? `Huomioithan, että viimeinen peruutuspäivä on ${cancelStr}.`
              : null,
            noReply: `HUOM! Älä vastaa tähän viestiin. Kysymykset voi lähettää osoitteeseen ${contactEmail}.`,
            regards: "Ystävällisin terveisin,",
          }
        : {
            subjectSuffix: "Bekräftelse",
            greeting: `Hej ${params.attendeeName},`,
            intro: `Du har anmält dig till ${params.eventTitle}!`,
            cancelNote: cancelStr
              ? `Vänligen notera att sista avanmälningsdatum är ${cancelStr}.`
              : null,
            noReply: `OBS! Svara inte på detta mail utan frågor och dylikt skall riktas åt ${contactEmail}!`,
            regards: "Med vänliga hälsningar,",
          };

  const textLines = [
    `${params.eventTitle} - ${copy.subjectSuffix}`,
    "",
    copy.greeting,
    "",
    copy.intro,
    ...(copy.cancelNote ? ["", copy.cancelNote] : []),
    "",
    copy.noReply,
    "",
    copy.regards,
    params.association.fullName,
    contactEmail,
    "",
  ];

  const bodyHtml = [
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.greeting)}</p>`,
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.intro)}</p>`,
    copy.cancelNote ? `<p style="margin:12px 0;">${escapeEmailHtml(copy.cancelNote)}</p>` : "",
    `<p style="margin:16px 0 0;">${escapeEmailHtml(copy.regards)}<br><strong>${escapeEmailHtml(params.association.fullName)}</strong><br>${escapeEmailHtml(contactEmail)}</p>`,
  ].join("");

  return {
    subject: `${params.eventTitle} - ${copy.subjectSuffix}`,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association: params.association,
      heading: `${params.eventTitle} - ${copy.subjectSuffix}`,
      bodyHtml,
      footerLines: [copy.noReply],
      locale,
    }),
    locale,
  };
}

export function buildEventSignupManagementEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  eventTitle: string;
  eventDate: Date;
  deadline: Date;
  manageLinks: Array<{ attendeeName?: string; url: string }>;
}): RenderedMultipartEmail {
  const locale = params.locale;
  const eventDateStr = formatHelsinkiDateTime(params.eventDate);
  const deadlineStr = formatHelsinkiDateTime(params.deadline);
  const contactEmail = params.association.email;
  const siteUrl = params.association.siteUrl.replace(/\/+$/, "");

  const copy =
    locale === "en"
      ? {
          subject: `[${params.association.shortName}] Manage registration: ${params.eventTitle}`,
          heading: "Manage your registration",
          greeting: "Hi!",
          intro: "You requested a link to edit or cancel your registration.",
          eventLabel: "Event",
          openLink: "Open the link below:",
          buttonLabel: "Manage registration",
          deadlineNote: `The link is valid until ${deadlineStr}.`,
          ignoreNote: "If you did not request this, you can safely ignore this email.",
          contactNote: `If you have questions, contact the board via ${contactEmail}.`,
          regards: "Regards,",
          websiteLabel: "Website",
        }
      : locale === "fi"
        ? {
            subject: `[${params.association.shortName}] Muokkaa ilmoittautumista: ${params.eventTitle}`,
            heading: "Muokkaa ilmoittautumistasi",
            greeting: "Hei!",
            intro: "Pyysit linkkiä ilmoittautumisesi muokkaamiseen tai peruuttamiseen.",
            eventLabel: "Tapahtuma",
            openLink: "Avaa alla oleva linkki:",
            buttonLabel: "Hallinnoi ilmoittautumista",
            deadlineNote: `Linkki on voimassa ${deadlineStr} saakka.`,
            ignoreNote: "Jos et pyytänyt tätä, voit jättää tämän viestin huomiotta.",
            contactNote: `Jos sinulla on kysyttävää, ota yhteyttä hallitukseen osoitteessa ${contactEmail}.`,
            regards: "Terveisin,",
            websiteLabel: "Verkkosivusto",
          }
        : {
            subject: `[${params.association.shortName}] Ändra eller avanmäl: ${params.eventTitle}`,
            heading: "Ändra eller avanmäl din anmälan",
            greeting: "Hej!",
            intro: "Du bad om en länk för att ändra eller avanmäla din anmälan.",
            eventLabel: "Evenemang",
            openLink: "Öppna länken nedan:",
            buttonLabel: "Hantera anmälan",
            deadlineNote: `Länken fungerar till ${deadlineStr}.`,
            ignoreNote: "Om du inte bad om det här kan du bortse från mejlet.",
            contactNote: `Har du frågor, kontakta styrelsen via ${contactEmail}.`,
            regards: "Hälsningar,",
            websiteLabel: "Webbplatsen",
          };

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
    params.association.fullName,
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
        renderPrimaryButtonHtml(label, entry.url, params.association) +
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
    `<p style="margin:16px 0 0;">${escapeEmailHtml(copy.regards)}<br><strong>${escapeEmailHtml(params.association.fullName)}</strong></p>`,
  ].join("");

  return {
    subject: copy.subject,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association: params.association,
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
  const locale = params.locale;
  const siteUrl = params.association.siteUrl.replace(/\/+$/, "");
  const startDate = formatHelsinkiDate(params.startsAt);
  const startTime = formatHelsinkiTime(params.startsAt);
  const endDate = formatHelsinkiDate(params.endsAt);
  const endTime = formatHelsinkiTime(params.endsAt);
  const timeRange = sameHelsinkiDay(params.startsAt, params.endsAt)
    ? `${startDate} ${startTime} - ${endTime}`
    : `${startDate} ${startTime} - ${endDate} ${endTime}`;

  const cancelUrl = params.cancelCode
    ? `${siteUrl}/booking/cancel?code=${encodeURIComponent(params.cancelCode)}`
    : params.isMemberBooking
      ? `${siteUrl}/booking/mine`
      : null;

  const contactEmail = params.association.email;
  const copy =
    locale === "en"
      ? {
          subject: `[${params.association.shortName}] Booking confirmed: ${params.roomName}`,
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
          contactNote: `Questions about the booking? Contact the board via ${contactEmail}.`,
          reasonNote: "You received this email because you booked a room.",
        }
      : locale === "fi"
        ? {
            subject: `[${params.association.shortName}] Varaus vahvistettu: ${params.roomName}`,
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
            contactNote: `Kysyttävää varauksesta? Ota yhteyttä hallitukseen: ${contactEmail}.`,
            reasonNote: "Sait tämän viestin, koska varasit tilan.",
          }
        : {
            subject: `[${params.association.shortName}] Bokningen är bekräftad: ${params.roomName}`,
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
            contactNote: `Har du frågor om bokningen, kontakta styrelsen via ${contactEmail}.`,
            reasonNote: "Du får det här meddelandet för att du bokade ett utrymme.",
          };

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

  const cancelHtml = params.cancelCode
    ? [
        `<h2 style="margin:20px 0 8px;font-size:15px;">${escapeEmailHtml(copy.cancelHeading)}</h2>`,
        `<p style="margin:0 0 10px;font-size:14px;">${escapeEmailHtml(copy.externalCancelText)}</p>`,
        `<div style="margin:12px 0;padding:12px 16px;background:#f4f4f5;border:1px solid #d4d4d8;border-radius:8px;text-align:center;">`,
        `<div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#52525b;">${escapeEmailHtml(copy.cancelCodeLabel)}</div>`,
        `<div style="margin-top:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:20px;font-weight:700;letter-spacing:0.12em;">${escapeEmailHtml(params.cancelCode)}</div>`,
        `</div>`,
        `<p style="margin:8px 0 0;font-size:12px;color:#52525b;">${escapeEmailHtml(copy.saveCodeNote)}</p>`,
        cancelUrl ? renderPrimaryButtonHtml(copy.cancelButton, cancelUrl, params.association) : "",
      ].join("")
    : [
        `<h2 style="margin:20px 0 8px;font-size:15px;">${escapeEmailHtml(copy.cancelHeading)}</h2>`,
        `<p style="margin:0 0 10px;font-size:14px;">${escapeEmailHtml(copy.memberCancelText)}</p>`,
        cancelUrl ? renderPrimaryButtonHtml(copy.cancelButton, cancelUrl, params.association) : "",
      ].join("");

  const bodyHtml = [renderKeyValueTableHtml(rows), cancelHtml].join("");

  return {
    subject: copy.subject,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association: params.association,
      heading: copy.heading,
      bodyHtml,
      footerLines: [copy.contactNote, copy.reasonNote],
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
  const locale = params.association.defaultLocale;
  const copy =
    locale === "en"
      ? {
          subject: `[${params.association.shortName}] New feedback (${params.auditLabel})`,
          heading: "New feedback received",
          intro: "A new feedback submission has been received. Open the admin panel to read it.",
          button: "Review in admin",
          footer: "Feedback contents are intentionally omitted from email notifications.",
        }
      : locale === "fi"
        ? {
            subject: `[${params.association.shortName}] Uusi palaute (${params.auditLabel})`,
            heading: "Uusi palaute saapunut",
            intro: "Uusi palaute on vastaanotettu. Avaa hallintapaneeli lukeaksesi sen.",
            button: "Avaa hallintapaneelissa",
            footer: "Palautteen sisältöä ei lähetetä sähköpostitse.",
          }
        : {
            subject: `[${params.association.shortName}] Ny feedback har inkommit (${params.auditLabel})`,
            heading: "Ny feedback har inkommit",
            intro: "Ny feedback har inkommit. Öppna adminpanelen för att läsa meddelandet.",
            button: "Granska i admin",
            footer: "Innehållet skickas av integritetsskäl aldrig i e-post.",
          };

  return {
    subject: copy.subject,
    textBody: `${copy.intro}\n\n${params.submissionUrl}\n`,
    htmlBody: renderBrandedEmailHtml({
      association: params.association,
      heading: copy.heading,
      bodyHtml:
        `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.intro)}</p>` +
        renderPrimaryButtonHtml(copy.button, params.submissionUrl, params.association),
      footerLines: [copy.footer],
      locale,
    }),
    locale,
  };
}

export function buildHarassmentAdminNotificationEmail(params: {
  association: AssociationConfig;
  redactedLabel: string;
  reportUrl: string;
}): RenderedMultipartEmail {
  const locale = params.association.defaultLocale;
  const copy =
    locale === "en"
      ? {
          subject: `[${params.association.shortName}] New harassment report (${params.redactedLabel})`,
          heading: "New confidential report",
          intro:
            "A new confidential harassment report has been submitted. Open the admin panel to review it.",
          button: "Review in admin",
          footer: "Report contents are intentionally omitted from email notifications.",
        }
      : locale === "fi"
        ? {
            subject: `[${params.association.shortName}] Uusi häirintäilmoitus (${params.redactedLabel})`,
            heading: "Uusi luottamuksellinen ilmoitus",
            intro:
              "Uusi luottamuksellinen häirintäilmoitus on vastaanotettu. Avaa hallintapaneeli käsitelläksesi sen.",
            button: "Avaa hallintapaneelissa",
            footer: "Ilmoituksen sisältöä ei lähetetä sähköpostitse.",
          }
        : {
            subject: `[${params.association.shortName}] Ny trakasserianmälan har inkommit (${params.redactedLabel})`,
            heading: "Ny trakasserianmälan har inkommit",
            intro:
              "En ny konfidentiell trakasserianmälan har inkommit. Öppna adminpanelen för att granska ärendet.",
            button: "Granska i admin",
            footer: "Anmälan skickas av sekretesskäl aldrig i e-post.",
          };

  return {
    subject: copy.subject,
    textBody: `${copy.intro}\n\n${params.reportUrl}\n`,
    htmlBody: renderBrandedEmailHtml({
      association: params.association,
      heading: copy.heading,
      bodyHtml:
        `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.intro)}</p>` +
        renderPrimaryButtonHtml(copy.button, params.reportUrl, params.association),
      footerLines: [copy.footer],
      locale,
    }),
    locale,
  };
}
