import { defineAdminPhrases, splitAdminPhrases } from "./phrases";

const COMMON_PHRASES = defineAdminPhrases({
  Status: {
    sv: "Status",
    fi: "Tila",
  },
  Search: {
    sv: "Sök",
    fi: "Hae",
  },
  Actions: {
    sv: "Åtgärder",
    fi: "Toiminnot",
  },
  Edit: {
    sv: "Redigera",
    fi: "Muokkaa",
  },
  Slug: {
    sv: "Slug",
    fi: "Tunniste",
  },
  "All collections": {
    sv: "Alla samlingar",
    fi: "Kaikki kokoelmat",
  },
  Cancel: {
    sv: "Avbryt",
    fi: "Peruuta",
  },
  "All statuses": {
    sv: "Alla statusar",
    fi: "Kaikki tilat",
  },
  Published: {
    sv: "Publicerad",
    fi: "Julkaistu",
  },
  Email: {
    sv: "E-post",
    fi: "Sähköposti",
  },
  "View public page": {
    sv: "Visa publiksida",
    fi: "Näytä julkinen sivu",
  },
  Starts: {
    sv: "Börjar",
    fi: "Alkaa",
  },
  Description: {
    sv: "Beskrivning",
    fi: "Kuvaus",
  },
  Active: {
    sv: "Aktiv",
    fi: "Käytössä",
  },
  Submitted: {
    sv: "Inskickad",
    fi: "Lähetetty",
  },
  Type: {
    sv: "Typ",
    fi: "Tyyppi",
  },
  Title: {
    sv: "Titel",
    fi: "Otsikko",
  },
  Draft: {
    sv: "Utkast",
    fi: "Luonnos",
  },
  Year: {
    sv: "År",
    fi: "Vuosi",
  },
  "All categories": {
    sv: "Alla kategorier",
    fi: "Kaikki kategoriat",
  },
  Delete: {
    sv: "Ta bort",
    fi: "Poista",
  },
  Confirm: {
    sv: "Bekräfta",
    fi: "Vahvista",
  },
  "All submissions": {
    sv: "Alla inlämningar",
    fi: "Kaikki vastaukset",
  },
  Freshmen: {
    sv: "Gulisar",
    fi: "Ensimmäisen vuoden opiskelijat",
  },
  "All events": {
    sv: "Alla evenemang",
    fi: "Kaikki tapahtumat",
  },
  Ends: {
    sv: "Slutar",
    fi: "Päättyy",
  },
  "All rooms": {
    sv: "Alla rum",
    fi: "Kaikki tilat",
  },
  "All CTFs": {
    sv: "Alla CTF",
    fi: "Kaikki CTF:t",
  },
  EUR: {
    sv: "EUR",
    fi: "EUR",
  },
  Anonymous: {
    sv: "Anonym",
    fi: "Nimetön",
  },
  "All roles": {
    sv: "Alla roller",
    fi: "Kaikki roolit",
  },
  Member: {
    sv: "Medlem",
    fi: "Jäsen",
  },
  "All candidates": {
    sv: "Alla kandidater",
    fi: "Kaikki ehdokkaat",
  },
  Name: {
    sv: "Namn",
    fi: "Nimi",
  },
  Audience: {
    sv: "Målgrupp",
    fi: "Kohdeyleisö",
  },
  "Sort order": {
    sv: "Sorteringsordning",
    fi: "Järjestys",
  },
  "All news": {
    sv: "Alla nyheter",
    fi: "Kaikki uutiset",
  },
  "All pages": {
    sv: "Alla sidor",
    fi: "Kaikki sivut",
  },
  "All polls": {
    sv: "Alla omröstningar",
    fi: "Kaikki kyselyt",
  },
  "All sponsors": {
    sv: "Alla sponsorer",
    fi: "Kaikki sponsorit",
  },
  "All albums": {
    sv: "Alla album",
    fi: "Kaikki albumit",
  },
  "All bookings": {
    sv: "Alla bokningar",
    fi: "Kaikki tilaukset",
  },
  "All embeds": {
    sv: "Alla inbäddningar",
    fi: "Kaikki upotukset",
  },
  "All membership types": {
    sv: "Alla medlemstyper",
    fi: "Kaikki jäsenyystyypit",
  },
  "All payments": {
    sv: "Alla betalningar",
    fi: "Kaikki maksut",
  },
  "All subscriptions": {
    sv: "Alla prenumerationer",
    fi: "Kaikki tilaukset",
  },
  "All configurations": {
    sv: "Alla konfigurationer",
    fi: "Kaikki asetukset",
  },
  "All claims": {
    sv: "Alla utlägg",
    fi: "Kaikki kulukorvaukset",
  },
  "All items": {
    sv: "Alla objekt",
    fi: "Kaikki kohteet",
  },
  "All members": {
    sv: "Alla medlemmar",
    fi: "Kaikki jäsenet",
  },
  "All reports": {
    sv: "Alla rapporter",
    fi: "Kaikki ilmoitukset",
  },
  "All posts": {
    sv: "Alla inlägg",
    fi: "Kaikki postaukset",
  },
  "Delete collection": {
    sv: "Ta bort samling",
    fi: "Poista kokoelma",
  },
  "Delete event": {
    sv: "Ta bort evenemang",
    fi: "Poista tapahtuma",
  },
  "Delete post": {
    sv: "Ta bort inlägg",
    fi: "Poista postaus",
  },
  "Delete sponsor": {
    sv: "Ta bort sponsor",
    fi: "Poista sponsori",
  },
  "Publish immediately": {
    sv: "Publicera direkt",
    fi: "Julkaise heti",
  },
  "Hidden from freshmen": {
    sv: "Dold för gulisar",
    fi: "Piilotettu ensimmäisen vuoden opiskelijoilta",
  },
  "Freshmen hidden": {
    sv: "Dold för gulisar",
    fi: "Piilotettu ensimmäisen vuoden opiskelijoilta",
  },
  Amount: {
    sv: "Belopp",
    fi: "Summa",
  },
  Registration: {
    sv: "Anmälan",
    fi: "Ilmoittautuminen",
  },
  Saved: {
    sv: "Sparat",
    fi: "Tallennettu",
  },
  "Add recipient": {
    sv: "Lägg till mottagare",
    fi: "Lisää vastaanottaja",
  },
  Members: {
    sv: "Medlemmar",
    fi: "Jäsenet",
  },
  Content: {
    sv: "Innehåll",
    fi: "Sisältö",
  },
  Access: {
    sv: "Åtkomst",
    fi: "Käyttöoikeus",
  },
  Action: {
    sv: "Åtgärd",
    fi: "Toiminto",
  },
  "Remove recipient?": {
    sv: "Ta bort mottagare?",
    fi: "Poistetaanko vastaanottaja?",
  },
  View: {
    sv: "Visa",
    fi: "Näytä",
  },
  "Title language": {
    sv: "Titelspråk",
    fi: "Otsikon kieli",
  },
  "Members only": {
    sv: "Endast medlemmar",
    fi: "Vain jäsenille",
  },
  Integration: {
    sv: "Integration",
    fi: "Integraatio",
  },
  "Content language": {
    sv: "Innehållsspråk",
    fi: "Sisällön kieli",
  },
  Capacity: {
    sv: "Kapacitet",
    fi: "Kapasiteetti",
  },
  selected: {
    sv: "valda",
    fi: "valittu",
  },
  Recipient: {
    sv: "Mottagare",
    fi: "Vastaanottaja",
  },
  Board: {
    sv: "Styrelse",
    fi: "Hallitus",
  },
  Tutor: {
    sv: "Tutor",
    fi: "Tuutori",
  },
  Functionary: {
    sv: "Funktionär",
    fi: "Toimihenkilö",
  },
  Roles: {
    sv: "Roller",
    fi: "Roolit",
  },
  "Display name": {
    sv: "Visningsnamn",
    fi: "Näyttönimi",
  },
  Section: {
    sv: "Avsnitt",
    fi: "Osio",
  },
  "2FA": {
    sv: "2FA",
    fi: "2FA",
  },
  "Permission profile": {
    sv: "Behörighetsprofil",
    fi: "Käyttöoikeusprofiili",
  },
  Scopes: {
    sv: "Behörighetsomfång",
    fi: "Oikeusalueet",
  },
  Permissions: {
    sv: "Behörigheter",
    fi: "Käyttöoikeudet",
  },
  Expiry: {
    sv: "Utgång",
    fi: "Voimassaolo",
  },
  "Target URL": {
    sv: "Mållänk",
    fi: "Kohde-URL",
  },
  "Add address": {
    sv: "Lägg till adress",
    fi: "Lisää osoite",
  },
  "Clear search": {
    sv: "Rensa sökning",
    fi: "Tyhjennä haku",
  },
  Operation: {
    sv: "Åtgärd",
    fi: "Toimenpide",
  },
  Person: {
    sv: "Person",
    fi: "Henkilö",
  },
  "Collection not found": {
    sv: "Samlingen hittades inte",
    fi: "Kokoelmaa ei löytynyt",
  },
  "This collection may have been deleted or the link is out of date.": {
    sv: "Samlingen kan ha tagits bort eller så är länken gammal.",
    fi: "Kokoelma on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Collection sections": {
    sv: "Samlingsavsnitt",
    fi: "Kokoelman osiot",
  },
  "Title, URL slug, collection type, and freshman access.": {
    sv: "Titel, URL-slug, samlingstyp och gulisåtkomst.",
    fi: "Otsikko, URL-tunniste, kokoelmatyyppi ja ensimmäisen vuoden opiskelijoiden käyttöoikeus.",
  },
  "You have view access to this collection.": {
    sv: "Du har läsbehörighet till den här samlingen.",
    fi: "Sinulla on lukuoikeus tähän kokoelmaan.",
  },
  "Collection title": {
    sv: "Samlingens titel",
    fi: "Kokoelman otsikko",
  },
  "Search collection title or slug": {
    sv: "Sök samlingstitel eller slug",
    fi: "Hae kokoelman otsikolla tai tunnisteella",
  },
  "All types": {
    sv: "Alla typer",
    fi: "Kaikki tyypit",
  },
  Documents: {
    sv: "Dokument",
    fi: "Dokumentit",
  },
  "Any freshman access": {
    sv: "All gulisåtkomst",
    fi: "Mikä tahansa ensimmäisen vuoden käyttöoikeus",
  },
  "Visible to freshmen": {
    sv: "Synlig för gulisar",
    fi: "Näkyy ensimmäisen vuoden opiskelijoille",
  },
  "Not started": {
    sv: "Inte startat",
    fi: "Ei alkanut",
  },
  Ongoing: {
    sv: "Pågående",
    fi: "Käynnissä",
  },
  Ended: {
    sv: "Avslutat",
    fi: "Päättynyt",
  },
  Inactive: {
    sv: "Inaktiv",
    fi: "Ei käytössä",
  },
  Public: {
    sv: "Publik",
    fi: "Julkinen",
  },
  Signed: {
    sv: "Signerat",
    fi: "Allekirjoitettu",
  },
  Unsigned: {
    sv: "Osignerat",
    fi: "Allekirjoittamaton",
  },
  Synced: {
    sv: "Synkroniserat",
    fi: "Synkronoitu",
  },
  Pending: {
    sv: "Väntande",
    fi: "Odottaa",
  },
  Reviewed: {
    sv: "Granskad",
    fi: "Tarkistettu",
  },
  "Not reviewed": {
    sv: "Inte granskad",
    fi: "Tarkistamaton",
  },
  Yes: {
    sv: "Ja",
    fi: "Kyllä",
  },
  No: {
    sv: "Nej",
    fi: "Ei",
  },
  Open: {
    sv: "Öppen",
    fi: "Avoin",
  },
  Closed: {
    sv: "Stängd",
    fi: "Suljettu",
  },
  Enabled: {
    sv: "Aktiverad",
    fi: "Käytössä",
  },
  Disabled: {
    sv: "Inaktiverad",
    fi: "Poissa käytöstä",
  },
  Save: {
    sv: "Spara",
    fi: "Tallenna",
  },
  "Saving...": {
    sv: "Sparar...",
    fi: "Tallennetaan...",
  },
  "Save changes": {
    sv: "Spara ändringar",
    fi: "Tallenna muutokset",
  },
  "Save details": {
    sv: "Spara detaljer",
    fi: "Tallenna tiedot",
  },
  "Save flag": {
    sv: "Spara flagga",
    fi: "Tallenna lippu",
  },
  "Save post-mortem": {
    sv: "Spara efteranalys",
    fi: "Tallenna jälkianalyysi",
  },
  Create: {
    sv: "Skapa",
    fi: "Luo",
  },
  Add: {
    sv: "Lägg till",
    fi: "Lisää",
  },
  "Deleting...": {
    sv: "Tar bort...",
    fi: "Poistetaan...",
  },
  "Delete?": {
    sv: "Ta bort?",
    fi: "Poista?",
  },
  "Confirm delete": {
    sv: "Bekräfta borttagning",
    fi: "Vahvista poisto",
  },
  Publish: {
    sv: "Publicera",
    fi: "Julkaise",
  },
  Unpublish: {
    sv: "Avpublicera",
    fi: "Peru julkaisu",
  },
  Remove: {
    sv: "Ta bort",
    fi: "Poista",
  },
  Restore: {
    sv: "Återställ",
    fi: "Palauta",
  },
  Reopen: {
    sv: "Öppna igen",
    fi: "Avaa uudelleen",
  },
  End: {
    sv: "Avsluta",
    fi: "Päätä",
  },
  Sign: {
    sv: "Signera",
    fi: "Allekirjoita",
  },
  Unsign: {
    sv: "Avsignera",
    fi: "Poista allekirjoitus",
  },
  Upload: {
    sv: "Ladda upp",
    fi: "Lataa",
  },
  Download: {
    sv: "Ladda ner",
    fi: "Lataa",
  },
  "Export CSV": {
    sv: "Exportera CSV",
    fi: "Vie CSV",
  },
  "Mark as synced": {
    sv: "Markera som synkroniserad",
    fi: "Merkitse synkronoiduksi",
  },
  "Move up": {
    sv: "Flytta upp",
    fi: "Siirrä ylös",
  },
  "Move down": {
    sv: "Flytta ned",
    fi: "Siirrä alas",
  },
  "Open public page": {
    sv: "Öppna publiksida",
    fi: "Avaa julkinen sivu",
  },
  Preview: {
    sv: "Förhandsgranska",
    fi: "Esikatsele",
  },
  Language: {
    sv: "Språk",
    fi: "Kieli",
  },
  Swedish: {
    sv: "Svenska",
    fi: "Ruotsi",
  },
  English: {
    sv: "Engelska",
    fi: "Englanti",
  },
  Finnish: {
    sv: "Finska",
    fi: "Suomi",
  },
  "Start date": {
    sv: "Startdatum",
    fi: "Aloituspäivä",
  },
  "End date": {
    sv: "Slutdatum",
    fi: "Lopetuspäivä",
  },
  "Start time": {
    sv: "Starttid",
    fi: "Aloitusaika",
  },
  "End time": {
    sv: "Sluttid",
    fi: "Lopetusaika",
  },
  Location: {
    sv: "Plats",
    fi: "Paikka",
  },
  Address: {
    sv: "Adress",
    fi: "Osoite",
  },
  Username: {
    sv: "Användarnamn",
    fi: "Käyttäjätunnus",
  },
  Password: {
    sv: "Lösenord",
    fi: "Salasana",
  },
  Notes: {
    sv: "Anteckningar",
    fi: "Muistiinpanot",
  },
  Subject: {
    sv: "Ämne",
    fi: "Aihe",
  },
  Recipients: {
    sv: "Mottagare",
    fi: "Vastaanottajat",
  },
  Price: {
    sv: "Pris",
    fi: "Hinta",
  },
  Currency: {
    sv: "Valuta",
    fi: "Valuutta",
  },
  "Paid date": {
    sv: "Betaldatum",
    fi: "Maksupäivä",
  },
  "Expiry date": {
    sv: "Utgångsdatum",
    fi: "Voimassaolon päättymispäivä",
  },
  Plan: {
    sv: "Plan",
    fi: "Tilaus",
  },
  Renewal: {
    sv: "Förnyelse",
    fi: "Uusiutuminen",
  },
  Lifetime: {
    sv: "Livstid",
    fi: "Elinikäinen",
  },
  Permission: {
    sv: "Behörighet",
    fi: "Käyttöoikeus",
  },
  Group: {
    sv: "Grupp",
    fi: "Ryhmä",
  },
  Groups: {
    sv: "Grupper",
    fi: "Ryhmät",
  },
  "Staff group": {
    sv: "Admingrupp",
    fi: "Henkilöstöryhmä",
  },
  Owner: {
    sv: "Ägare",
    fi: "Omistaja",
  },
  Visibility: {
    sv: "Synlighet",
    fi: "Näkyvyys",
  },
  "Access mode": {
    sv: "Åtkomstläge",
    fi: "Käyttötapa",
  },
  "Password protected": {
    sv: "Lösenordsskyddad",
    fi: "Salasanasuojattu",
  },
  File: {
    sv: "Fil",
    fi: "Tiedosto",
  },
  Files: {
    sv: "Filer",
    fi: "Tiedostot",
  },
  Document: {
    sv: "Dokument",
    fi: "Dokumentti",
  },
  Photo: {
    sv: "Foto",
    fi: "Kuva",
  },
  Photos: {
    sv: "Foton",
    fi: "Kuvat",
  },
  Cover: {
    sv: "Omslag",
    fi: "Kansikuva",
  },
  Caption: {
    sv: "Bildtext",
    fi: "Kuvateksti",
  },
  "Published at": {
    sv: "Publicerad",
    fi: "Julkaistu",
  },
  "Created at": {
    sv: "Skapad",
    fi: "Luotu",
  },
  "Updated at": {
    sv: "Uppdaterad",
    fi: "Päivitetty",
  },
  Author: {
    sv: "Författare",
    fi: "Kirjoittaja",
  },
  Contact: {
    sv: "Kontakt",
    fi: "Yhteystiedot",
  },
  "Contact email": {
    sv: "Kontakt-e-post",
    fi: "Yhteyshenkilön sähköposti",
  },
  Position: {
    sv: "Position",
    fi: "Tehtävä",
  },
  Assignment: {
    sv: "Uppdrag",
    fi: "Tehtävä",
  },
  History: {
    sv: "Historik",
    fi: "Historia",
  },
  Version: {
    sv: "Version",
    fi: "Versio",
  },
  Edition: {
    sv: "Utgåva",
    fi: "Numero",
  },
  Issue: {
    sv: "Utgåva",
    fi: "Numero",
  },
  Issues: {
    sv: "Utgåvor",
    fi: "Numerot",
  },
  Publication: {
    sv: "Publikation",
    fi: "Julkaisu",
  },
  Albums: {
    sv: "Album",
    fi: "Albumit",
  },
  Closure: {
    sv: "Stängning",
    fi: "Sulku",
  },
  Closures: {
    sv: "Stängningar",
    fi: "Sulut",
  },
  Instructions: {
    sv: "Instruktioner",
    fi: "Ohjeet",
  },
  Question: {
    sv: "Fråga",
    fi: "Kysymys",
  },
  Choices: {
    sv: "Val",
    fi: "Vaihtoehdot",
  },
  "Opens at": {
    sv: "Öppnas",
    fi: "Avautuu",
  },
  "Closes at": {
    sv: "Stänger",
    fi: "Sulkeutuu",
  },
  "Allow non-members": {
    sv: "Tillåt icke-medlemmar",
    fi: "Salli ei-jäsenet",
  },
  Event: {
    sv: "Evenemang",
    fi: "Tapahtuma",
  },
  "Registration fields": {
    sv: "Anmälningsfält",
    fi: "Ilmoittautumiskentät",
  },
  Attendees: {
    sv: "Anmälda",
    fi: "Ilmoittautuneet",
  },
  "Guest list": {
    sv: "Gästlista",
    fi: "Vieraslista",
  },
  Billing: {
    sv: "Fakturering",
    fi: "Laskutus",
  },
  Configuration: {
    sv: "Konfiguration",
    fi: "Asetukset",
  },
  Rooms: {
    sv: "Rum",
    fi: "Tilat",
  },
  Expenses: {
    sv: "Utlägg",
    fi: "Kulukorvaukset",
  },
  Harassment: {
    sv: "Trakasserier",
    fi: "Häirintä",
  },
  "Audit log": {
    sv: "Ändringslogg",
    fi: "Tarkastusloki",
  },
  "Agent access": {
    sv: "Agentåtkomst",
    fi: "Agentin käyttöoikeus",
  },
  Settings: {
    sv: "Inställningar",
    fi: "Asetukset",
  },
  Overview: {
    sv: "Översikt",
    fi: "Yleiskuva",
  },
  Available: {
    sv: "Tillgänglig",
    fi: "Saatavilla",
  },
  Unavailable: {
    sv: "Otillgänglig",
    fi: "Ei saatavilla",
  },
  Archived: {
    sv: "Arkiverad",
    fi: "Arkistoitu",
  },
  Scheduled: {
    sv: "Schemalagd",
    fi: "Ajastettu",
  },
  Live: {
    sv: "Live",
    fi: "Live",
  },
  "Run capture-the-flag events, manage flags and clues, and publish post-mortems.": {
    sv: "Ordna capture-the-flag-evenemang, hantera flaggor och ledtrådar och publicera efteranalyser.",
    fi: "Järjestä capture-the-flag-tapahtumia, hallitse lippuja ja vihjeitä sekä julkaise jälkianalyyseja.",
  },
  "Search CTF title or slug": {
    sv: "Sök CTF-titel eller slug",
    fi: "Hae CTF:n otsikolla tai tunnisteella",
  },
  "No CTFs match these filters": {
    sv: "Inga CTF matchar dessa filter",
    fi: "Yksikään CTF ei vastaa suodattimia",
  },
  "No CTF events yet": {
    sv: "Inga CTF-evenemang ännu",
    fi: "Ei CTF-tapahtumia vielä",
  },
  "Try a different search or clear the filters.": {
    sv: "Prova en annan sökning eller rensa filtren.",
    fi: "Kokeile toista hakua tai tyhjennä suodattimet.",
  },
  "Create a CTF event to start adding flags and clues.": {
    sv: "Skapa ett CTF-evenemang för att börja lägga till flaggor och ledtrådar.",
    fi: "Luo CTF-tapahtuma aloittaaksesi lippujen ja vihjeiden lisäämisen.",
  },
  "You do not have permission to view CTF events.": {
    sv: "Du har inte behörighet att se CTF-evenemang.",
    fi: "Sinulla ei ole oikeutta tarkastella CTF-tapahtumia.",
  },
  "You do not have permission to create CTF events.": {
    sv: "Du har inte behörighet att skapa CTF-evenemang.",
    fi: "Sinulla ei ole oikeutta luoda CTF-tapahtumia.",
  },
  "You do not have permission to view this CTF.": {
    sv: "Du har inte behörighet att se den här CTF:en.",
    fi: "Sinulla ei ole oikeutta tarkastella tätä CTF:ää.",
  },
  "Create the event first. Flags and the post-mortem are managed on the CTF page.": {
    sv: "Skapa evenemanget först. Flaggor och efteranalys hanteras på CTF-sidan.",
    fi: "Luo tapahtuma ensin. Lippuja ja jälkianalyysia hallitaan CTF-sivulla.",
  },
  "Public title, URL slug, schedule, and description.": {
    sv: "Publik titel, URL-slug, schema och beskrivning.",
    fi: "Julkinen otsikko, URL-tunniste, aikataulu ja kuvaus.",
  },
  "Used in the public URL: /ctf/<slug>. Lowercase letters, digits, and hyphens.": {
    sv: "Används i den publika URL:en: /ctf/<slug>. Små bokstäver, siffror och bindestreck.",
    fi: "Käytetään julkisessa URL-osoitteessa: /ctf/<slug>. Pienet kirjaimet, numerot ja yhdysviivat.",
  },
  "The slug /": {
    sv: "Sluggen /",
    fi: "Tunniste /",
  },
  "stays fixed once the CTF exists.": {
    sv: "är fast när CTF:en finns.",
    fi: "on kiinteä, kun CTF on olemassa.",
  },
  "Choose a valid start and end time. The end must be after the start.": {
    sv: "Välj en giltig start- och sluttid. Slutet måste vara efter starten.",
    fi: "Valitse kelvollinen alku- ja loppuaika. Lopun on oltava alun jälkeen.",
  },
  "Could not create the CTF. Check that the slug is unique and try again.": {
    sv: "Det gick inte att skapa CTF:en. Kontrollera att sluggen är unik och försök igen.",
    fi: "CTF:n luominen epäonnistui. Varmista, että tunniste on yksilöllinen, ja yritä uudelleen.",
  },
  "Create CTF": {
    sv: "Skapa CTF",
    fi: "Luo CTF",
  },
  "Creating...": {
    sv: "Skapar...",
    fi: "Luodaan...",
  },
  "CTF not found": {
    sv: "CTF hittades inte",
    fi: "CTF:tä ei löytynyt",
  },
  "This CTF may have been deleted or the link is out of date.": {
    sv: "Den här CTF:en kan ha tagits bort eller så är länken gammal.",
    fi: "Tämä CTF on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Title, schedule, and the description shown on the public page.": {
    sv: "Titel, schema och beskrivningen som visas på den publika sidan.",
    fi: "Otsikko, aikataulu ja julkinen kuvaus.",
  },
  "Edit details": {
    sv: "Redigera detaljer",
    fi: "Muokkaa tietoja",
  },
  "No description yet. Add one so participants know what this CTF involves.": {
    sv: "Ingen beskrivning ännu. Lägg till en så att deltagarna vet vad CTF:en handlar om.",
    fi: "Kuvausta ei vielä ole. Lisää sellainen, jotta osallistujat tietävät, mitä CTF sisältää.",
  },
  "Deleting a CTF also removes its flags, guesses, and post-mortem.": {
    sv: "När en CTF tas bort försvinner även flaggor, gissningar och efteranalys.",
    fi: "CTF:n poistaminen poistaa myös liput, arvaukset ja jälkianalyysin.",
  },
  "Permanently delete this CTF, its flags, guesses, and post-mortem? This cannot be undone.": {
    sv: "Ta bort den här CTF:en permanent, inklusive flaggor, gissningar och efteranalys? Detta kan inte ångras.",
    fi: "Poistetaanko tämä CTF pysyvästi liput, arvaukset ja jälkianalyysi mukaan lukien? Tätä ei voi perua.",
  },
  Solved: {
    sv: "Löst",
    fi: "Ratkaistu",
  },
  Unsolved: {
    sv: "Olöst",
    fi: "Ratkaisematta",
  },
  "Each flag has a public slug, a secret value, and optional clues and solution content.": {
    sv: "Varje flagga har en publik slug, ett hemligt värde och valfria ledtrådar och lösningsinnehåll.",
    fi: "Jokaisella lipulla on julkinen tunniste, salainen arvo sekä valinnaiset vihjeet ja ratkaisusisältö.",
  },
  "Flag value": {
    sv: "Flaggvärde",
    fi: "Lipun arvo",
  },
  "The exact string participants must submit.": {
    sv: "Den exakta strängen som deltagarna måste skicka in.",
    fi: "Tarkka merkkijono, jonka osallistujat lähettävät.",
  },
  "Solver (username, email, or user ID; blank to clear)": {
    sv: "Lösare (användarnamn, e-post eller användar-ID; lämna tomt för att rensa)",
    fi: "Ratkaisija (käyttäjätunnus, sähköposti tai käyttäjätunniste; jätä tyhjäksi tyhjentääksesi)",
  },
  "e.g. alice or leave blank": {
    sv: "t.ex. alice eller lämna tomt",
    fi: "esim. alice tai jätä tyhjäksi",
  },
  "Solved date (optional)": {
    sv: "Lösningsdatum (valfritt)",
    fi: "Ratkaisupäivä (valinnainen)",
  },
  Clues: {
    sv: "Ledtrådar",
    fi: "Vihjeet",
  },
  Solution: {
    sv: "Lösning",
    fi: "Ratkaisu",
  },
  Flag: {
    sv: "Flagga",
    fi: "Lippu",
  },
  Value: {
    sv: "Värde",
    fi: "Arvo",
  },
  "Add the first flag so participants can start solving this CTF.": {
    sv: "Lägg till den första flaggan så att deltagarna kan börja lösa CTF:en.",
    fi: "Lisää ensimmäinen lippu, jotta osallistujat voivat alkaa ratkaista CTF:ää.",
  },
  "A public write-up of the CTF, shown after the event ends.": {
    sv: "En publik genomgång av CTF:en som visas efter att evenemanget har slutat.",
    fi: "Julkinen läpikäynti CTF:stä, näytetään tapahtuman päätyttyä.",
  },
  "Publish post-mortem": {
    sv: "Publicera efteranalys",
    fi: "Julkaise jälkianalyysi",
  },
  "The post-mortem is visible on the public page only after the CTF has ended.": {
    sv: "Efteranalysen syns på den publika sidan först efter att CTF:en har slutat.",
    fi: "Jälkianalyysi näkyy julkisella sivulla vasta CTF:n päätyttyä.",
  },
  "Delete post-mortem": {
    sv: "Ta bort efteranalys",
    fi: "Poista jälkianalyysi",
  },
  "Delete the post-mortem for this CTF? This cannot be undone.": {
    sv: "Ta bort efteranalysen för den här CTF:en? Detta kan inte ångras.",
    fi: "Poistetaanko tämän CTF:n jälkianalyysi? Tätä ei voi perua.",
  },
  "No member matched that solver username, email, or user ID.": {
    sv: "Ingen medlem matchade lösarens användarnamn, e-post eller användar-ID.",
    fi: "Yksikään jäsen ei vastannut ratkaisijan käyttäjätunnusta, sähköpostia tai käyttäjätunnistetta.",
  },
  "New flag": {
    sv: "Ny flagga",
    fi: "Uusi lippu",
  },
  "Add flag": {
    sv: "Lägg till flagga",
    fi: "Lisää lippu",
  },
  "Post-mortem saved.": {
    sv: "Efteranalysen sparad.",
    fi: "Jälkianalyysi tallennettu.",
  },
  "Could not save the post-mortem.": {
    sv: "Det gick inte att spara efteranalysen.",
    fi: "Jälkianalyysin tallentaminen epäonnistui.",
  },
  "Post-mortem deleted.": {
    sv: "Efteranalysen borttagen.",
    fi: "Jälkianalyysi poistettu.",
  },
  "Edit post-mortem": {
    sv: "Redigera efteranalys",
    fi: "Muokkaa jälkianalyysia",
  },
  "Write post-mortem": {
    sv: "Skriv efteranalys",
    fi: "Kirjoita jälkianalyysi",
  },
  "Start writing, or paste from another document...": {
    sv: "Börja skriva eller klistra in från ett annat dokument...",
    fi: "Aloita kirjoittaminen tai liitä toisesta asiakirjasta...",
  },
  "Loading editor...": {
    sv: "Laddar redigerare...",
    fi: "Ladataan muokkainta...",
  },
  "Search members...": {
    sv: "Sök medlemmar...",
    fi: "Hae jäseniä...",
  },
  "Searching...": {
    sv: "Söker...",
    fi: "Haetaan...",
  },
  "Could not export attendee CSV.": {
    sv: "Kunde inte exportera deltagar-CSV.",
    fi: "Osallistuja-CSV:n vienti epäonnistui.",
  },
  "Save member": {
    sv: "Spara medlem",
    fi: "Tallenna jäsen",
  },
  "New member": {
    sv: "Ny medlem",
    fi: "Uusi jäsen",
  },
  Membership: {
    sv: "Medlemskap",
    fi: "Jäsenyys",
  },
  Capabilities: {
    sv: "Behörigheter",
    fi: "Oikeudet",
  },
  None: {
    sv: "Inga",
    fi: "Ei mitään",
  },
  Finance: {
    sv: "Ekonomi",
    fi: "Talous",
  },
  "A collection with this slug already exists. Choose another slug.": {
    sv: "En samling med denna slug finns redan. Välj en annan slug.",
    fi: "Kokoelma tällä tunnisteella on jo olemassa. Valitse toinen tunniste.",
  },
  "Continue to client": {
    sv: "Fortsätt till klienten",
    fi: "Jatka asiakkaaseen",
  },
  "The post-mortem has no content yet.": {
    sv: "Efteranalysen har inget innehåll ännu.",
    fi: "Jälkianalyysissa ei ole vielä sisältöä.",
  },
  "No post-mortem yet. Write one after the CTF to share the solutions.": {
    sv: "Ingen efteranalys ännu. Skriv en efter CTF:en för att dela lösningarna.",
    fi: "Jälkianalyysia ei vielä ole. Kirjoita sellainen CTF:n jälkeen jakaaksesi ratkaisut.",
  },
  "Could not save the CTF details.": {
    sv: "Det gick inte att spara CTF-detaljerna.",
    fi: "CTF:n tietojen tallentaminen epäonnistui.",
  },
  "Could not delete the CTF.": {
    sv: "Det gick inte att ta bort CTF:en.",
    fi: "CTF:n poistaminen epäonnistui.",
  },
  "Could not delete the flag.": {
    sv: "Det gick inte att ta bort flaggan.",
    fi: "Lipun poistaminen epäonnistui.",
  },
  "Could not delete the post-mortem.": {
    sv: "Det gick inte att ta bort efteranalysen.",
    fi: "Jälkianalyysin poistaminen epäonnistui.",
  },
  "Could not save the flag.": {
    sv: "Det gick inte att spara flaggan.",
    fi: "Lipun tallentaminen epäonnistui.",
  },
  "Could not update the publication status.": {
    sv: "Det gick inte att uppdatera publiceringsstatusen.",
    fi: "Julkaisutilan päivittäminen epäonnistui.",
  },
  "CTF details saved.": {
    sv: "CTF-detaljerna sparades.",
    fi: "CTF:n tiedot tallennettu.",
  },
  "CTF unpublished.": {
    sv: "CTF:en avpublicerades.",
    fi: "CTF:n julkaisu peruttiin.",
  },
  "CTF published.": {
    sv: "CTF:en publicerades.",
    fi: "CTF julkaistiin.",
  },
  "Updating...": {
    sv: "Uppdaterar...",
    fi: "Päivitetään...",
  },
  "Delete CTF": {
    sv: "Ta bort CTF",
    fi: "Poista CTF",
  },
  Flags: {
    sv: "Flaggor",
    fi: "Liput",
  },
  CTFs: {
    sv: "CTF:er",
    fi: "CTF:t",
  },
  "All CTF events": {
    sv: "Alla CTF-evenemang",
    fi: "Kaikki CTF-tapahtumat",
  },
  "Open a CTF to edit details, manage flags, and write its post-mortem.": {
    sv: "Öppna en CTF för att redigera detaljer, hantera flaggor och skriva dess efteranalys.",
    fi: "Avaa CTF muokataksesi tietoja, hallitaksesi lippuja ja kirjoittaaksesi sen jälkianalyysin.",
  },
  "Leave unchecked to save it as a draft and publish it from the CTF page.": {
    sv: "Låt rutan vara omarkerad för att spara som utkast och publicera från CTF-sidan.",
    fi: "Jätä valitsematta, niin tietue tallentuu luonnoksena ja voit julkaista sen CTF-sivulta.",
  },
  "Used in the public URL: /ctf/&lt;slug&gt;. Lowercase letters, digits, and hyphens.": {
    sv: "Används i den publika URL:en: /ctf/<slug>. Små bokstäver, siffror och bindestreck.",
    fi: "Käytetään julkisessa URL-osoitteessa: /ctf/<slug>. Pienet kirjaimet, numerot ja yhdysviivat.",
  },
  "Public page: /ctf/{slug}": {
    sv: "Publik sida: /ctf/{slug}",
    fi: "Julkinen sivu: /ctf/{slug}",
  },
  "by {solver}": {
    sv: "av {solver}",
    fi: "käyttäjältä {solver}",
  },
  'A flag with the slug "{slug}" already exists in this CTF. Choose a different slug.': {
    sv: 'Det finns redan en flagga med sluggen "{slug}" i den här CTF:en. Välj en annan slug.',
    fi: 'Tässä CTF:ssä on jo lippu tunnisteella "{slug}". Valitse toinen tunniste.',
  },
  'Flag "{title}" added.': {
    sv: 'Flaggan "{title}" lades till.',
    fi: 'Lippu "{title}" lisättiin.',
  },
  'Flag "{title}" saved.': {
    sv: 'Flaggan "{title}" sparades.',
    fi: 'Lippu "{title}" tallennettiin.',
  },
  'Flag "{title}" deleted.': {
    sv: 'Flaggan "{title}" togs bort.',
    fi: 'Lippu "{title}" poistettiin.',
  },
  "Flags ({count})": {
    sv: "Flaggor ({count})",
    fi: "Liput ({count})",
  },
  "Edit flag": {
    sv: "Redigera flagga",
    fi: "Muokkaa lippua",
  },
  flag: {
    sv: "flagga",
    fi: "lippu",
  },
  flags: {
    sv: "flaggor",
    fi: "lippua",
  },
  "Search: {query}": {
    sv: "Sök: {query}",
    fi: "Haku: {query}",
  },
  "Status: {status}": {
    sv: "Status: {status}",
    fi: "Tila: {status}",
  },
  "View public page for {title}": {
    sv: "Visa publiksida för {title}",
    fi: "Näytä julkinen sivu kohteelle {title}",
  },
  "Could not prepare the image upload.": {
    sv: "Det gick inte att förbereda bilduppladdningen.",
    fi: "Kuvan lataamista ei voitu valmistella.",
  },
  "Could not upload the image.": {
    sv: "Det gick inte att ladda upp bilden.",
    fi: "Kuvan lataaminen epäonnistui.",
  },
  "Could not confirm the image upload.": {
    sv: "Det gick inte att bekräfta bilduppladdningen.",
    fi: "Kuvan latausta ei voitu vahvistaa.",
  },
  "The image upload did not return a public URL.": {
    sv: "Bilduppladdningen returnerade ingen publik URL.",
    fi: "Kuvan lataus ei palauttanut julkista URL-osoitetta.",
  },
  "The editor could not be loaded.": {
    sv: "Redigeraren kunde inte laddas.",
    fi: "Muokkainta ei voitu ladata.",
  },
  Paragraph: {
    sv: "Stycke",
    fi: "Kappale",
  },
  "Heading 1": {
    sv: "Rubrik 1",
    fi: "Otsikko 1",
  },
  "Heading 2": {
    sv: "Rubrik 2",
    fi: "Otsikko 2",
  },
  "Heading 3": {
    sv: "Rubrik 3",
    fi: "Otsikko 3",
  },
  "Heading 4": {
    sv: "Rubrik 4",
    fi: "Otsikko 4",
  },
  "Feature disabled": {
    sv: "Funktionen är avstängd",
    fi: "Ominaisuus on poissa käytöstä",
  },
  "This app is not enabled for this association. Enable it in the association configuration if it should be available here.":
    {
      sv: "Den här appen är inte aktiverad för den här föreningen. Aktivera den i föreningskonfigurationen om den ska vara tillgänglig här.",
      fi: "Tätä sovellusta ei ole otettu käyttöön tässä yhdistyksessä. Ota se käyttöön yhdistysasetuksissa, jos sen pitäisi olla täällä käytettävissä.",
    },
  "Back to overview": {
    sv: "Tillbaka till översikten",
    fi: "Takaisin yleiskuvaan",
  },
  "Add sub-item": {
    sv: "Lägg till underobjekt",
    fi: "Lisää alakohta",
  },
  "Add to menu": {
    sv: "Lägg till i menyn",
    fi: "Lisää valikkoon",
  },
  "Adding a sub-item inside {parent}.": {
    sv: "Lägger till ett underobjekt i {parent}.",
    fi: "Lisätään alakohta kohteeseen {parent}.",
  },
  "Another registration field on this event already uses that name.": {
    sv: "Ett annat anmälningsfält för det här evenemanget använder redan det namnet.",
    fi: "Toinen ilmoittautumiskenttä tässä tapahtumassa käyttää jo tätä nimeä.",
  },
  "Attendee and linked invoice removed.": {
    sv: "Deltagaren och den kopplade fakturan togs bort.",
    fi: "Osallistuja ja liitetty lasku poistettiin.",
  },
  "Attendee has an invoice that will also be deleted. Delete?": {
    sv: "Deltagaren har en faktura som också kommer att tas bort. Ta bort?",
    fi: "Osallistujalla on lasku, joka myös poistetaan. Poistetaanko?",
  },
  "Avec for": {
    sv: "Avec till",
    fi: "Avec henkilölle",
  },
  "Cannot delete attendee because an invoice has already been issued.": {
    sv: "Det går inte att ta bort deltagaren eftersom en faktura redan har utfärdats.",
    fi: "Osallistujaa ei voi poistaa, koska lasku on jo luotu.",
  },
  "Choice fields must include at least one choice.": {
    sv: "Valfält måste innehålla minst ett alternativ.",
    fi: "Valintakentissä on oltava vähintään yksi vaihtoehto.",
  },
  "Choice options must be unique.": {
    sv: "Valalternativen måste vara unika.",
    fi: "Valintavaihtoehtojen on oltava yksilöllisiä.",
  },
  "Choose a page or section...": {
    sv: "Välj en sida eller avdelning...",
    fi: "Valitse sivu tai osio...",
  },
  Clear: {
    sv: "Rensa",
    fi: "Tyhjennä",
  },
  "Clear filters": {
    sv: "Rensa filter",
    fi: "Tyhjennä suodattimet",
  },
  "Collapse all": {
    sv: "Fäll ihop alla",
    fi: "Sulje kaikki",
  },
  "Collection type cannot be changed while documents are stored in this collection.": {
    sv: "Samlingstypen kan inte ändras medan dokument finns lagrade i samlingen.",
    fi: "Kokoelman tyyppiä ei voi muuttaa, kun kokoelmassa on tallennettuja asiakirjoja.",
  },
  Copied: {
    sv: "Kopierad",
    fi: "Kopioitu",
  },
  "Copy public URL": {
    sv: "Kopiera publik URL",
    fi: "Kopioi julkinen URL",
  },
  Correct: {
    sv: "Rätt",
    fi: "Oikein",
  },
  "Could not copy the URL.": {
    sv: "Det gick inte att kopiera URL:en.",
    fi: "URL-osoitetta ei voitu kopioida.",
  },
  "Could not enqueue Google Sheets sync retry.": {
    sv: "Det gick inte att köa omförsök för Google Sheets-synkroniseringen.",
    fi: "Google Sheets -synkronoinnin uudelleenyritystä ei voitu asettaa jonoon.",
  },
  "Could not rename the document.": {
    sv: "Det gick inte att byta namn på dokumentet.",
    fi: "Asiakirjaa ei voitu nimetä uudelleen.",
  },
  "Could not reorder attendee.": {
    sv: "Det gick inte att ändra ordning på deltagaren.",
    fi: "Osallistujan järjestystä ei voitu muuttaa.",
  },
  "Could not save the document.": {
    sv: "Det gick inte att spara dokumentet.",
    fi: "Asiakirjaa ei voitu tallentaa.",
  },
  "Delete report": {
    sv: "Ta bort anmälan",
    fi: "Poista ilmoitus",
  },
  "Delete submission": {
    sv: "Ta bort svar",
    fi: "Poista vastaus",
  },
  "Delete with invoice": {
    sv: "Ta bort med faktura",
    fi: "Poista laskun kanssa",
  },
  "Document renamed.": {
    sv: "Dokumentets namn ändrades.",
    fi: "Asiakirja nimettiin uudelleen.",
  },
  "Document title": {
    sv: "Dokumenttitel",
    fi: "Asiakirjan otsikko",
  },
  "Drag to reorder": {
    sv: "Dra för att ändra ordning",
    fi: "Vedä järjestääksesi uudelleen",
  },
  "Drop inside": {
    sv: "Släpp inuti",
    fi: "Pudota sisään",
  },
  "Drop inside {group}": {
    sv: "Släpp inuti {group}",
    fi: "Pudota ryhmään {group}",
  },
  "Dropdown group": {
    sv: "Rullgardinsgrupp",
    fi: "Pudotusvalikkoryhmä",
  },
  "Dropdown group heading": {
    sv: "Rubrik för rullgardinsgrupp",
    fi: "Pudotusvalikkoryhmän otsikko",
  },
  "Empty dropdown group: hidden in the public header until sub-items are added.": {
    sv: "Tom rullgardinsgrupp: dold i den publika menyn tills underobjekt läggs till.",
    fi: "Tyhjä pudotusvalikkoryhmä: piilotettu julkisessa ylätunnisteessa kunnes alakohtia lisätään.",
  },
  "Empty group": {
    sv: "Tom grupp",
    fi: "Tyhjä ryhmä",
  },
  "Enter a document title before saving.": {
    sv: "Ange en dokumenttitel innan du sparar.",
    fi: "Anna asiakirjan otsikko ennen tallentamista.",
  },
  "Enter a field name.": {
    sv: "Ange ett fältnamn.",
    fi: "Anna kentän nimi.",
  },
  "Enter a site path starting with /, a full https:// URL, or a #fragment.": {
    sv: "Ange en sökväg som börjar med /, en fullständig https://-URL eller ett #fragment.",
    fi: "Anna sivuston polku, joka alkaa merkillä /, täysi https://-URL tai #ankkuri.",
  },
  "Expand all": {
    sv: "Expandera alla",
    fi: "Laajenna kaikki",
  },
  "Google Sheets sync retry queued.": {
    sv: "Omförsök för Google Sheets-synkronisering har lagts i kö.",
    fi: "Google Sheets -synkronoinnin uudelleenyritys asetettu jonoon.",
  },
  Guess: {
    sv: "Gissning",
    fi: "Arvaus",
  },
  "Guesses ({count})": {
    sv: "Gissningar ({count})",
    fi: "Arvaukset ({count})",
  },
  "In menu": {
    sv: "I menyn",
    fi: "Valikossa",
  },
  Incorrect: {
    sv: "Fel",
    fi: "Väärin",
  },
  "Invalid avec pairing selection.": {
    sv: "Ogiltigt val för avec-koppling.",
    fi: "Virheellinen avec-parivalinta.",
  },
  "Invalid registration answers.": {
    sv: "Ogiltiga anmälningssvar.",
    fi: "Virheelliset ilmoittautumisvastaukset.",
  },
  Invoiced: {
    sv: "Fakturerad",
    fi: "Laskutettu",
  },
  "Item type": {
    sv: "Objekttyp",
    fi: "Kohteen tyyppi",
  },
  "Leave blank to keep as a draft, or pick a future Europe/Helsinki time to schedule publishing.": {
    sv: "Lämna tomt för att behålla som utkast, eller välj en framtida tid i Europe/Helsinki för schemalagd publicering.",
    fi: "Jätä tyhjäksi säilyttääksesi luonnoksena tai valitse tuleva Europe/Helsinki-aika julkaisun ajastamiseksi.",
  },
  "Leave blank to keep as a draft, or pick a future date and time in Europe/Helsinki to schedule publishing.":
    {
      sv: "Lämna tomt för att behålla som utkast, eller välj ett framtida datum och klockslag i Europe/Helsinki för schemalagd publicering.",
      fi: "Jätä tyhjäksi säilyttääksesi luonnoksena tai valitse tuleva päivämäärä ja kellonaika (Europe/Helsinki) julkaisun ajastamiseksi.",
    },
  "Leave unchecked to save as a draft, or pick a future publish date above to schedule it.": {
    sv: "Lämna omarkerad för att spara som utkast, eller välj ett framtida publiceringsdatum ovan för att schemalägga.",
    fi: "Jätä valitsematta tallentaaksesi luonnoksena tai valitse tuleva julkaisupäivä yltä ajastaaksesi sen.",
  },
  "Linked in navigation:": {
    sv: "Länkad i navigeringen:",
    fi: "Linkitetty navigaatiossa:",
  },
  "Manage in Assignments": {
    sv: "Hantera i Uppdrag",
    fi: "Hallitse tehtävissä",
  },
  "Move {name} down": {
    sv: "Flytta {name} nedåt",
    fi: "Siirrä kohdetta {name} alas",
  },
  "Move {name} up": {
    sv: "Flytta {name} uppåt",
    fi: "Siirrä kohdetta {name} ylös",
  },
  "No destination URL is needed. Save this group and add sub-items under it so it appears as a dropdown in the site header.":
    {
      sv: "Ingen mål-URL behövs. Spara gruppen och lägg till underobjekt under den så visas den som en rullgardinsmeny i sidhuvudet.",
      fi: "Kohde-URL-osoitetta ei tarvita. Tallenna ryhmä ja lisää sen alle alakohtia, jotta se näkyy pudotusvalikkona sivuston ylätunnisteessa.",
    },
  "None (primary attendee)": {
    sv: "Ingen (huvuddeltagare)",
    fi: "Ei mikään (pääosallistuja)",
  },
  "Optional. Visitors open this address when they click the logo.": {
    sv: "Valfritt. Besökare öppnar den här adressen när de klickar på logotypen.",
    fi: "Valinnainen. Vierailijat avaavat tämän osoitteen klikatessaan logoa.",
  },
  "Pick an existing static page or built-in section to fill the destination automatically.": {
    sv: "Välj en befintlig statisk sida eller inbyggd avdelning för att fylla i destinationen automatiskt.",
    fi: "Valitse olemassa oleva staattinen sivu tai sisäänrakennettu osio täyttääksesi kohteen automaattisesti.",
  },
  "Publish date and time (Europe/Helsinki, optional)": {
    sv: "Publiceringsdatum och tid (Europe/Helsinki, valfritt)",
    fi: "Julkaisupäivä ja -aika (Europe/Helsinki, valinnainen)",
  },
  "Publish post-mortem immediately": {
    sv: "Publicera efteranalysen direkt",
    fi: "Julkaise jälkianalyysi heti",
  },
  Publishing: {
    sv: "Publicering",
    fi: "Julkaisu",
  },
  "Quick pick a page or section": {
    sv: "Snabbval av sida eller avdelning",
    fi: "Pikavalinta sivulle tai osiolle",
  },
  "Recalculate expiry from plan": {
    sv: "Beräkna utgångsdatum på nytt från planen",
    fi: "Laske vanhenemispäivä uudelleen suunnitelmasta",
  },
  Rename: {
    sv: "Byt namn",
    fi: "Nimeä uudelleen",
  },
  Result: {
    sv: "Resultat",
    fi: "Tulos",
  },
  "Saving order...": {
    sv: "Sparar ordning...",
    fi: "Tallennetaan järjestystä...",
  },
  "Search guess, flag, or user": {
    sv: "Sök gissning, flagga eller användare",
    fi: "Hae arvausta, lippua tai käyttäjää",
  },
  "Site sections": {
    sv: "Webbplatsens avdelningar",
    fi: "Sivuston osiot",
  },
  "Static pages": {
    sv: "Statiska sidor",
    fi: "Staattiset sivut",
  },
  "Swedish is required. English and Finnish are optional.": {
    sv: "Svenska krävs. Engelska och finska är valfria.",
    fi: "Ruotsi on pakollinen. Englanti ja suomi ovat valinnaisia.",
  },
  "Swedish is required; English and Finnish are optional.": {
    sv: "Svenska krävs; engelska och finska är valfria.",
    fi: "Ruotsi on pakollinen; englanti ja suomi ovat valinnaisia.",
  },
  "Swedish label is required.": {
    sv: "Svensk etikett krävs.",
    fi: "Ruotsinkielinen otsikko on pakollinen.",
  },
  "Target URL (optional)": {
    sv: "Mål-URL (valfritt)",
    fi: "Kohde-URL (valinnainen)",
  },
  "That field name is reserved by the registration form. Choose a different name.": {
    sv: "Det fältnamnet är reserverat av anmälningsformuläret. Välj ett annat namn.",
    fi: "Tämä kentän nimi on ilmoittautumislomakkeen varaama. Valitse toinen nimi.",
  },
  "The CTF will be published at the chosen Europe/Helsinki time.": {
    sv: "CTF:en publiceras vid den valda tidpunkten (Europe/Helsinki).",
    fi: "CTF julkaistaan valittuna Europe/Helsinki-aikana.",
  },
  "The document could not be updated.": {
    sv: "Dokumentet kunde inte uppdateras.",
    fi: "Asiakirjaa ei voitu päivittää.",
  },
  "The internal field name cannot be changed after attendees have registered.": {
    sv: "Det interna fältnamnet kan inte ändras efter att deltagare har anmält sig.",
    fi: "Sisäistä kentän nimeä ei voi muuttaa osallistujien ilmoittautumisen jälkeen.",
  },
  "The post-mortem will be published at the chosen Europe/Helsinki time (and shown publicly once the CTF has ended).":
    {
      sv: "Efteranalysen publiceras vid den valda tidpunkten (Europe/Helsinki) och visas publikt när CTF:en har avslutats.",
      fi: "Jälkianalyysi julkaistaan valittuna Europe/Helsinki-aikana (ja näytetään julkisesti CTF:n päätyttyä).",
    },
  "This page is not linked in the site header menu yet.": {
    sv: "Den här sidan är inte länkad i sidhuvudets meny ännu.",
    fi: "Tätä sivua ei ole vielä linkitetty sivuston ylätunnisteen valikkoon.",
  },
  User: {
    sv: "Användare",
    fi: "Käyttäjä",
  },
  empty: {
    sv: "tom",
    fi: "tyhjä",
  },
  guesses: {
    sv: "gissningar",
    fi: "arvausta",
  },
  members: {
    sv: "medlemmar",
    fi: "jäsentä",
  },
  "Block dates when the room cannot be booked, such as holidays or renovations.": {
    sv: "Spärra datum när rummet inte kan bokas, till exempel under helgdagar eller renoveringar.",
    fi: "Estä päivät, jolloin tilaa ei voi varata, esimerkiksi juhlapyhinä tai remontin aikana.",
  },
  "No closures yet": {
    sv: "Inga stängningar ännu",
    fi: "Ei sulkuja vielä",
  },
  "Add a closure when the room is unavailable for a holiday, renovation, or other reason.": {
    sv: "Lägg till en stängning när rummet inte är tillgängligt på grund av helgdag, renovering eller annan orsak.",
    fi: "Lisää sulku, kun tila ei ole käytettävissä juhlapyhän, remontin tai muun syyn vuoksi.",
  },
  "Name, description, and the hours when members may book the room.": {
    sv: "Namn, beskrivning och de tider då medlemmar får boka rummet.",
    fi: "Nimi, kuvaus ja kellonajat, jolloin jäsenet voivat varata tilan.",
  },
  "You have view access to this room.": {
    sv: "Du har läsbehörighet till det här rummet.",
    fi: "Sinulla on lukuoikeus tähän tilaan.",
  },
  "Room, contact details, time window, and status.": {
    sv: "Rum, kontaktuppgifter, tidsperiod och status.",
    fi: "Tila, yhteystiedot, aikaväli ja tila.",
  },
  "Review room bookings, resolve overlaps, and cancel or restore reservations.": {
    sv: "Granska rumsbokningar, lös överlappningar och avboka eller återställ bokningar.",
    fi: "Tarkista tilavaraukset, ratkaise päällekkäisyydet sekä peru tai palauta varauksia.",
  },
  "Manage bookable rooms, bookings, and public booking instructions.": {
    sv: "Hantera bokningsbara rum, bokningar och publika bokningsinstruktioner.",
    fi: "Hallitse varattavia tiloja, varauksia ja julkisia varausohjeita.",
  },
  "Add a bookable room with its public name, description, and bookable hours.": {
    sv: "Lägg till ett bokningsbart rum med publikt namn, beskrivning och bokningsbara tider.",
    fi: "Lisää varattava tila sekä sen julkinen nimi, kuvaus ja varattavat ajat.",
  },
  "Public instructions for obtaining the booking code.": {
    sv: "Publika instruktioner för hur man får bokningskoden.",
    fi: "Julkiset ohjeet tilauskoodin hankkimiseen.",
  },
  "Shown publicly when a visitor asks how to get the booking code.": {
    sv: "Visas publikt när en besökare frågar hur man får bokningskoden.",
    fi: "Näytetään julkisesti, kun kävijä kysyy, miten tilauskoodin saa.",
  },
  "Submitted flag guesses from participants, newest first.": {
    sv: "Inskickade flaggissningar från deltagare, nyast först.",
    fi: "Osallistujien lähettämät lippuarvaukset, uusin ensin.",
  },
  "Exam files": {
    sv: "Tentfiler",
    fi: "Tenttitiedostot",
  },
  "Upload exam papers and remove files you no longer need.": {
    sv: "Ladda upp tenter och ta bort filer du inte längre behöver.",
    fi: "Lataa tenttipapereita ja poista tiedostot, joita et enää tarvitse.",
  },
  "Title, URL slug, course code, and freshman access.": {
    sv: "Titel, URL-slug, kurskod och gulisåtkomst.",
    fi: "Otsikko, URL-tunniste, kurssikoodi ja ensimmäisen vuoden opiskelijoiden käyttöoikeus.",
  },
  "You have view access to this exam archive.": {
    sv: "Du har läsbehörighet till det här tentarkivet.",
    fi: "Sinulla on lukuoikeus tähän tenttiarkistoon.",
  },
  "Deleting an archive also removes all exam file records from this archive.": {
    sv: "När ett arkiv tas bort försvinner även alla tentfiler från arkivet.",
    fi: "Arkiston poistaminen poistaa myös kaikki tämän arkiston tenttitiedostotietueet.",
  },
  "Delete archive": {
    sv: "Ta bort arkiv",
    fi: "Poista arkisto",
  },
  "Permanently delete this archive and its exam files? This cannot be undone.": {
    sv: "Ta bort det här arkivet och dess tentfiler permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä arkisto ja sen tenttitiedostot pysyvästi? Tätä ei voi perua.",
  },
  "Organize exam papers by course and control who can open the exam archive.": {
    sv: "Ordna tenter enligt kurs och styr vem som kan öppna tentarkivet.",
    fi: "Järjestä tentit kursseittain ja hallitse, kuka voi avata tenttiarkiston.",
  },
  "Create an archive for a course, then upload its exam files.": {
    sv: "Skapa ett arkiv för en kurs och ladda sedan upp dess tentfiler.",
    fi: "Luo arkisto kurssille ja lataa sitten sen tenttitiedostot.",
  },
  "Control who can open the exam bank and manage the shared password.": {
    sv: "Styr vem som kan öppna tentbanken och hantera det gemensamma lösenordet.",
    fi: "Hallitse, kuka voi avata tenttipankin, ja hallitse yhteistä salasanaa.",
  },
  "Sign-in requirement and shared unlock password.": {
    sv: "Inloggningskrav och gemensamt lösenord.",
    fi: "Kirjautumisvaatimus ja yhteinen salasana.",
  },
  "Issues in this collection": {
    sv: "Utgåvor i den här samlingen",
    fi: "Tämän kokoelman numerot",
  },
  "Add issues, upload PDFs and covers, and control who can open each issue.": {
    sv: "Lägg till utgåvor, ladda upp PDF-filer och omslag och styr vem som kan öppna varje utgåva.",
    fi: "Lisää numeroita, lataa PDF-tiedostoja ja kansikuvia sekä hallitse, kuka voi avata kunkin numeron.",
  },
  "Title, URL slug, access rules, cover image, and public ordering.": {
    sv: "Titel, URL-slug, åtkomstregler, omslagsbild och publik ordning.",
    fi: "Otsikko, URL-tunniste, käyttöoikeussäännöt, kansikuva ja julkinen järjestys.",
  },
  "Deleting a collection removes its access rules and public page. Collections with issues cannot be deleted.":
    {
      sv: "När en samling tas bort försvinner dess åtkomstregler och publika sida. Samlingar med utgåvor kan inte tas bort.",
      fi: "Kokoelman poistaminen poistaa sen käyttöoikeussäännöt ja julkisen sivun. Numeroita sisältäviä kokoelmia ei voi poistaa.",
    },
  "Permanently delete this collection? This cannot be undone.": {
    sv: "Ta bort den här samlingen permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä kokoelma pysyvästi? Tätä ei voi perua.",
  },
  "Publish collections of issues with access rules, covers, and downloadable files.": {
    sv: "Publicera samlingar med utgåvor, åtkomstregler, omslag och nedladdningsbara filer.",
    fi: "Julkaise numerokokoelmia käyttöoikeussäännöillä, kansikuvilla ja ladattavilla tiedostoilla.",
  },
  "Create the collection, set its access rules, then add issues on the collection page.": {
    sv: "Skapa samlingen, ange dess åtkomstregler och lägg sedan till utgåvor på samlingssidan.",
    fi: "Luo kokoelma, aseta sen käyttöoikeussäännöt ja lisää sitten numeroita kokoelmasivulla.",
  },
  "Meeting title, schedule, code validity, and guest check-in access.": {
    sv: "Mötestitel, schema, kodens giltighet och incheckning för gäster.",
    fi: "Kokouksen otsikko, aikataulu, koodin voimassaolo ja vieraiden kirjautumisoikeus.",
  },
  "Check-in code secret": {
    sv: "Hemlighet för incheckningskod",
    fi: "Kirjautumiskoodin salaisuus",
  },
  "Rotate the TOTP secret if a meeting check-in code has leaked. Active codes become invalid immediately.":
    {
      sv: "Rotera TOTP-hemligheten om en incheckningskod har läckt. Aktiva koder blir ogiltiga direkt.",
      fi: "Vaihda TOTP-salaisuus, jos kokouksen kirjautumiskoodi on vuotanut. Aktiiviset koodit lakkaavat toimimasta heti.",
    },
  "Add manual attendance entry": {
    sv: "Lägg till manuell närvaropost",
    fi: "Lisää manuaalinen läsnäolomerkintä",
  },
  "Record an enter or leave entry for a member or guest with an optional custom Helsinki timestamp.":
    {
      sv: "Registrera en ankomst- eller avfärdspost för en medlem eller gäst med valfri tidpunkt (Helsingforstid).",
      fi: "Kirjaa saapumis- tai poistumismerkintä jäsenelle tai vieraalle valinnaisella Helsingin ajan aikaleimalla.",
    },
  "Meeting reports": {
    sv: "Mötesrapporter",
    fi: "Kokousraportit",
  },
  "Open the printable HTML meeting report or export Excel-safe CSV reports.": {
    sv: "Öppna den utskriftsvänliga HTML-mötesrapporten eller exportera Excel-kompatibla CSV-rapporter.",
    fi: "Avaa tulostettava HTML-kokousraportti tai vie Excel-yhteensopivia CSV-raportteja.",
  },
  "Deleting an event removes its check-in history. Unlink any attendance polls before deleting.": {
    sv: "När en händelse tas bort försvinner dess incheckningshistorik. Koppla bort eventuella närvaro-omröstningar före borttagning.",
    fi: "Tapahtuman poistaminen poistaa sen kirjautumishistorian. Poista mahdollisten läsnäoloäänestysten liitos ennen poistoa.",
  },
  "Permanently delete this event and all its check-in history? This cannot be undone.": {
    sv: "Ta bort den här händelsen och all dess incheckningshistorik permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä tapahtuma ja koko sen kirjautumishistoria pysyvästi? Tätä ei voi perua.",
  },
  "Meeting report": {
    sv: "Mötesrapport",
    fi: "Kokousraportti",
  },
  "Attendance summary, chronological log, and linked poll results.": {
    sv: "Närvarosammanfattning, kronologisk logg och resultat från kopplade omröstningar.",
    fi: "Läsnäoloyhteenveto, aikajärjestyksessä oleva loki ja liitettyjen äänestysten tulokset.",
  },
  "Polls breakdown": {
    sv: "Omröstningsöversikt",
    fi: "Äänestysten erittely",
  },
  "Linked meeting polls with ballot totals, voter counts, and share percentages.": {
    sv: "Kopplade mötesomröstningar med antal röster, antal röstande och procentandelar.",
    fi: "Liitetyt kokousäänestykset äänimäärineen, äänestäjämäärineen ja prosenttiosuuksineen.",
  },
  "Chronological timeline": {
    sv: "Kronologisk tidslinje",
    fi: "Aikajana",
  },
  "Guest names remembered for non-member check-ins. Deleting a guest also removes their check-in records.":
    {
      sv: "Gästnamn som sparas för incheckning av icke-medlemmar. När en gäst tas bort försvinner även dess incheckningsposter.",
      fi: "Vieraiden nimet, jotka tallennetaan ei-jäsenten kirjautumisia varten. Vieraan poistaminen poistaa myös hänen kirjautumistietonsa.",
    },
  "Delete guest?": {
    sv: "Ta bort gäst?",
    fi: "Poistetaanko vieras?",
  },
  "Manage meeting attendance events, TOTP check-in rooms, and non-member guests.": {
    sv: "Hantera mötens närvarohändelser, TOTP-incheckningsrum och gäster (ej medlemmar).",
    fi: "Hallitse kokousten läsnäolotapahtumia, TOTP-kirjautumishuoneita ja ei-jäsenvieraita.",
  },
  "Create a meeting event with a check-in code and optional guest check-ins.": {
    sv: "Skapa en möteshändelse med incheckningskod och valfri gästincheckning.",
    fi: "Luo kokoustapahtuma kirjautumiskoodilla ja valinnaisella vieraiden kirjautumisella.",
  },
  "Polls linked to an attendance event require voters to be checked in.": {
    sv: "Omröstningar som kopplas till en närvarohändelse kräver att de röstande är incheckade.",
    fi: "Läsnäolotapahtumaan liitetyt äänestykset edellyttävät, että äänestäjä on kirjautunut läsnäolevaksi.",
  },
  "Choose an attendance event and an unlinked poll.": {
    sv: "Välj en närvarohändelse och en okopplad omröstning.",
    fi: "Valitse läsnäolotapahtuma ja liittämätön äänestys.",
  },
  "Polls that require a member to be checked in.": {
    sv: "Omröstningar som kräver att en medlem är incheckad.",
    fi: "Äänestykset, jotka edellyttävät jäsenen kirjautumista läsnäolevaksi.",
  },
  Unlink: {
    sv: "Koppla bort",
    fi: "Poista liitos",
  },
  "Confirm unlink": {
    sv: "Bekräfta bortkoppling",
    fi: "Vahvista liitoksen poisto",
  },
  "Unlink?": {
    sv: "Koppla bort?",
    fi: "Poistetaanko liitos?",
  },
  "Integration, due date, base price, currency, and price selector.": {
    sv: "Integration, förfallodag, grundpris, valuta och prisväljare.",
    fi: "Integraatio, eräpäivä, perushinta, valuutta ja hintavalitsin.",
  },
  "You have view access to this configuration.": {
    sv: "Du har läsbehörighet till den här konfigurationen.",
    fi: "Sinulla on lukuoikeus tähän asetukseen.",
  },
  "Deleting a billing configuration removes pricing settings for this event. Issued invoices stay.":
    {
      sv: "När en faktureringsinställning tas bort försvinner prisinställningarna för evenemanget. Utfärdade fakturor finns kvar.",
      fi: "Laskutusasetuksen poistaminen poistaa tämän tapahtuman hinta-asetukset. Luodut laskut säilyvät.",
    },
  "Delete configuration": {
    sv: "Ta bort konfiguration",
    fi: "Poista asetus",
  },
  "Permanently delete this billing configuration?": {
    sv: "Ta bort den här faktureringsinställningen permanent?",
    fi: "Poistetaanko tämä laskutusasetus pysyvästi?",
  },
  "Configure event invoice pricing, Finnish 7-3-1 reference number billing, and CSV exports.": {
    sv: "Konfigurera fakturapriser för evenemang, finska 7-3-1-referensnummer och CSV-exporter.",
    fi: "Määritä tapahtumien laskuhinnat, suomalaiset 7-3-1-viitenumerot ja CSV-viennit.",
  },
  "Search issued invoices and export event billing data.": {
    sv: "Sök utfärdade fakturor och exportera evenemangets faktureringsdata.",
    fi: "Hae luotuja laskuja ja vie tapahtumien laskutustietoja.",
  },
  "Choose an event and configure its invoice pricing and due date.": {
    sv: "Välj ett evenemang och konfigurera dess fakturapris och förfallodag.",
    fi: "Valitse tapahtuma ja määritä sen laskuhinta ja eräpäivä.",
  },
  "Event, integration, due date, base price, currency, and price selector.": {
    sv: "Evenemang, integration, förfallodag, grundpris, valuta och prisväljare.",
    fi: "Tapahtuma, integraatio, eräpäivä, perushinta, valuutta ja hintavalitsin.",
  },
  "Contact and submission time.": {
    sv: "Kontaktuppgifter och tidpunkt för inlämning.",
    fi: "Yhteystiedot ja lähetysaika.",
  },
  "Full message submitted through the public feedback form.": {
    sv: "Hela meddelandet som skickades in via det publika feedbackformuläret.",
    fi: "Julkisen palautelomakkeen kautta lähetetty koko viesti.",
  },
  "Deleting a feedback submission permanently removes it from the admin workbench.": {
    sv: "När en feedbackinlämning tas bort raderas den permanent från administrationen.",
    fi: "Palautevastauksen poistaminen poistaa sen pysyvästi hallintapaneelista.",
  },
  "Permanently delete this feedback submission? This cannot be undone.": {
    sv: "Ta bort den här feedbackinlämningen permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä palautevastaus pysyvästi? Tätä ei voi perua.",
  },
  "Review feedback messages submitted through the public form.": {
    sv: "Granska feedbackmeddelanden som skickats in via det publika formuläret.",
    fi: "Tarkista julkisen lomakkeen kautta lähetetyt palauteviestit.",
  },
  "Control the public feedback form intro copy and who receives feedback notifications.": {
    sv: "Styr inledningstexten på det publika feedbackformuläret och vilka e-postmottagare som får feedback.",
    fi: "Hallitse julkisen palautelomakkeen johdantotekstiä ja sitä, ketkä saavat palauteilmoitukset.",
  },
  "Shown at the top of the public feedback form in the selected language.": {
    sv: "Visas överst i det publika feedbackformuläret på valt språk.",
    fi: "Näytetään julkisen palautelomakkeen yläosassa valitulla kielellä.",
  },
  "Active recipients receive an email when new feedback is submitted.": {
    sv: "Aktiva e-postmottagare får ett mejl när ny feedback skickas in.",
    fi: "Aktiiviset vastaanottajat saavat sähköpostin, kun uusi palaute lähetetään.",
  },
  "Title in each language, public section, and list order.": {
    sv: "Titel på respektive språk, publikt avsnitt och listordning.",
    fi: "Otsikko kullakin kielellä, julkinen osio ja listajärjestys.",
  },
  "You have view access to this role.": {
    sv: "Du har läsbehörighet till den här rollen.",
    fi: "Sinulla on lukuoikeus tähän rooliin.",
  },
  "People who hold or have held this functionary role.": {
    sv: "Personer som har eller har haft den här funktionärsrollen.",
    fi: "Henkilöt, joilla on tai on ollut tämä toimihenkilörooli.",
  },
  "Delete assignment?": {
    sv: "Ta bort uppdrag?",
    fi: "Poistetaanko tehtävä?",
  },
  "Delete role": {
    sv: "Ta bort roll",
    fi: "Poista rooli",
  },
  "Permanently delete this role and all its assignments in every year? This cannot be undone.": {
    sv: "Ta bort den här rollen och alla dess uppdrag för samtliga år permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä rooli ja kaikki sen tehtävät kaikilta vuosilta pysyvästi? Tätä ei voi perua.",
  },
  "Yearly board, tutor, and committee assignments for members and other people.": {
    sv: "Årliga styrelse-, tutor- och utskottsuppdrag för medlemmar och övriga personer.",
    fi: "Vuosittaiset hallitus-, tuutori- ja toimikuntatehtävät jäsenille ja muille henkilöille.",
  },
  "Record one person in one role for one year. Add the same role again in another year when it continues.":
    {
      sv: "Registrera en person i en roll för ett år. Lägg till samma roll igen för ett annat år om uppdraget fortsätter.",
      fi: "Kirjaa yksi henkilö yhteen rooliin yhdeksi vuodeksi. Lisää sama rooli uudelleen toiselle vuodelle, kun tehtävä jatkuu.",
    },
  "Role, optional linked member, display name, and year.": {
    sv: "Roll, valfri kopplad medlem, visningsnamn och år.",
    fi: "Rooli, valinnainen liitetty jäsen, näyttönimi ja vuosi.",
  },
  "Inspect all board, tutor, and committee roles for one member across years.": {
    sv: "Granska alla styrelse-, tutor- och utskottsroller för en medlem över åren.",
    fi: "Tarkastele yhden jäsenen kaikkia hallitus-, tuutori- ja toimikuntarooleja eri vuosilta.",
  },
  "Choose a member to see every recorded functionary role.": {
    sv: "Välj en medlem för att se alla registrerade funktionärsroller.",
    fi: "Valitse jäsen nähdäksesi kaikki kirjatut toimihenkilöroolit.",
  },
  "No recorded functionary roles": {
    sv: "Inga registrerade funktionärsroller",
    fi: "Ei kirjattuja toimihenkilörooleja",
  },
  "This member has not been assigned any functionary roles yet.": {
    sv: "Den här medlemmen har ännu inte tilldelats några funktionärsroller.",
    fi: "Tälle jäsenelle ei ole vielä kirjattu yhtään toimihenkilöroolia.",
  },
  "Manage board, tutor, and committee roles, yearly assignments, and per-member functionary history.":
    {
      sv: "Hantera styrelse-, tutor- och utskottsroller, årliga uppdrag och funktionärshistorik per medlem.",
      fi: "Hallitse hallitus-, tuutori- ja toimikuntarooleja, vuosittaisia tehtäviä ja jäsenkohtaista toimihenkilöhistoriaa.",
    },
  "Add a board, tutor, or committee role that can be assigned for each year.": {
    sv: "Lägg till en styrelse-, tutor- eller utskottsroll som kan tilldelas för varje år.",
    fi: "Lisää hallitus-, tuutori- tai toimikuntarooli, joka voidaan myöntää vuosittain.",
  },
  "Title, year, visibility, and destination of this album.": {
    sv: "Titel, år, synlighet och destination för det här albumet.",
    fi: "Tämän albumin otsikko, vuosi, näkyvyys ja kohde.",
  },
  "You have view access to this album.": {
    sv: "Du har läsbehörighet till det här albumet.",
    fi: "Sinulla on lukuoikeus tähän albumiin.",
  },
  "Deleting an album removes all its photos from the gallery and cannot be undone.": {
    sv: "När ett album tas bort försvinner alla dess foton från galleriet och det går inte att ångra.",
    fi: "Albumin poistaminen poistaa kaikki sen kuvat galleriasta, eikä sitä voi perua.",
  },
  "Delete album": {
    sv: "Ta bort album",
    fi: "Poista albumi",
  },
  "Permanently delete this album and all its photos? This cannot be undone.": {
    sv: "Ta bort det här albumet och alla dess foton permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä albumi ja kaikki sen kuvat pysyvästi? Tätä ei voi perua.",
  },
  "Organise photos into albums for the public gallery.": {
    sv: "Ordna foton i album för det publika galleriet.",
    fi: "Järjestä kuvia albumeihin julkista galleriaa varten.",
  },
  "Create the album first, then add photos on the album page.": {
    sv: "Skapa albumet först och lägg sedan till foton på albumsidan.",
    fi: "Luo albumi ensin ja lisää sitten kuvia albumisivulla.",
  },
  "Choose a name, year, visibility, and where the album should lead.": {
    sv: "Välj namn, år, synlighet och vart albumet ska leda.",
    fi: "Valitse nimi, vuosi, näkyvyys ja mihin albumi johtaa.",
  },
  "Contact and submission time. Notification emails contain only a redacted label and an admin link.":
    {
      sv: "Kontaktuppgifter och tidpunkt för inlämning. E-postaviseringar innehåller bara en maskerad etikett och en adminlänk.",
      fi: "Yhteystiedot ja lähetysaika. Ilmoitussähköpostit sisältävät vain pelkistetyn tunnisteen ja hallintalinkin.",
    },
  "Report content stays in admin and is never sent by email.": {
    sv: "Rapportens innehåll stannar i admin och skickas aldrig via e-post.",
    fi: "Ilmoituksen sisältö pysyy hallinnassa eikä sitä koskaan lähetetä sähköpostitse.",
  },
  "Deleting a harassment report permanently removes it from the admin workbench.": {
    sv: "När en trakasserirapport tas bort raderas den permanent från administrationen.",
    fi: "Häirintäilmoituksen poistaminen poistaa sen pysyvästi hallintapaneelista.",
  },
  "Permanently delete this harassment report? This cannot be undone.": {
    sv: "Ta bort den här trakasserirapporten permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä häirintäilmoitus pysyvästi? Tätä ei voi perua.",
  },
  "Confidential reports submitted through the public form. Report content stays in admin.": {
    sv: "Konfidentiella rapporter som skickats in via det publika formuläret. Innehållet stannar i admin.",
    fi: "Julkisen lomakkeen kautta lähetetyt luottamukselliset ilmoitukset. Ilmoituksen sisältö pysyy hallinnassa.",
  },
  "Only redacted notification links are sent to these addresses; report content stays in admin.": {
    sv: "Endast maskerade länkar skickas till dessa adresser; rapportens innehåll stannar i admin.",
    fi: "Näihin osoitteisiin lähetetään vain pelkistetty ilmoituslinkki; ilmoituksen sisältö pysyy hallinnassa.",
  },
  "Active recipients receive a redacted notification when a new report is submitted.": {
    sv: "Aktiva e-postmottagare får ett maskerat meddelande när en ny rapport skickas in.",
    fi: "Aktiiviset vastaanottajat saavat pelkistetyn ilmoituksen, kun uusi ilmoitus lähetetään.",
  },
  "Edit the public Instagram post URL or caption for the homepage.": {
    sv: "Redigera den publika Instagram-inläggslänken eller bildtexten för startsidan.",
    fi: "Muokkaa etusivulle upotettavan julkisen Instagram-julkaisun osoitetta tai kuvatekstiä.",
  },
  "Public post URL and an optional caption.": {
    sv: "Publik länk till inlägget och en valfri bildtext.",
    fi: "Julkaisun julkinen URL-osoite ja valinnainen kuvateksti.",
  },
  "You have view access to this embed.": {
    sv: "Du har läsbehörighet till den här inbäddningen.",
    fi: "Sinulla on lukuoikeus tähän upotukseen.",
  },
  "Deleting an Instagram embed removes it from the homepage.": {
    sv: "När en Instagraminbäddning tas bort försvinner den från startsidan.",
    fi: "Instagram-upotuksen poistaminen poistaa sen etusivulta.",
  },
  "Delete embed": {
    sv: "Ta bort inbäddning",
    fi: "Poista upotus",
  },
  "Permanently delete this Instagram embed?": {
    sv: "Ta bort den här Instagraminbäddningen permanent?",
    fi: "Poistetaanko tämä Instagram-upotus pysyvästi?",
  },
  "Manage Instagram post embeds for the homepage.": {
    sv: "Hantera inbäddade Instagraminlägg för startsidan.",
    fi: "Hallitse etusivun Instagram-upotuksia.",
  },
  "Add a public Instagram post URL to feature it on the homepage.": {
    sv: "Lägg till en publik länk till ett Instagraminlägg för att visa det på startsidan.",
    fi: "Lisää julkisen Instagram-julkaisun URL-osoite näyttääksesi sen etusivulla.",
  },
  "Edit the pseudonym or text of this post, or remove it from the board.": {
    sv: "Redigera pseudonymen eller texten för det här inlägget, eller ta bort det från planket.",
    fi: "Muokkaa tämän postauksen nimimerkkiä tai tekstiä tai poista se taululta.",
  },
  "Pseudonym and text shown on the public board.": {
    sv: "Pseudonym och text som visas på det publika planket.",
    fi: "Nimimerkki ja teksti, jotka näkyvät julkisella taululla.",
  },
  "You have view access to this post.": {
    sv: "Du har läsbehörighet till det här inlägget.",
    fi: "Sinulla on lukuoikeus tähän postaukseen.",
  },
  "Deleting a post removes it from the public Klotterplanket board.": {
    sv: "När ett inlägg tas bort försvinner det från det publika Klotterplanket.",
    fi: "Postauksen poistaminen poistaa sen julkiselta Klotterplanket-taululta.",
  },
  "Permanently delete this post?": {
    sv: "Ta bort det här inlägget permanent?",
    fi: "Poistetaanko tämä postaus pysyvästi?",
  },
  "Review, edit, and remove notes posted on Klotterplanket.": {
    sv: "Granska, redigera och ta bort inlägg på Klotterplanket.",
    fi: "Tarkista, muokkaa ja poista Klotterplanket-taululle lähetettyjä viestejä.",
  },
  "Edit the candidate profile and publishing state.": {
    sv: "Redigera kandidatprofilen och publiceringsstatus.",
    fi: "Muokkaa ehdokasprofiilia ja julkaisutilaa.",
  },
  "Name, slug, portrait, poll link, presentation text, and publishing state.": {
    sv: "Namn, slug, porträtt, omröstningslänk, presentationstext och publiceringsstatus.",
    fi: "Nimi, tunniste, muotokuva, äänestyslinkki, esittelyteksti ja julkaisutila.",
  },
  "You have view access to this candidate.": {
    sv: "Du har läsbehörighet till den här kandidaten.",
    fi: "Sinulla on lukuoikeus tähän ehdokkaaseen.",
  },
  "Deleting a Lucia candidate removes it from the public Lucia page.": {
    sv: "När en Lucia-kandidat tas bort försvinner den från den publika Lucia-sidan.",
    fi: "Lucia-ehdokkaan poistaminen poistaa hänet julkiselta Lucia-sivulta.",
  },
  "Delete candidate": {
    sv: "Ta bort kandidat",
    fi: "Poista ehdokas",
  },
  "Permanently delete this Lucia candidate?": {
    sv: "Ta bort den här Lucia-kandidaten permanent?",
    fi: "Poistetaanko tämä Lucia-ehdokas pysyvästi?",
  },
  "Create, publish, and manage Lucia candidates shown on `/lucia`.": {
    sv: "Skapa, publicera och hantera Lucia-kandidater som visas på `/lucia`.",
    fi: "Luo, julkaise ja hallitse sivulla `/lucia` näkyviä Lucia-ehdokkaita.",
  },
  "Create a candidate profile for the public Lucia page.": {
    sv: "Skapa en kandidatprofil för den publika Lucia-sidan.",
    fi: "Luo ehdokasprofiili julkiselle Lucia-sivulle.",
  },
  "Create accounts, activate membership, and grant board capabilities.": {
    sv: "Skapa konton, aktivera medlemskap och tilldela styrelsebehörigheter.",
    fi: "Luo tilejä, aktivoi jäsenyyksiä ja myönnä hallituksen oikeuksia.",
  },
  "Write the post in Swedish, English, and Finnish. Use the language tabs to switch.": {
    sv: "Skriv inlägget på svenska, engelska och finska. Använd språkflikarna för att byta.",
    fi: "Kirjoita postaus ruotsiksi, englanniksi ja suomeksi. Vaihda kieltä välilehdillä.",
  },
  "You have view access to this post. Ask a staff member with news change permission to edit it.": {
    sv: "Du har läsbehörighet till det här inlägget. Be någon med behörighet att ändra nyheter att redigera det.",
    fi: "Sinulla on lukuoikeus tähän postaukseen. Pyydä uutisten muokkausoikeuden omaavaa ylläpitäjää muokkaamaan sitä.",
  },
  "Deleting a post removes it from the public news pages and feeds.": {
    sv: "När ett inlägg tas bort försvinner det från de publika nyhetssidorna och flödena.",
    fi: "Postauksen poistaminen poistaa sen julkisilta uutissivuilta ja syötteistä.",
  },
  "Permanently delete this news post? This cannot be undone.": {
    sv: "Ta bort det här nyhetsinlägget permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä uutispostaus pysyvästi? Tätä ei voi perua.",
  },
  "Names appear on the public news pages in the reader's language.": {
    sv: "Namnen visas på de publika nyhetssidorna på läsarens språk.",
    fi: "Nimet näkyvät julkisilla uutissivuilla lukijan kielellä.",
  },
  "You have view access to this category.": {
    sv: "Du har läsbehörighet till den här kategorin.",
    fi: "Sinulla on lukuoikeus tähän kategoriaan.",
  },
  "Deleting a category keeps its posts and removes their category.": {
    sv: "När en kategori tas bort behålls dess inlägg men de blir okategoriserade.",
    fi: "Kategorian poistaminen säilyttää sen postaukset ja poistaa niistä kategorian.",
  },
  "Delete category": {
    sv: "Ta bort kategori",
    fi: "Poista kategoria",
  },
  "Delete this category? Posts in it become uncategorized. This cannot be undone.": {
    sv: "Ta bort den här kategorin? Inlägg i den blir okategoriserade. Detta kan inte ångras.",
    fi: "Poistetaanko tämä kategoria? Sen postaukset muuttuvat luokittelemattomiksi. Tätä ei voi perua.",
  },
  "Group posts so readers can follow a topic.": {
    sv: "Gruppera inlägg så att läsare kan följa ett ämne.",
    fi: "Ryhmittele postauksia, jotta lukijat voivat seurata aihetta.",
  },
  "Group related news posts under a short name.": {
    sv: "Gruppera relaterade nyhetsinlägg under ett kort namn.",
    fi: "Ryhmittele toisiinsa liittyvät uutispostaukset lyhyen nimen alle.",
  },
  "Write, categorise, and publish association news.": {
    sv: "Skriv, kategorisera och publicera föreningsnyheter.",
    fi: "Kirjoita, luokittele ja julkaise yhdistyksen uutisia.",
  },
  "Write the post and choose its language and category.": {
    sv: "Skriv inlägget och välj språk och kategori.",
    fi: "Kirjoita postaus ja valitse sen kieli ja kategoria.",
  },
  "Question, voting rules, answer choices, and vote counts.": {
    sv: "Fråga, röstningsregler, svarsalternativ och röstantal.",
    fi: "Kysymys, äänestyssäännöt, vastausvaihtoehdot ja äänimäärät.",
  },
  "Recorded voters": {
    sv: "Registrerade röstande",
    fi: "Kirjatut äänestäjät",
  },
  "Members recorded as having voted in this poll. Choices are never linked to voters to preserve ballot secrecy.":
    {
      sv: "Medlemmar som registrerats som röstande i den här omröstningen. Val kopplas aldrig till röstande för att bevara valhemligheten.",
      fi: "Jäsenet, joiden on kirjattu äänestäneen tässä äänestyksessä. Valintoja ei koskaan yhdistetä äänestäjiin vaalisalaisuuden säilyttämiseksi.",
    },
  "Deleting a poll removes its question, choices, and votes. This cannot be undone.": {
    sv: "När en omröstning tas bort försvinner frågan, svarsalternativen och rösterna. Detta kan inte ångras.",
    fi: "Äänestyksen poistaminen poistaa kysymyksen, vaihtoehdot ja äänet. Tätä ei voi perua.",
  },
  "Delete poll": {
    sv: "Ta bort omröstning",
    fi: "Poista äänestys",
  },
  "Permanently delete this poll and all its votes? This cannot be undone.": {
    sv: "Ta bort den här omröstningen och alla dess röster permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä äänestys ja kaikki sen äänet pysyvästi? Tätä ei voi perua.",
  },
  "Run member polls, control who can vote, and publish results when voting closes.": {
    sv: "Ordna medlemsomröstningar, styr vem som får rösta och publicera resultaten när omröstningen stänger.",
    fi: "Järjestä jäsenäänestyksiä, määritä äänioikeutetut ja julkaise tulokset äänestyksen sulkeuduttua.",
  },
  "Write the question, choose who can vote, and add at least two choices.": {
    sv: "Skriv frågan, välj vem som får rösta och lägg till minst två alternativ.",
    fi: "Kirjoita kysymys, valitse äänioikeutetut ja lisää vähintään kaksi vaihtoehtoa.",
  },
  "Question, voting rules, and answer choices.": {
    sv: "Fråga, röstningsregler och svarsalternativ.",
    fi: "Kysymys, äänestyssäännöt ja vastausvaihtoehdot.",
  },
  "Sanitized log of MCP tool invocations and administrative token actions.": {
    sv: "Sanerad logg över MCP-verktygsanrop och administrativa tokenåtgärder.",
    fi: "Suodatettu loki MCP-työkalukutsuista ja hallinnollisista tunnustoiminnoista.",
  },
  "Name, redirect URIs, scopes, and client type.": {
    sv: "Namn, omdirigerings-URI:er, behörighetsomfång och klienttyp.",
    fi: "Nimi, uudelleenohjaus-URI:t, oikeusalueet ja asiakastyyppi.",
  },
  "You have view access to this client.": {
    sv: "Du har läsbehörighet till den här klienten.",
    fi: "Sinulla on lukuoikeus tähän asiakkaaseen.",
  },
  "Deleting an OAuth client revokes its active tokens and cannot be undone.": {
    sv: "När en OAuth-klient tas bort återkallas dess aktiva token och det går inte att ångra.",
    fi: "OAuth-asiakkaan poistaminen mitätöi sen aktiiviset tunnukset, eikä sitä voi perua.",
  },
  "Delete client": {
    sv: "Ta bort klient",
    fi: "Poista asiakas",
  },
  "Permanently delete this OAuth client and revoke its active tokens?": {
    sv: "Ta bort den här OAuth-klienten permanent och återkalla dess aktiva token?",
    fi: "Poistetaanko tämä OAuth-asiakas pysyvästi ja mitätöidäänkö sen aktiiviset tunnukset?",
  },
  "Manage OAuth 2.1 PKCE clients, redirect URIs, and allowed scopes.": {
    sv: "Hantera OAuth 2.1 PKCE-klienter, omdirigerings-URI:er och tillåtna behörighetsomfång.",
    fi: "Hallitse OAuth 2.1 PKCE -asiakkaita, uudelleenohjaus-URI:ja ja sallittuja oikeusalueita.",
  },
  "Register an OAuth 2.1 PKCE client and choose its redirect URIs and scopes.": {
    sv: "Registrera en OAuth 2.1 PKCE-klient och välj dess omdirigerings-URI:er och behörighetsomfång.",
    fi: "Rekisteröi OAuth 2.1 PKCE -asiakas ja valitse sen uudelleenohjaus-URI:t ja oikeusalueet.",
  },
  "OAuth client created": {
    sv: "OAuth-klient skapad",
    fi: "OAuth-asiakas luotu",
  },
  "Copy the generated client secret now. It will not be shown again.": {
    sv: "Kopiera den skapade klienthemligheten nu. Den visas inte igen.",
    fi: "Kopioi luotu asiakassalaisuus nyt. Sitä ei näytetä uudelleen.",
  },
  "Control dynamic client registration (RFC 7591) for public PKCE clients.": {
    sv: "Styr dynamisk klientregistrering (RFC 7591) för publika PKCE-klienter.",
    fi: "Hallitse dynaamista asiakasrekisteröintiä (RFC 7591) julkisille PKCE-asiakkaille.",
  },
  "When enabled, MCP clients can register themselves and receive a client ID and registration access token.":
    {
      sv: "När detta är aktiverat kan MCP-klienter registrera sig själva och få ett klient-ID och en registreringstoken.",
      fi: "Kun käytössä, MCP-asiakkaat voivat rekisteröityä itse ja saada asiakastunnisteen sekä rekisteröintitunnuksen.",
    },
  "Personal access tokens and OAuth bearer tokens issued across members.": {
    sv: "Personliga åtkomsttoken och OAuth-bärartoken som utfärdats för medlemmar.",
    fi: "Jäsenille myönnetyt henkilökohtaiset käyttötunnukset ja OAuth-tunnukset.",
  },
  "Immutable log of group, permission, and privilege changes.": {
    sv: "Oföränderlig ändringslogg över grupp-, behörighets- och rättighetsändringar.",
    fi: "Muuttumaton loki ryhmä-, käyttöoikeus- ja valtuusmuutoksista.",
  },
  "Bundle permissions into editable groups. Changes take effect on the next request.": {
    sv: "Samla behörigheter i redigerbara grupper. Ändringar träder i kraft vid nästa begäran.",
    fi: "Kokoa käyttöoikeudet muokattaviin ryhmiin. Muutokset tulevat voimaan seuraavalla pyynnöllä.",
  },
  "Create a group, then choose its permissions and members on the change page.": {
    sv: "Skapa en grupp och välj sedan dess behörigheter och medlemmar på redigeringssidan.",
    fi: "Luo ryhmä ja valitse sitten sen käyttöoikeudet ja jäsenet muokkaussivulla.",
  },
  "Name and description. Granting any action permission on the next screen gives members access to the control panel.":
    {
      sv: "Namn och beskrivning. Om någon åtgärdsbehörighet ges på nästa sida får medlemmarna åtkomst till kontrollpanelen.",
      fi: "Nimi ja kuvaus. Minkä tahansa toiminto-oikeuden myöntäminen seuraavassa näkymässä antaa jäsenille pääsyn hallintapaneeliin.",
    },
  "Read-only registry of all implemented permissions and which groups currently grant them.": {
    sv: "Skrivskyddat register över alla implementerade behörigheter och vilka grupper som ger dem.",
    fi: "Vain luettava luettelo kaikista toteutetuista käyttöoikeuksista ja niitä myöntävistä ryhmistä.",
  },
  "No permissions match these filters": {
    sv: "Inga behörigheter matchar dessa filter",
    fi: "Yksikään käyttöoikeus ei vastaa näitä suodattimia",
  },
});

export const { sv: COMMON_SV, fi: COMMON_FI } = splitAdminPhrases(COMMON_PHRASES);
