import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "Expense claims": {
    sv: "Kostnadsersättningar",
    fi: "Kulukorvaukset",
  },
  "Treasurer signatures": {
    sv: "Kassörssignaturer",
    fi: "Rahastonhoitajan allekirjoitukset",
  },
  "Review member expense claims, receipts, and treasurer signatures.": {
    sv: "Granska medlemmars kostnadsersättningar, kvitton, signering och utbetalningar.",
    fi: "Tarkista jäsenten kulukorvaukset, kuitit, allekirjoitukset ja maksut.",
  },
  Unpaid: {
    sv: "Obetalda",
    fi: "Maksamattomat",
  },
  Paid: {
    sv: "Betalda",
    fi: "Maksetut",
  },
  All: {
    sv: "Alla",
    fi: "Kaikki",
  },
  Pending: {
    sv: "Väntar",
    fi: "Odottaa",
  },
  Approved: {
    sv: "Godkänd",
    fi: "Hyväksytty",
  },
  Rejected: {
    sv: "Avslagen",
    fi: "Hylätty",
  },
  Signed: {
    sv: "Signerad",
    fi: "Allekirjoitettu",
  },
  Unsigned: {
    sv: "Osignerad",
    fi: "Allekirjoittamaton",
  },
  Stage: {
    sv: "Skede",
    fi: "Vaihe",
  },
  "All stages": {
    sv: "Alla skeden",
    fi: "Kaikki vaiheet",
  },
  "Next step": {
    sv: "Nästa steg",
    fi: "Seuraava vaihe",
  },
  Approve: {
    sv: "Godkänn",
    fi: "Hyväksy",
  },
  Reject: {
    sv: "Neka",
    fi: "Hylkää",
  },
  Sign: {
    sv: "Signera",
    fi: "Allekirjoita",
  },
  "Sign claim": {
    sv: "Signera utlägg",
    fi: "Allekirjoita korvaus",
  },
  "Mark paid": {
    sv: "Markera betald",
    fi: "Merkitse maksetuksi",
  },
  "Decision date": {
    sv: "Beslutsdatum",
    fi: "Päätöspäivä",
  },
  "Paid date": {
    sv: "Betalningsdatum",
    fi: "Maksupäivä",
  },
  "Reason / motivation": {
    sv: "Motivering",
    fi: "Perustelu",
  },
  "Required when rejecting": {
    sv: "Obligatorisk vid avslag",
    fi: "Pakollinen hylättäessä",
  },
  "Optional note shown to the member": {
    sv: "Valfri kommentar som visas för medlemmen",
    fi: "Valinnainen perustelu jäsenelle",
  },
  "Record decision": {
    sv: "Registrera beslut",
    fi: "Kirjaa päätös",
  },
  "Confirm signing": {
    sv: "Bekräfta signering",
    fi: "Vahvista allekirjoitus",
  },
  "Confirm payment": {
    sv: "Bekräfta utbetalning",
    fi: "Vahvista maksu",
  },
  "Reset to pending": {
    sv: "Återställ till väntande",
    fi: "Palauta odottavaksi",
  },
  "Remove signature": {
    sv: "Ta bort signatur",
    fi: "Poista allekirjoitus",
  },
  "Undo payment": {
    sv: "Ångra utbetalning",
    fi: "Peru maksu",
  },
  "Undo steps": {
    sv: "Ångra steg",
    fi: "Peruuta vaiheita",
  },
  "Paid archive": {
    sv: "Betalda arkiv",
    fi: "Maksettujen arkisto",
  },
  "Open paid archive": {
    sv: "Öppna betalda arkivet",
    fi: "Avaa maksettujen arkisto",
  },
  "Search description, recipient, or submitter": {
    sv: "Sök beskrivning, mottagare eller inskickare",
    fi: "Hae kuvausta, saajaa tai lähettäjää",
  },
  "No expense claims match these filters": {
    sv: "Inga kostnadsersättningar matchar dessa filter",
    fi: "Yksikään kulukorvaus ei vastaa suodattimia",
  },
  "No unpaid expense claims": {
    sv: "Inga obetalda kostnadsersättningar",
    fi: "Ei maksamattomia kulukorvauksia",
  },
  "No paid expense claims yet": {
    sv: "Inga betalda kostnadsersättningar ännu",
    fi: "Ei vielä maksettuja kulukorvauksia",
  },
  "No expense claims yet": {
    sv: "Inga kostnadsersättningar ännu",
    fi: "Ei vielä kulukorvauksia",
  },
  "Try a different search or clear the filters.": {
    sv: "Prova en annan sökning eller rensa filtren.",
    fi: "Kokeile toista hakua tai tyhjennä suodattimet.",
  },
  "Claims appear here when members submit expenses through the public form.": {
    sv: "Ersättningar visas här när medlemmar skickar in utlägg via formuläret.",
    fi: "Kulukorvaukset näkyvät täällä, kun jäsenet lähettävät niitä lomakkeella.",
  },
  "Selected claims": {
    sv: "Valda utlägg",
    fi: "Valitut korvaukset",
  },
  "Clear selection": {
    sv: "Rensa urval",
    fi: "Tyhjennä valinta",
  },
  "New signature": {
    sv: "Ny signatur",
    fi: "Uusi allekirjoitus",
  },
  "Add signature": {
    sv: "Lägg till signatur",
    fi: "Lisää allekirjoitus",
  },
  "Edit signature": {
    sv: "Redigera signatur",
    fi: "Muokkaa allekirjoitusta",
  },
  "Signature name": {
    sv: "Signaturens namn",
    fi: "Allekirjoituksen nimi",
  },
  "Signature image": {
    sv: "Signaturbild",
    fi: "Allekirjoituskuva",
  },
  "Scale (%)": {
    sv: "Skala (%)",
    fi: "Skaala (%)",
  },
  Active: {
    sv: "Aktiv",
    fi: "Aktiivinen",
  },
  Inactive: {
    sv: "Inaktiv",
    fi: "Ei aktiivinen",
  },
  "Active signature": {
    sv: "Aktiv signatur",
    fi: "Aktiivinen allekirjoitus",
  },
  "Preview on form": {
    sv: "Förhandsgranska på blankett",
    fi: "Esikatsele lomakkeella",
  },
  "Save signature": {
    sv: "Spara signatur",
    fi: "Tallenna allekirjoitus",
  },
  "Delete signature": {
    sv: "Radera signatur",
    fi: "Poista allekirjoitus",
  },
  "Delete claim": {
    sv: "Radera utlägg",
    fi: "Poista korvaus",
  },
  "Used on claims": {
    sv: "Använd på utlägg",
    fi: "Käytetty korvauksissa",
  },
  "No treasurer signatures yet": {
    sv: "Inga kassörssignaturer ännu",
    fi: "Ei vielä allekirjoituksia",
  },
  "Upload a signature image to stamp onto approved expense PDFs.": {
    sv: "Ladda upp en signaturbild för att stämpla godkända utläggsblanketter.",
    fi: "Lataa allekirjoituskuva hyväksyttyihin kulukorvauslomakkeisiin.",
  },
  "You do not have permission to view expense claims.": {
    sv: "Du har inte behörighet att visa kostnadsersättningar.",
    fi: "Sinulla ei ole oikeutta tarkastella kulukorvauksia.",
  },
  "You do not have permission to view treasurer signatures.": {
    sv: "Du har inte behörighet att visa kassörssignaturer.",
    fi: "Sinulla ei ole oikeutta tarkastella rahastonhoitajan allekirjoituksia.",
  },
  "Claim details": {
    sv: "Uppgifter om utlägget",
    fi: "Korvauksen tiedot",
  },
  "Edit claim": {
    sv: "Redigera utlägg",
    fi: "Muokkaa korvausta",
  },
  "Save claim": {
    sv: "Spara utlägg",
    fi: "Tallenna korvaus",
  },
  "Payment method": {
    sv: "Betalningsmetod",
    fi: "Maksutapa",
  },
  "Bank account": {
    sv: "Kontonummer",
    fi: "Tilinumero",
  },
  "Bank transfer": {
    sv: "Banköverföring",
    fi: "Tilisiirto",
  },
  Cash: {
    sv: "Kontant",
    fi: "Käteinen",
  },
  "Submitted by": {
    sv: "Inskickad av",
    fi: "Lähettäjä",
  },
  "Submitted at": {
    sv: "Inskickad",
    fi: "Lähetetty",
  },
  "Reviewed by": {
    sv: "Behandlad av",
    fi: "Käsittelijä",
  },
  "Signed by": {
    sv: "Signerad av",
    fi: "Allekirjoittaja",
  },
  "Paid at": {
    sv: "Betald",
    fi: "Maksettu",
  },
  "Not reviewed yet": {
    sv: "Inte behandlad ännu",
    fi: "Ei vielä käsitelty",
  },
  "Not signed": {
    sv: "Inte signerad",
    fi: "Ei allekirjoitettu",
  },
  "Not paid": {
    sv: "Inte betald",
    fi: "Ei maksettu",
  },
  "Not provided": {
    sv: "Ej angivet",
    fi: "Ei annettu",
  },
  Receipts: {
    sv: "Kvitton",
    fi: "Kuitit",
  },
  "No receipts attached.": {
    sv: "Inga bifogade kvitton.",
    fi: "Ei liitettyjä kuitteja.",
  },
  "Open receipt": {
    sv: "Öppna kvitto",
    fi: "Avaa kuitti",
  },
  "Receipt unavailable": {
    sv: "Kvitto otillgängligt",
    fi: "Kuitti ei saatavilla",
  },
  Review: {
    sv: "Granska",
    fi: "Käsittele",
  },
  View: {
    sv: "Visa",
    fi: "Näytä",
  },
  Signing: {
    sv: "Signering",
    fi: "Allekirjoitus",
  },
  Claims: {
    sv: "Utlägg",
    fi: "Korvaukset",
  },
  Claim: {
    sv: "Utlägg",
    fi: "Korvaus",
  },
  "What was submitted, by whom, and its review, signing, and payment state.": {
    sv: "Vad som skickades in, av vem, samt status för granskning, signering och utbetalning.",
    fi: "Mitä lähetettiin, kenen toimesta sekä käsittely-, allekirjoitus- ja maksutila.",
  },
  "Receipts submitted with this claim open through short-lived download links.": {
    sv: "Kvitton som skickats in med det här utlägget öppnas via kortlivade nedladdningslänkar.",
    fi: "Tämän korvauksen mukana lähetetyt kuitit avautuvat lyhytaikaisten latauslinkkien kautta.",
  },
  "Correct claim values before signing. Changing financial fields on an approved claim resets it to pending.":
    {
      sv: "Korrigera utläggets uppgifter före signering. Om ekonomiska fält ändras på ett godkänt utlägg återställs det till väntande.",
      fi: "Korjaa korvauksen tiedot ennen allekirjoitusta. Taloustietojen muuttaminen hyväksytyssä korvauksessa palauttaa sen odottavaksi.",
    },
  "Steps are undone in reverse order: undo payment first, then remove signature, then reset to pending.":
    {
      sv: "Steg ångras i omvänd ordning: ångra utbetalning först, ta sedan bort signatur och återställ slutligen till väntande.",
      fi: "Vaiheet peruutetaan käänteisessä järjestyksessä: peru ensin maksu, poista sitten allekirjoitus ja palauta lopuksi odottavaksi.",
    },
  "Deleting an unsigned expense claim permanently removes its record and uploaded receipts.": {
    sv: "När ett osignerat utlägg raderas tas både posten och uppladdade kvitton bort permanent.",
    fi: "Allekirjoittamattoman kulukorvauksen poistaminen poistaa pysyvästi sen tiedot ja ladatut kuitit.",
  },
  "Permanently delete this expense claim and its receipts?": {
    sv: "Radera det här utlägget och dess kvitton permanent?",
    fi: "Poistetaanko tämä kulukorvaus ja sen kuitit pysyvästi?",
  },
  "Adjust signature settings and preview the result on a sample reimbursement PDF.": {
    sv: "Justera signaturinställningarna och förhandsgranska resultatet på en exempelblankett i PDF-format.",
    fi: "Säädä allekirjoituksen asetuksia ja esikatsele lopputulos mallilomakkeen PDF-tiedostossa.",
  },
  "Deleting this signature permanently removes its image from storage.": {
    sv: "När den här signaturen raderas tas dess bild bort permanent från lagringen.",
    fi: "Tämän allekirjoituksen poistaminen poistaa sen kuvan pysyvästi tallennustilasta.",
  },
  "Manage signature images stamped onto approved expense claim PDFs. Only one signature can be active at a time.":
    {
      sv: "Hantera signaturbilder som stämplas på godkända utläggsblanketter. Bara en signatur kan vara aktiv åt gången.",
      fi: "Hallitse hyväksyttyihin kulukorvauslomakkeisiin leimattavia allekirjoituskuvia. Vain yksi allekirjoitus voi olla aktiivinen kerrallaan.",
    },
  "Upload a transparent PNG or clean JPEG scan of the treasurer signature and adjust its printed scale.":
    {
      sv: "Ladda upp en transparent PNG eller en ren JPEG-skanning av kassörens signatur och justera dess utskriftsskala.",
      fi: "Lataa läpinäkyvä PNG-kuva tai selkeä JPEG-skannaus rahastonhoitajan allekirjoituksesta ja säädä sen tulostusskaalaa.",
    },
  "Use Preview on form to verify size and placement on a sample claim PDF before saving.": {
    sv: "Använd Förhandsgranska på blankett för att kontrollera storlek och placering på en exempelblankett innan du sparar.",
    fi: "Käytä Esikatsele lomakkeella -toimintoa koon ja sijainnin tarkistamiseen mallilomakkeessa ennen tallentamista.",
  },
  "All claims": {
    sv: "Alla utlägg",
    fi: "Kaikki kulukorvaukset",
  },
  Expenses: {
    sv: "Utlägg",
    fi: "Kulukorvaukset",
  },
  "Not reviewed": {
    sv: "Inte granskad",
    fi: "Tarkistamaton",
  },
  Unsign: {
    sv: "Avsignera",
    fi: "Poista allekirjoitus",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
