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
  Delete: {
    sv: "Ta bort",
    fi: "Poista",
  },
  Confirm: {
    sv: "Bekräfta",
    fi: "Vahvista",
  },
  Ends: {
    sv: "Slutar",
    fi: "Päättyy",
  },
  EUR: {
    sv: "EUR",
    fi: "EUR",
  },
  Anonymous: {
    sv: "Anonym",
    fi: "Nimetön",
  },
  Member: {
    sv: "Medlem",
    fi: "Jäsen",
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
  "Publish immediately": {
    sv: "Publicera direkt",
    fi: "Julkaise heti",
  },
  Amount: {
    sv: "Belopp",
    fi: "Summa",
  },
  Saved: {
    sv: "Sparat",
    fi: "Tallennettu",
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
  "Content language": {
    sv: "Innehållsspråk",
    fi: "Sisällön kieli",
  },
  selected: {
    sv: "valda",
    fi: "valittu",
  },
  Recipient: {
    sv: "Mottagare",
    fi: "Vastaanottaja",
  },
  "Display name": {
    sv: "Visningsnamn",
    fi: "Näyttönimi",
  },
  "Clear search": {
    sv: "Rensa sökning",
    fi: "Tyhjennä haku",
  },
  Person: {
    sv: "Person",
    fi: "Henkilö",
  },
  "All types": {
    sv: "Alla typer",
    fi: "Kaikki tyypit",
  },
  Ongoing: {
    sv: "Pågående",
    fi: "Käynnissä",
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
  Pending: {
    sv: "Väntande",
    fi: "Odottaa",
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
  End: {
    sv: "Avsluta",
    fi: "Päätä",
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
  "Paid date": {
    sv: "Betaldatum",
    fi: "Maksupäivä",
  },
  Owner: {
    sv: "Ägare",
    fi: "Omistaja",
  },
  Visibility: {
    sv: "Synlighet",
    fi: "Näkyvyys",
  },
  File: {
    sv: "Fil",
    fi: "Tiedosto",
  },
  Files: {
    sv: "Filer",
    fi: "Tiedostot",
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
  Version: {
    sv: "Version",
    fi: "Versio",
  },
  Event: {
    sv: "Evenemang",
    fi: "Tapahtuma",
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
  "Try a different search or clear the filters.": {
    sv: "Prova en annan sökning eller rensa filtren.",
    fi: "Kokeile toista hakua tai tyhjennä suodattimet.",
  },
  "Choose a valid start and end time. The end must be after the start.": {
    sv: "Välj en giltig start- och sluttid. Slutet måste vara efter starten.",
    fi: "Valitse kelvollinen alku- ja loppuaika. Lopun on oltava alun jälkeen.",
  },
  "Creating...": {
    sv: "Skapar...",
    fi: "Luodaan...",
  },
  "Edit details": {
    sv: "Redigera detaljer",
    fi: "Muokkaa tietoja",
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
  None: {
    sv: "Inga",
    fi: "Ei mitään",
  },
  Finance: {
    sv: "Ekonomi",
    fi: "Talous",
  },
  "Could not update the publication status.": {
    sv: "Det gick inte att uppdatera publiceringsstatusen.",
    fi: "Julkaisutilan päivittäminen epäonnistui.",
  },
  "Updating...": {
    sv: "Uppdaterar...",
    fi: "Päivitetään...",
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
  Clear: {
    sv: "Rensa",
    fi: "Tyhjennä",
  },
  "Clear filters": {
    sv: "Rensa filter",
    fi: "Tyhjennä suodattimet",
  },
  Copied: {
    sv: "Kopierad",
    fi: "Kopioitu",
  },
  "Publish date and time (Europe/Helsinki, optional)": {
    sv: "Publiceringsdatum och tid (Europe/Helsinki, valfritt)",
    fi: "Julkaisupäivä ja -aika (Europe/Helsinki, valinnainen)",
  },
  Publishing: {
    sv: "Publicering",
    fi: "Julkaisu",
  },
  "Swedish is required. English and Finnish are optional.": {
    sv: "Svenska krävs. Engelska och finska är valfria.",
    fi: "Ruotsi on pakollinen. Englanti ja suomi ovat valinnaisia.",
  },
  "Swedish is required; English and Finnish are optional.": {
    sv: "Svenska krävs; engelska och finska är valfria.",
    fi: "Ruotsi on pakollinen; englanti ja suomi ovat valinnaisia.",
  },
  User: {
    sv: "Användare",
    fi: "Käyttäjä",
  },
  members: {
    sv: "medlemmar",
    fi: "jäsentä",
  },
});

export const { sv: COMMON_SV, fi: COMMON_FI } = splitAdminPhrases(COMMON_PHRASES);
