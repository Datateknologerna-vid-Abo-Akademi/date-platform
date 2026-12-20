import { defineAdminPhrases, splitAdminPhrases } from "./phrases";

const TITLE_PHRASES = defineAdminPhrases({
  "Access settings": {
    sv: "Åtkomstinställningar",
    fi: "Käyttöoikeusasetukset",
  },
  "Add assignment": {
    sv: "Lägg till uppdrag",
    fi: "Lisää tehtävä",
  },
  "Admin audit log": {
    sv: "Ändringslogg",
    fi: "Hallinnan tarkastusloki",
  },
  "Agent audit log": {
    sv: "Agentlogg",
    fi: "Agentin tarkastusloki",
  },
  "Agent tokens": {
    sv: "Agenttoken",
    fi: "Agenttitunnukset",
  },
  Album: {
    sv: "Album",
    fi: "Albumi",
  },
  "Album details": {
    sv: "Albumdetaljer",
    fi: "Albumin tiedot",
  },
  Alumni: {
    sv: "Alumner",
    fi: "Alumnit",
  },
  "Alumni submission": {
    sv: "Alumnsvar",
    fi: "Alumnivastaus",
  },
  "Alumni submissions": {
    sv: "Alumnsvar",
    fi: "Alumnivastaukset",
  },
  Archive: {
    sv: "Arkiv",
    fi: "Arkisto",
  },
  "Archive collection": {
    sv: "Arkivsamling",
    fi: "Arkistokokoelma",
  },
  "Assignment details": {
    sv: "Uppdragsdetaljer",
    fi: "Tehtävän tiedot",
  },
  Assignments: {
    sv: "Uppdrag",
    fi: "Tehtävät",
  },
  Attendance: {
    sv: "Närvaro",
    fi: "Läsnäolo",
  },
  "Attendance event": {
    sv: "Närvarohändelse",
    fi: "Läsnäolotapahtuma",
  },
  "Attendance polls": {
    sv: "Närvaro-omröstningar",
    fi: "Läsnäoloäänestykset",
  },
  "Billing configuration": {
    sv: "Faktureringsinställningar",
    fi: "Laskutusasetukset",
  },
  Booking: {
    sv: "Bokning",
    fi: "Tilavaraus",
  },
  "Booking code instructions": {
    sv: "Bokningskodinstruktioner",
    fi: "Tilauskoodin ohjeet",
  },
  "Booking details": {
    sv: "Bokningsdetaljer",
    fi: "Tilauksen tiedot",
  },
  "Booking settings": {
    sv: "Bokningsinställningar",
    fi: "Tilausasetukset",
  },
  Bookings: {
    sv: "Bokningar",
    fi: "Tilaukset",
  },
  CTF: {
    sv: "CTF",
    fi: "CTF",
  },
  "CTF details": {
    sv: "CTF-detaljer",
    fi: "CTF:n tiedot",
  },
  Candidate: {
    sv: "Kandidat",
    fi: "Ehdokas",
  },
  Category: {
    sv: "Kategori",
    fi: "Kategoria",
  },
  "Category details": {
    sv: "Kategoridetaljer",
    fi: "Kategorian tiedot",
  },
  "Claim details": {
    sv: "Utläggsdetaljer",
    fi: "Kulukorvauksen tiedot",
  },
  Collection: {
    sv: "Samling",
    fi: "Kokoelma",
  },
  "Collection details": {
    sv: "Samlingsdetaljer",
    fi: "Kokoelman tiedot",
  },
  Details: {
    sv: "Detaljer",
    fi: "Tiedot",
  },
  "Dynamic client registration (RFC 7591)": {
    sv: "Dynamisk klientregistrering (RFC 7591)",
    fi: "Dynaaminen asiakasrekisteröinti (RFC 7591)",
  },
  "Edit claim": {
    sv: "Redigera utlägg",
    fi: "Muokkaa kulukorvausta",
  },
  Essentials: {
    sv: "Grunderna",
    fi: "Perustiedot",
  },
  "Event billing": {
    sv: "Evenemangsfakturering",
    fi: "Tapahtumalaskutus",
  },
  "Event details": {
    sv: "Evenemangsdetaljer",
    fi: "Tapahtuman tiedot",
  },
  Events: {
    sv: "Evenemang",
    fi: "Tapahtumat",
  },
  "Exam archive": {
    sv: "Tentarkiv",
    fi: "Tenttiarkisto",
  },
  "Exam archive details": {
    sv: "Tentarkivsdetaljer",
    fi: "Tenttiarkiston tiedot",
  },
  "Exam bank": {
    sv: "Tentbank",
    fi: "Tenttipankki",
  },
  "Exam bank access": {
    sv: "Åtkomst till tentbanken",
    fi: "Tenttipankin käyttöoikeus",
  },
  "Expense claims": {
    sv: "Kostnadsersättningar",
    fi: "Kulukorvaushakemukset",
  },
  Feedback: {
    sv: "Feedback",
    fi: "Palaute",
  },
  "Feedback settings": {
    sv: "Feedbackinställningar",
    fi: "Palautteen asetukset",
  },
  "Form intro copy": {
    sv: "Formulärinledning",
    fi: "Lomakkeen johdantoteksti",
  },
  Functionaries: {
    sv: "Funktionärer",
    fi: "Toimihenkilöt",
  },
  "Functionary history": {
    sv: "Funktionärshistorik",
    fi: "Toimihenkilöhistoria",
  },
  "Functionary role": {
    sv: "Funktionärsroll",
    fi: "Toimihenkilön rooli",
  },
  Gallery: {
    sv: "Galleri",
    fi: "Galleria",
  },
  "Gallery album": {
    sv: "Gallerialbum",
    fi: "Galleria-albumi",
  },
  "Group details": {
    sv: "Gruppdetaljer",
    fi: "Ryhmän tiedot",
  },
  "Harassment contact recipients": {
    sv: "Kontaktpersoner för trakasserier",
    fi: "Häirinnän yhteyshenkilöt",
  },
  "Harassment reports": {
    sv: "Trakasserirapporter",
    fi: "Häirintäilmoitukset",
  },
  Instagram: {
    sv: "Instagram",
    fi: "Instagram",
  },
  "Instagram embed": {
    sv: "Instagraminbäddning",
    fi: "Instagram-upotus",
  },
  Invoices: {
    sv: "Fakturor",
    fi: "Laskut",
  },
  "Klotterplanket moderation": {
    sv: "Klotterplanket-moderering",
    fi: "Klotterplanketin moderointi",
  },
  "Link a poll to an event": {
    sv: "Koppla en omröstning till ett evenemang",
    fi: "Liitä äänestys tapahtumaan",
  },
  "Linked polls": {
    sv: "Kopplade omröstningar",
    fi: "Liitetyt äänestykset",
  },
  "Lucia candidates": {
    sv: "Lucia-kandidater",
    fi: "Lucia-ehdokkaat",
  },
  "Mailing list": {
    sv: "Sändlista",
    fi: "Postituslista",
  },
  "Member functionary history": {
    sv: "Medlemmens funktionärshistorik",
    fi: "Jäsenen toimihenkilöhistoria",
  },
  "Membership type": {
    sv: "Medlemstyp",
    fi: "Jäsenyystyyppi",
  },
  "Membership types": {
    sv: "Medlemstyper",
    fi: "Jäsenyystyypit",
  },
  Message: {
    sv: "Meddelande",
    fi: "Viesti",
  },
  Navigation: {
    sv: "Navigering",
    fi: "Navigaatio",
  },
  "Navigation item": {
    sv: "Navigeringsobjekt",
    fi: "Navigaatiokohta",
  },
  "New CTF": {
    sv: "Ny CTF",
    fi: "Uusi CTF",
  },
  "New Instagram embed": {
    sv: "Ny Instagraminbäddning",
    fi: "Uusi Instagram-upotus",
  },
  "New Lucia candidate": {
    sv: "Ny Lucia-kandidat",
    fi: "Uusi Lucia-ehdokas",
  },
  "New OAuth client": {
    sv: "Ny OAuth-klient",
    fi: "Uusi OAuth-asiakas",
  },
  "New album": {
    sv: "Nytt album",
    fi: "Uusi albumi",
  },
  "New attendance event": {
    sv: "Ny närvarohändelse",
    fi: "Uusi läsnäolotapahtuma",
  },
  "New billing configuration": {
    sv: "Ny faktureringsinställning",
    fi: "Uusi laskutusasetus",
  },
  "New category": {
    sv: "Ny kategori",
    fi: "Uusi kategoria",
  },
  "New collection": {
    sv: "Ny samling",
    fi: "Uusi kokoelma",
  },
  "New event": {
    sv: "Nytt evenemang",
    fi: "Uusi tapahtuma",
  },
  "New exam archive": {
    sv: "Nytt tentarkiv",
    fi: "Uusi tenttiarkisto",
  },
  "New membership type": {
    sv: "Ny medlemstyp",
    fi: "Uusi jäsenyystyyppi",
  },
  "New navigation item": {
    sv: "Nytt navigeringsobjekt",
    fi: "Uusi navigaatiokohta",
  },
  "New page": {
    sv: "Ny sida",
    fi: "Uusi sivu",
  },
  "New poll": {
    sv: "Ny omröstning",
    fi: "Uusi äänestys",
  },
  "New post": {
    sv: "Nytt inlägg",
    fi: "Uusi postaus",
  },
  "New role": {
    sv: "Ny roll",
    fi: "Uusi rooli",
  },
  "New room": {
    sv: "Nytt rum",
    fi: "Uusi tila",
  },
  "New sponsor": {
    sv: "Ny sponsor",
    fi: "Uusi sponsori",
  },
  "New staff group": {
    sv: "Ny admingrupp",
    fi: "Uusi henkilöstöryhmä",
  },
  "New subscription": {
    sv: "Ny prenumeration",
    fi: "Uusi tilaus",
  },
  News: {
    sv: "Nyheter",
    fi: "Uutiset",
  },
  "News categories": {
    sv: "Nyhetskategorier",
    fi: "Uutiskategoriat",
  },
  "News category": {
    sv: "Nyhetskategori",
    fi: "Uutiskategoria",
  },
  "News post": {
    sv: "Nyhetsinlägg",
    fi: "Uutispostaus",
  },
  "No flags yet": {
    sv: "Inga flaggor ännu",
    fi: "Ei lippuja vielä",
  },
  "Non-member guests": {
    sv: "Gäster (ej medlemmar)",
    fi: "Ei-jäsenvieraat",
  },
  "Notification recipients": {
    sv: "E-postmottagare",
    fi: "Ilmoitusten vastaanottajat",
  },
  "OAuth client": {
    sv: "OAuth-klient",
    fi: "OAuth-asiakas",
  },
  "OAuth clients": {
    sv: "OAuth-klienter",
    fi: "OAuth-asiakkaat",
  },
  Page: {
    sv: "Sida",
    fi: "Sivu",
  },
  "Page details": {
    sv: "Sidetaljer",
    fi: "Sivun tiedot",
  },
  Pages: {
    sv: "Sidor",
    fi: "Sivut",
  },
  "Payment details": {
    sv: "Betalningsdetaljer",
    fi: "Maksun tiedot",
  },
  "Permission catalogue": {
    sv: "Behörighetskatalog",
    fi: "Käyttöoikeusluettelo",
  },
  Poll: {
    sv: "Omröstning",
    fi: "Äänestys",
  },
  "Poll details": {
    sv: "Omröstningsdetaljer",
    fi: "Äänestyksen tiedot",
  },
  Polls: {
    sv: "Omröstningar",
    fi: "Äänestykset",
  },
  Post: {
    sv: "Inlägg",
    fi: "Postaus",
  },
  "Post details": {
    sv: "Inläggsdetaljer",
    fi: "Postauksen tiedot",
  },
  "Post-mortem": {
    sv: "Efteranalys",
    fi: "Jälkianalyysi",
  },
  "Publication collection": {
    sv: "Publikationssamling",
    fi: "Julkaisukokoelma",
  },
  Publications: {
    sv: "Publikationer",
    fi: "Julkaisut",
  },
  Receipts: {
    sv: "Kvitton",
    fi: "Kuitit",
  },
  "Record payment": {
    sv: "Registrera betalning",
    fi: "Kirjaa maksu",
  },
  "Registration settings": {
    sv: "Registreringsinställningar",
    fi: "Rekisteröintiasetukset",
  },
  "Report details": {
    sv: "Rapportdetaljer",
    fi: "Ilmoituksen tiedot",
  },
  "Review and signing": {
    sv: "Granskning och signering",
    fi: "Tarkistus ja allekirjoitus",
  },
  Role: {
    sv: "Roll",
    fi: "Rooli",
  },
  "Role details": {
    sv: "Rolldetaljer",
    fi: "Roolin tiedot",
  },
  Room: {
    sv: "Rum",
    fi: "Tila",
  },
  "Room details": {
    sv: "Rumsdetaljer",
    fi: "Tilan tiedot",
  },
  Sponsor: {
    sv: "Sponsor",
    fi: "Sponsori",
  },
  "Sponsor banner": {
    sv: "Sponsorbanner",
    fi: "Sponsoribanneri",
  },
  Sponsors: {
    sv: "Sponsorer",
    fi: "Sponsorit",
  },
  "Staff groups": {
    sv: "Admingrupper",
    fi: "Henkilöstöryhmät",
  },
  "Submission details": {
    sv: "Inlämningsdetaljer",
    fi: "Vastauksen tiedot",
  },
  "Submitted details": {
    sv: "Inskickade uppgifter",
    fi: "Lähetetyt tiedot",
  },
  "Subscription payments": {
    sv: "Prenumerationsbetalningar",
    fi: "Tilausten maksut",
  },
  "Subscription plan": {
    sv: "Prenumerationsplan",
    fi: "Tilaussuunnitelma",
  },
  Subscriptions: {
    sv: "Prenumerationer",
    fi: "Tilaukset",
  },
});

export const { sv: TITLE_SV, fi: TITLE_FI } = splitAdminPhrases(TITLE_PHRASES);
