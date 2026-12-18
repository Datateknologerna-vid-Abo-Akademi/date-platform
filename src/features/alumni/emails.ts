import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { escapeEmailHtml, renderBrandedEmailHtml } from "@/platform/email/templates";

export interface AlumniIdentity {
  name: string;
  shortName: string;
  email: string;
  siteUrl: string;
  feeEur?: number;
  paymentRecipient?: string;
  iban?: string;
  bic?: string;
}

export interface AlumniPaymentOverrides {
  feeEur?: number;
  paymentRecipient?: string;
  iban?: string;
  bic?: string;
}

export function getAlumniIdentity(
  association: AssociationConfig,
  overrides?: AlumniPaymentOverrides,
): AlumniIdentity {
  return {
    name: association.alumni?.name || association.fullName,
    shortName: association.alumni?.shortName || association.shortName,
    email: association.alumni?.email || association.email,
    siteUrl: association.siteUrl.replace(/\/+$/, ""),
    feeEur: overrides?.feeEur ?? association.alumni?.feeEur,
    paymentRecipient:
      overrides?.paymentRecipient?.trim() ||
      association.alumni?.paymentRecipient?.trim() ||
      association.fullName,
    iban: overrides?.iban?.trim() || association.alumni?.iban?.trim() || undefined,
    bic: overrides?.bic?.trim() || association.alumni?.bic?.trim() || undefined,
  };
}

export interface BuiltAlumniEmail {
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  locale: SupportedLocale;
}

export function buildAlumniWelcomeEmail(params: {
  association: AssociationConfig;
  to: string;
  fullName: string;
  reference: string;
  paymentOverrides?: AlumniPaymentOverrides;
}): BuiltAlumniEmail {
  const identity = getAlumniIdentity(params.association, params.paymentOverrides);
  const feeText =
    typeof identity.feeEur === "number" && Number.isFinite(identity.feeEur)
      ? `${identity.feeEur} euro`
      : null;
  const introLine = feeText
    ? `För att slutföra processen, vänligen betala medlemsavgiften på ${feeText} till:`
    : "För att slutföra processen, vänligen betala medlemsavgiften till:";

  const paymentRows: Array<{ label: string; value: string; mono?: boolean }> = [
    ...(identity.paymentRecipient
      ? [{ label: "Mottagare", value: identity.paymentRecipient }]
      : []),
    ...(identity.iban ? [{ label: "Kontonummer", value: identity.iban, mono: true }] : []),
    ...(identity.bic ? [{ label: "BIC", value: identity.bic, mono: true }] : []),
    { label: "Referens", value: params.reference, mono: true },
  ];

  const textBody = [
    "Bäste Alumn,",
    "",
    `Tack för din anmälan till ${identity.name}!`,
    "",
    introLine,
    "",
    ...paymentRows.map((row) => `${row.label}: ${row.value}`),
    "",
    "Efter att betalningen är gjord kommer du att bli tillagd i vårt medlemsregister.",
    "",
    `Kom även ihåg att hålla dina kontaktuppgifter uppdaterade via ${identity.siteUrl} så att vi alltid når dig.`,
    "",
    "Mvh,",
    identity.name,
    "",
    "Detta är ett automatiskt meddelande och skall ej besvaras.",
    "",
  ].join("\n");

  const tableHtml =
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:14px 0;padding:12px 16px;background:#f9fafb;border:1px solid #e4e4e7;border-radius:8px;">` +
    paymentRows
      .map(
        (row) =>
          `<tr><td style="padding:6px 12px 6px 0;color:#52525b;font-size:13px;font-weight:600;white-space:nowrap;">${escapeEmailHtml(row.label)}</td>` +
          `<td style="padding:6px 0;color:#18181b;font-size:14px;${row.mono ? "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;" : ""}">${escapeEmailHtml(row.value)}</td></tr>`,
      )
      .join("") +
    `</table>`;

  const htmlBody = renderBrandedEmailHtml({
    association: params.association,
    heading: `Välkommen till ${identity.shortName}`,
    locale: params.association.defaultLocale,
    bodyHtml: [
      `<p style="margin:0 0 12px;">Bäste Alumn,</p>`,
      `<p style="margin:0 0 12px;">Tack för din anmälan till ${escapeEmailHtml(identity.name)}!</p>`,
      `<p style="margin:0 0 12px;">${escapeEmailHtml(introLine)}</p>`,
      tableHtml,
      `<p style="margin:12px 0;">Efter att betalningen är gjord kommer du att bli tillagd i vårt medlemsregister.</p>`,
      `<p style="margin:12px 0;">Kom även ihåg att hålla dina kontaktuppgifter uppdaterade via <a href="${escapeEmailHtml(identity.siteUrl)}">${escapeEmailHtml(identity.siteUrl)}</a> så att vi alltid når dig.</p>`,
      `<p style="margin:16px 0 0;">Mvh,<br><strong>${escapeEmailHtml(identity.name)}</strong></p>`,
    ].join(""),
    footerLines: ["Detta är ett automatiskt meddelande och skall ej besvaras."],
  });

  return {
    to: params.to,
    subject: `Välkommen till ${identity.shortName} - Betalningsinstruktioner`,
    textBody,
    htmlBody,
    locale: params.association.defaultLocale,
  };
}

export function buildAlumniAdminNotification(params: {
  association: AssociationConfig;
  to: string;
  fullName: string;
  email: string;
  operation: "CREATE" | "UPDATE";
}): BuiltAlumniEmail {
  const identity = getAlumniIdentity(params.association);
  const adminUrl = `${identity.siteUrl}/admin/alumni`;
  const textBody = [
    `${params.fullName} har registrerat sig till ${identity.name}.`,
    "",
    `E-postadress: ${params.email}`,
    `Åtgärd: ${params.operation}`,
    `Full information: ${adminUrl}`,
    "",
  ].join("\n");

  const htmlBody = renderBrandedEmailHtml({
    association: params.association,
    heading: `${identity.shortName} - Ny medlem`,
    locale: params.association.defaultLocale,
    bodyHtml: [
      `<p style="margin:0 0 12px;"><strong>${escapeEmailHtml(params.fullName)}</strong> har registrerat sig till ${escapeEmailHtml(identity.name)}.</p>`,
      `<p style="margin:0 0 8px;">E-postadress: ${escapeEmailHtml(params.email)}<br>Åtgärd: ${escapeEmailHtml(params.operation)}</p>`,
      `<p style="margin:14px 0 0;"><a href="${escapeEmailHtml(adminUrl)}">Öppna i admin</a></p>`,
    ].join(""),
  });

  return {
    to: params.to,
    subject: `${identity.shortName} - Ny medlem ${params.fullName}`,
    textBody,
    htmlBody,
    locale: params.association.defaultLocale,
  };
}

export function buildAlumniUpdateTokenEmail(params: {
  association: AssociationConfig;
  to: string;
  token: string;
}): BuiltAlumniEmail {
  const identity = getAlumniIdentity(params.association);
  const updateUrl = `${identity.siteUrl}/alumni/update/${encodeURIComponent(params.token)}`;
  const textBody = [
    "Bäste alumn,",
    "Du kan uppdatera dina uppgifter genom att klicka på länken nedan:",
    updateUrl,
    "Länken är giltig i 24 timmar.",
    `Ifall du vill ändra din e-postaddress, vänligen kontakta styrelsen på ${identity.email}.`,
    "Med vänliga hälsningar,",
    identity.name,
    "",
  ].join("\n");

  const bg = params.association.palette.primary || "#111111";
  const fg = params.association.palette.primaryForeground || "#ffffff";
  const htmlBody = renderBrandedEmailHtml({
    association: params.association,
    heading: "Uppdatera dina alumneuppgifter",
    locale: params.association.defaultLocale,
    bodyHtml: [
      `<p style="margin:0 0 12px;">Bäste alumn,</p>`,
      `<p style="margin:0 0 12px;">Du kan uppdatera dina uppgifter genom att klicka på knappen nedan:</p>`,
      `<p style="margin:18px 0;"><a href="${escapeEmailHtml(updateUrl)}" style="display:inline-block;padding:10px 18px;background:${escapeEmailHtml(bg)};color:${escapeEmailHtml(fg)};text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">Uppdatera uppgifter</a></p>`,
      `<p style="margin:0 0 12px;font-size:12px;word-break:break-all;color:#52525b;"><a href="${escapeEmailHtml(updateUrl)}" style="color:#52525b;">${escapeEmailHtml(updateUrl)}</a></p>`,
      `<p style="margin:12px 0;">Länken är giltig i 24 timmar.</p>`,
      `<p style="margin:12px 0;">Ifall du vill ändra din e-postadress, vänligen kontakta styrelsen på ${escapeEmailHtml(identity.email)}.</p>`,
      `<p style="margin:16px 0 0;">Med vänliga hälsningar,<br><strong>${escapeEmailHtml(identity.name)}</strong></p>`,
    ].join(""),
  });

  return {
    to: params.to,
    subject: `[${params.association.shortName}] Uppdatera dina alumneuppgifter`,
    textBody,
    htmlBody,
    locale: params.association.defaultLocale,
  };
}
