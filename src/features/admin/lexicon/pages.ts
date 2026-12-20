import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "You do not have permission to view pages.": {
    sv: "Du har inte behörighet att visa sidor.",
    fi: "Sinulla ei ole oikeutta tarkastella sivuja.",
  },
  "Search page title or slug": {
    sv: "Sök sidtitel eller slug",
    fi: "Hae sivun otsikolla tai tunnisteella",
  },
  "Create informational pages such as registration terms and association info.": {
    sv: "Skapa informationssidor som anmälningsvillkor och föreningsinformation.",
    fi: "Luo tietosivuja, kuten ilmoittautumisehdot ja yhdistystiedot.",
  },
  "Open a page to edit its languages, background image, and visibility.": {
    sv: "Öppna en sida för att redigera dess språk, bakgrundsbild och synlighet.",
    fi: "Avaa sivu muokataksesi sen kieliä, taustakuvaa ja näkyvyyttä.",
  },
  "No pages match these filters": {
    sv: "Inga sidor matchar dessa filter",
    fi: "Yksikään sivu ei vastaa suodattimia",
  },
  "No pages yet": {
    sv: "Inga sidor ännu",
    fi: "Ei sivuja vielä",
  },
  "Create a page for association information, rules, or registration terms.": {
    sv: "Skapa en sida för föreningsinformation, regler eller anmälningsvillkor.",
    fi: "Luo sivu yhdistystietoja, sääntöjä tai ilmoittautumisehtoja varten.",
  },
  Updated: {
    sv: "Uppdaterad",
    fi: "Päivitetty",
  },
  pages: {
    sv: "sidor",
    fi: "sivua",
  },
  "{count} page": {
    sv: "{count} sida",
    fi: "{count} sivu",
  },
  "{count} pages": {
    sv: "{count} sidor",
    fi: "{count} sivua",
  },
  "Enter the Swedish page title before creating the page.": {
    sv: "Ange sidans svenska titel innan du skapar sidan.",
    fi: "Anna sivun ruotsinkielinen otsikko ennen sivun luomista.",
  },
  "Could not create the page. Check that the slug is unique and review the fields.": {
    sv: "Det gick inte att skapa sidan. Kontrollera att sluggen är unik och granska fälten.",
    fi: "Sivun luominen epäonnistui. Varmista, että tunniste on yksilöllinen, ja tarkista kentät.",
  },
  "You do not have permission to create pages.": {
    sv: "Du har inte behörighet att skapa sidor.",
    fi: "Sinulla ei ole oikeutta luoda sivuja.",
  },
  "Write the page in Swedish, English, and Finnish, then publish it when ready.": {
    sv: "Skriv sidan på svenska, engelska och finska och publicera den sedan när den är klar.",
    fi: "Kirjoita sivu ruotsiksi, englanniksi ja suomeksi ja julkaise se, kun se on valmis.",
  },
  "Create page": {
    sv: "Skapa sida",
    fi: "Luo sivu",
  },
  "URL slug, title, body, visibility, and optional background image.": {
    sv: "URL-slug, titel, innehåll, synlighet och valfri bakgrundsbild.",
    fi: "URL-tunniste, otsikko, sisältö, näkyvyys ja valinnainen taustakuva.",
  },
  "Leave unchecked to save the page as a draft and publish it from the page view.": {
    sv: "Låt rutan vara omarkerad för att spara sidan som utkast och publicera den från sidvyn.",
    fi: "Jätä valitsematta, niin sivu tallentuu luonnoksena ja voit julkaista sen sivunäkymästä.",
  },
  "Page not found": {
    sv: "Sidan hittades inte",
    fi: "Sivua ei löytynyt",
  },
  "This page may have been deleted or the link is out of date.": {
    sv: "Sidan kan ha tagits bort eller så är länken gammal.",
    fi: "Sivu on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Enter the Swedish page title before saving.": {
    sv: "Ange sidans svenska titel innan du sparar.",
    fi: "Anna sivun ruotsinkielinen otsikko ennen tallentamista.",
  },
  "Page saved.": {
    sv: "Sidan sparades.",
    fi: "Sivu tallennettu.",
  },
  "Could not save the page. Check the slug and required fields.": {
    sv: "Det gick inte att spara sidan. Kontrollera sluggen och obligatoriska fält.",
    fi: "Sivun tallentaminen epäonnistui. Tarkista tunniste ja pakolliset kentät.",
  },
  "Page unpublished.": {
    sv: "Sidan avpublicerades.",
    fi: "Sivun julkaisu peruttiin.",
  },
  "Page published.": {
    sv: "Sidan publicerades.",
    fi: "Sivu julkaistiin.",
  },
  "Could not delete the page.": {
    sv: "Det gick inte att ta bort sidan.",
    fi: "Sivun poistaminen epäonnistui.",
  },
  "Public page: /pages/{slug} · Updated {updated}": {
    sv: "Publik sida: /pages/{slug} · Uppdaterad {updated}",
    fi: "Julkinen sivu: /pages/{slug} · Päivitetty {updated}",
  },
  "Save page": {
    sv: "Spara sida",
    fi: "Tallenna sivu",
  },
  "You have view access to this page.": {
    sv: "Du har läsbehörighet till den här sidan.",
    fi: "Sinulla on lukuoikeus tähän sivuun.",
  },
  "Not set": {
    sv: "Inte angivet",
    fi: "Ei asetettu",
  },
  "Background image": {
    sv: "Bakgrundsbild",
    fi: "Taustakuva",
  },
  None: {
    sv: "Ingen",
    fi: "Ei mitään",
  },
  "Deleting a page removes it from the public site and cannot be undone.": {
    sv: "När en sida tas bort försvinner den från den publika webbplatsen och det går inte att ångra.",
    fi: "Sivun poistaminen poistaa sen julkiselta sivustolta, eikä sitä voi perua.",
  },
  "Delete page": {
    sv: "Ta bort sida",
    fi: "Poista sivu",
  },
  "Permanently delete this page? This cannot be undone.": {
    sv: "Ta bort den här sidan permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä sivu pysyvästi? Tätä ei voi perua.",
  },
  "Lowercase letters, digits, and hyphens": {
    sv: "Små bokstäver, siffror och bindestreck",
    fi: "Pienet kirjaimet, numerot ja yhdysviivat",
  },
  "Used in the public URL: /pages/&lt;slug&gt;.": {
    sv: "Används i den publika URL:en: /pages/<slug>.",
    fi: "Käytetään julkisessa URL-osoitteessa: /pages/<slug>.",
  },
  "Used in the public URL: /pages/<slug>.": {
    sv: "Används i den publika URL:en: /pages/<slug>.",
    fi: "Käytetään julkisessa URL-osoitteessa: /pages/<slug>.",
  },
  "Page title": {
    sv: "Sidtitel",
    fi: "Sivun otsikko",
  },
  "Title ({language})": {
    sv: "Titel ({language})",
    fi: "Otsikko ({language})",
  },
  "Body ({language})": {
    sv: "Brödtext ({language})",
    fi: "Sisältö ({language})",
  },
  "Only signed-in members can view this page.": {
    sv: "Endast inloggade medlemmar kan se den här sidan.",
    fi: "Vain kirjautuneet jäsenet voivat nähdä tämän sivun.",
  },
  "Optional image shown behind the page content. A wide landscape image works best.": {
    sv: "Valfri bild som visas bakom sidans innehåll. En bred landskapsbild fungerar bäst.",
    fi: "Valinnainen kuva sivun sisällön taustalla. Leveä vaakakuva toimii parhaiten.",
  },
  "Uploading...": {
    sv: "Laddar upp...",
    fi: "Ladataan...",
  },
  "Upload background": {
    sv: "Ladda upp bakgrund",
    fi: "Lataa taustakuva",
  },
  "No background image": {
    sv: "Ingen bakgrundsbild",
    fi: "Ei taustakuvaa",
  },
  "Could not prepare the background image upload.": {
    sv: "Det gick inte att förbereda uppladdningen av bakgrundsbilden.",
    fi: "Taustakuvan lataamista ei voitu valmistella.",
  },
  "Could not upload the background image.": {
    sv: "Det gick inte att ladda upp bakgrundsbilden.",
    fi: "Taustakuvan lataaminen epäonnistui.",
  },
  "Could not confirm the background image upload.": {
    sv: "Det gick inte att bekräfta uppladdningen av bakgrundsbilden.",
    fi: "Taustakuvan latausta ei voitu vahvistaa.",
  },
  "Add to menu": {
    sv: "Lägg till i menyn",
    fi: "Lisää valikkoon",
  },
  "In menu": {
    sv: "I menyn",
    fi: "Valikossa",
  },
  "Linked in navigation:": {
    sv: "Länkad i navigeringen:",
    fi: "Linkitetty navigaatiossa:",
  },
  "This page is not linked in the site header menu yet.": {
    sv: "Den här sidan är inte länkad i sidhuvudets meny ännu.",
    fi: "Tätä sivua ei ole vielä linkitetty sivuston ylätunnisteen valikkoon.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
