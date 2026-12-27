import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import {
  escapeEmailHtml,
  formatHelsinkiDateTime,
  type RenderedMultipartEmail,
  renderBrandedEmailHtml,
  renderKeyValueTableHtml,
  renderPrimaryButtonHtml,
} from "@/platform/email/templates";

export function buildEventReservePromotedEmail(params: {
  association: AssociationConfig;
  locale: SupportedLocale;
  eventTitle: string;
  eventDate: Date;
  eventUrl: string;
  attendeeName: string;
  cancellingDeadline?: Date | null;
}): RenderedMultipartEmail {
  const { locale, association } = params;
  const eventDateStr = formatHelsinkiDateTime(params.eventDate);
  const cancelStr = params.cancellingDeadline
    ? formatHelsinkiDateTime(params.cancellingDeadline)
    : null;

  const copyByLocale: Record<
    SupportedLocale,
    {
      subjectSuffix: string;
      greeting: string;
      intro: string;
      eventLabel: string;
      dateLabel: string;
      buttonLabel: string;
      cannotAttend: string;
      cancelNote: string | null;
      noReply: string;
      regards: string;
    }
  > = {
    en: {
      subjectSuffix: "You have received a spot!",
      greeting: `Hi ${params.attendeeName},`,
      intro: `Good news! A spot opened up and you have been moved off the reserve list into a confirmed spot for ${params.eventTitle}.`,
      eventLabel: "Event",
      dateLabel: "Date",
      buttonLabel: "View event",
      cannotAttend: `If you can no longer attend, please cancel your registration via the event page or notify the organizers as soon as possible (${association.email}) so the spot can be offered to the next person on the reserve list.`,
      cancelNote: cancelStr ? `Cancellation deadline: ${cancelStr}.` : null,
      noReply: `NOTE: Do not reply to this email. Direct any questions to ${association.email}.`,
      regards: "Best regards,",
    },
    fi: {
      subjectSuffix: "Olet saanut paikan!",
      greeting: `Hei ${params.attendeeName},`,
      intro: `Hyviä uutisia! Paikka vapautui ja sinut on siirretty varasijalta vahvistetulle paikalle tapahtumaan ${params.eventTitle}.`,
      eventLabel: "Tapahtuma",
      dateLabel: "Aika",
      buttonLabel: "Avaa tapahtuma",
      cannotAttend: `Jos et enää pääse osallistumaan, peruuta ilmoittautumisesi tapahtumasivun kautta tai ilmoita järjestäjille mahdollisimman pian (${association.email}), jotta paikka voidaan tarjota seuraavalle varasijalla olevalle.`,
      cancelNote: cancelStr ? `Viimeinen peruutusaika: ${cancelStr}.` : null,
      noReply: `HUOM! Älä vastaa tähän viestiin. Kysymykset voi lähettää osoitteeseen ${association.email}.`,
      regards: "Ystävällisin terveisin,",
    },
    sv: {
      subjectSuffix: "Du har fått en plats!",
      greeting: `Hej ${params.attendeeName},`,
      intro: `Goda nyheter! En plats blev ledig och du har flyttats upp från reservlistan till en bekräftad plats på ${params.eventTitle}.`,
      eventLabel: "Evenemang",
      dateLabel: "Tidpunkt",
      buttonLabel: "Öppna evenemanget",
      cannotAttend: `Om du inte längre kan delta, vänligen avanmäl dig via evenemangssidan eller meddela arrangörerna så snart som möjligt (${association.email}) så att platsen kan gå vidare till nästa person på reservlistan.`,
      cancelNote: cancelStr ? `Sista avanmälningstid: ${cancelStr}.` : null,
      noReply: `OBS! Svara inte på detta mail utan frågor och dylikt skall riktas åt ${association.email}!`,
      regards: "Med vänliga hälsningar,",
    },
  };

  const copy = copyByLocale[locale] ?? copyByLocale.sv;
  const subject = `${params.eventTitle} - ${copy.subjectSuffix}`;
  const rows = [
    { label: copy.eventLabel, value: params.eventTitle },
    { label: copy.dateLabel, value: eventDateStr },
  ];

  const textLines = [
    subject,
    "",
    copy.greeting,
    "",
    copy.intro,
    "",
    `${copy.eventLabel}: ${params.eventTitle}`,
    `${copy.dateLabel}: ${eventDateStr}`,
    params.eventUrl,
    "",
    copy.cannotAttend,
    ...(copy.cancelNote ? ["", copy.cancelNote] : []),
    "",
    copy.noReply,
    "",
    copy.regards,
    association.fullName,
    association.email,
    "",
  ];

  const bodyHtml = [
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.greeting)}</p>`,
    `<p style="margin:0 0 12px;">${escapeEmailHtml(copy.intro)}</p>`,
    renderKeyValueTableHtml(rows),
    renderPrimaryButtonHtml(copy.buttonLabel, params.eventUrl, association),
    `<p style="margin:12px 0;">${escapeEmailHtml(copy.cannotAttend)}</p>`,
    copy.cancelNote
      ? `<p style="margin:12px 0;padding:10px 14px;background:#fefce8;border:1px solid #fde047;border-radius:6px;font-size:13px;color:#713f12;">${escapeEmailHtml(copy.cancelNote)}</p>`
      : "",
    `<p style="margin:16px 0 0;">${escapeEmailHtml(copy.regards)}<br><strong>${escapeEmailHtml(association.fullName)}</strong><br>${escapeEmailHtml(association.email)}</p>`,
  ].join("");

  return {
    subject,
    textBody: textLines.join("\n"),
    htmlBody: renderBrandedEmailHtml({
      association,
      heading: subject,
      bodyHtml,
      footerLines: [copy.noReply],
      locale,
    }),
    locale,
  };
}
