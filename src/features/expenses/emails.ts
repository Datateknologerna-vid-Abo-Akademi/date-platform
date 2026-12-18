import type { AssociationConfig } from "@associations/schema";
import { formatPaymentMethod } from "./validation";

function formatClaimRef(claim: { id: string; legacyId?: number | null }): string {
  return claim.legacyId != null ? String(claim.legacyId) : claim.id.slice(0, 8);
}

function formatEur(amountCents: number, locale: "sv" | "en" | "fi"): string {
  const raw = (amountCents / 100).toFixed(2);
  return locale === "en" ? raw : raw.replace(".", ",");
}

function formatDateForLocale(date: Date, locale: "sv" | "en" | "fi"): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale === "fi" ? "fi-FI" : "sv-FI", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).format(date);
}

export function buildExpenseBoardNotificationEmail(params: {
  association: AssociationConfig;
  claim: {
    id: string;
    legacyId?: number | null;
    recipientName: string;
    amountCents: number;
    paymentMethod: string;
    description: string;
  };
  submitterName: string;
  adminUrl: string;
  attached: boolean;
}): { to: string; subject: string; textBody: string; locale: "sv" | "en" | "fi" } {
  const locale = params.association.defaultLocale;
  const ref = formatClaimRef(params.claim);
  const amount = formatEur(params.claim.amountCents, locale);
  const method = formatPaymentMethod(params.claim.paymentMethod, locale);

  if (locale === "en") {
    return {
      to: params.association.email,
      locale,
      subject: `New expense claim #${ref}: ${amount} EUR`,
      textBody: [
        "A new expense claim is waiting for the board's decision.",
        "",
        `Claim: #${ref}`,
        `Recipient: ${params.claim.recipientName}`,
        `Amount: ${amount} EUR`,
        `Payment method: ${method}`,
        `Submitted by: ${params.submitterName || "-"}`,
        "",
        "Description:",
        params.claim.description,
        "",
        params.attached
          ? "The form with receipts and bank account number is attached as a PDF."
          : "The PDF form could not be attached. Receipts and bank account details are available in admin.",
        "Record the decision in admin:",
        params.adminUrl,
      ].join("\n"),
    };
  }

  if (locale === "fi") {
    return {
      to: params.association.email,
      locale,
      subject: `Uusi kulukorvaus #${ref}: ${amount} EUR`,
      textBody: [
        "Uusi kulukorvaus odottaa hallituksen päätöstä.",
        "",
        `Numero: #${ref}`,
        `Saaja: ${params.claim.recipientName}`,
        `Summa: ${amount} EUR`,
        `Maksutapa: ${method}`,
        `Lähettäjä: ${params.submitterName || "-"}`,
        "",
        "Kuvaus:",
        params.claim.description,
        "",
        params.attached
          ? "Lomake kuitteineen ja tilinumeroineen on liitetty PDF-tiedostona."
          : "PDF-lomaketta ei voitu liittää. Kuitit ja tilinumero löytyvät hallintapaneelista.",
        "Kirjaa päätös hallintapaneelissa:",
        params.adminUrl,
      ].join("\n"),
    };
  }

  return {
    to: params.association.email,
    locale: "sv",
    subject: `Ny kostnadsersättning #${ref}: ${amount} EUR`,
    textBody: [
      "En ny kostnadsersättning väntar på styrelsens beslut.",
      "",
      `Nummer: #${ref}`,
      `Mottagare: ${params.claim.recipientName}`,
      `Belopp: ${amount} EUR`,
      `Betalningsmetod: ${method}`,
      `Inskickad av: ${params.submitterName || "-"}`,
      "",
      "Beskrivning:",
      params.claim.description,
      "",
      params.attached
        ? "Blanketten med kvittona och kontonumret är bifogad som PDF."
        : "Blanketten kunde inte bifogas. Kvittona och kontonumret finns i admin.",
      "Registrera beslutet i admin:",
      params.adminUrl,
    ].join("\n"),
  };
}

export function buildExpenseDecisionEmail(params: {
  association: AssociationConfig;
  to: string;
  claim: {
    id: string;
    legacyId?: number | null;
    recipientName: string;
    amountCents: number;
    status: "approved" | "rejected";
    reviewedAt: Date;
    decisionNote: string;
  };
  claimUrl: string;
}): { to: string; subject: string; textBody: string; locale: "sv" | "en" | "fi" } {
  const locale = params.association.defaultLocale;
  const ref = formatClaimRef(params.claim);
  const amount = formatEur(params.claim.amountCents, locale);
  const dateText = formatDateForLocale(params.claim.reviewedAt, locale);
  const approved = params.claim.status === "approved";
  const note = params.claim.decisionNote.trim();

  if (locale === "en") {
    return {
      to: params.to,
      locale,
      subject: approved
        ? `Your expense claim #${ref} has been approved`
        : `Your expense claim #${ref} has been rejected`,
      textBody: [
        approved
          ? "The board has approved your expense claim."
          : "The board has rejected your expense claim.",
        "",
        `Claim: #${ref}`,
        `Recipient: ${params.claim.recipientName}`,
        `Amount: ${amount} EUR`,
        `Decision date: ${dateText}`,
        ...(note ? ["", "Reason:", note] : []),
        "",
        "View the expense claim and decision here:",
        params.claimUrl,
      ].join("\n"),
    };
  }

  if (locale === "fi") {
    return {
      to: params.to,
      locale,
      subject: approved
        ? `Kulukorvauksesi #${ref} on hyväksytty`
        : `Kulukorvauksesi #${ref} on hylätty`,
      textBody: [
        approved
          ? "Hallitus on hyväksynyt kulukorvauksesi."
          : "Hallitus on hylännyt kulukorvauksesi.",
        "",
        `Numero: #${ref}`,
        `Saaja: ${params.claim.recipientName}`,
        `Summa: ${amount} EUR`,
        `Päätöspäivä: ${dateText}`,
        ...(note ? ["", "Perustelu:", note] : []),
        "",
        "Näet kulukorvauksen ja päätöksen täältä:",
        params.claimUrl,
      ].join("\n"),
    };
  }

  return {
    to: params.to,
    locale: "sv",
    subject: approved
      ? `Din kostnadsersättning #${ref} har godkänts`
      : `Din kostnadsersättning #${ref} har nekats`,
    textBody: [
      approved
        ? "Styrelsen har godkänt din kostnadsersättning."
        : "Styrelsen har nekat din kostnadsersättning.",
      "",
      `Nummer: #${ref}`,
      `Mottagare: ${params.claim.recipientName}`,
      `Belopp: ${amount} EUR`,
      `Beslutsdatum: ${dateText}`,
      ...(note ? ["", "Motivering:", note] : []),
      "",
      "Du ser kostnadsersättningen och beslutet här:",
      params.claimUrl,
    ].join("\n"),
  };
}
