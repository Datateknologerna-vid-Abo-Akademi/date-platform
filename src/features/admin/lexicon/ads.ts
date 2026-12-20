import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "{count} sponsor": {
    sv: "{count} sponsor",
    fi: "{count} sponsori",
  },
  "{count} sponsors": {
    sv: "{count} sponsorer",
    fi: "{count} sponsoria",
  },
  "Add a partner logo and link for the homepage.": {
    sv: "Lägg till en partnerlogotyp och en länk för startsidan.",
    fi: "Lisää partnerilogo ja linkki etusivulle.",
  },
  "Add a partner logo to show it on the homepage.": {
    sv: "Lägg till en partnerlogotyp för att visa den på startsidan.",
    fi: "Lisää partnerilogo näyttääksesi sen etusivulla.",
  },
  "Add sponsor": {
    sv: "Lägg till sponsor",
    fi: "Lisää sponsori",
  },
  "Could not delete the sponsor banner.": {
    sv: "Det gick inte att ta bort sponsorbannern.",
    fi: "Sponsoribannerin poistaminen epäonnistui.",
  },
  "Could not save the sponsor banner.": {
    sv: "Det gick inte att spara sponsorbannern.",
    fi: "Sponsoribannerin tallentaminen epäonnistui.",
  },
  "Could not save the sponsor banner. Check the URLs and try again.": {
    sv: "Det gick inte att spara sponsorbannern. Kontrollera webbadresserna och försök igen.",
    fi: "Sponsoribannerin tallentaminen epäonnistui. Tarkista osoitteet ja yritä uudelleen.",
  },
  "Deleting a sponsor banner removes it from the homepage.": {
    sv: "När en sponsorbanner tas bort försvinner den från startsidan.",
    fi: "Sponsoribannerin poistaminen poistaa sen etusivulta.",
  },
  "Logo image URL": {
    sv: "URL till logotypbild",
    fi: "Logokuvan URL",
  },
  "Manage homepage partner logos.": {
    sv: "Hantera partnerlogotyper på startsidan.",
    fi: "Hallitse etusivun partnerilogoja.",
  },
  "Name, target link, logo, ordering, and homepage visibility.": {
    sv: "Namn, mållänk, logotyp, sortering och synlighet på startsidan.",
    fi: "Nimi, kohdelinkki, logo, järjestys ja näkyvyys etusivulla.",
  },
  "No logo": {
    sv: "Ingen logotyp",
    fi: "Ei logoa",
  },
  "No sponsor banners yet": {
    sv: "Inga sponsorbanners ännu",
    fi: "Ei sponsoribannereita vielä",
  },
  "No sponsors match these filters": {
    sv: "Inga sponsorer matchar dessa filter",
    fi: "Yksikään sponsori ei vastaa näitä suodattimia",
  },
  "Open a sponsor to edit its logo, link, ordering, and homepage visibility.": {
    sv: "Öppna en sponsor för att redigera dess logotyp, länk, ordning och synlighet på startsidan.",
    fi: "Avaa sponsori muokataksesi sen logoa, linkkiä, järjestystä ja näkyvyyttä etusivulla.",
  },
  "Open sponsor site for {name}": {
    sv: "Öppna sponsorns webbplats för {name}",
    fi: "Avaa sponsorin sivusto kohteelle {name}",
  },
  "Partner banners": {
    sv: "Partnerbanners",
    fi: "Partneribannerit",
  },
  "Permanently delete this sponsor banner?": {
    sv: "Ta bort den här sponsorbannern permanent?",
    fi: "Poistetaanko tämä sponsoribanneri pysyvästi?",
  },
  "Save sponsor": {
    sv: "Spara sponsor",
    fi: "Tallenna sponsori",
  },
  "Search sponsor name or target URL": {
    sv: "Sök sponsornamn eller mållänk",
    fi: "Hae sponsorin nimellä tai kohde-URL:lla",
  },
  "Sort order must be a whole number between 0 and 10000.": {
    sv: "Sorteringsordningen måste vara ett heltal mellan 0 och 10000.",
    fi: "Järjestyksen on oltava kokonaisluku välillä 0 ja 10000.",
  },
  "Sponsor name": {
    sv: "Sponsorns namn",
    fi: "Sponsorin nimi",
  },
  "Sponsor not found": {
    sv: "Sponsorn hittades inte",
    fi: "Sponsoria ei löytynyt",
  },
  "Sponsor saved.": {
    sv: "Sponsorn sparades.",
    fi: "Sponsori tallennettu.",
  },
  "Target: {url} · sort order {sortOrder}": {
    sv: "Mål: {url} · sorteringsordning {sortOrder}",
    fi: "Kohde: {url} · järjestys {sortOrder}",
  },
  "The sponsor banner could not be found.": {
    sv: "Sponsorbannern kunde inte hittas.",
    fi: "Sponsoribanneria ei löytynyt.",
  },
  "This sponsor banner may have been deleted or the link is out of date.": {
    sv: "Den här sponsorbannern kan ha tagits bort eller så är länken gammal.",
    fi: "Tämä sponsoribanneri on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Visit sponsor": {
    sv: "Besök sponsorns webbplats",
    fi: "Vieraile sponsorin sivustolla",
  },
  "You do not have permission to create sponsor banners.": {
    sv: "Du har inte behörighet att skapa sponsorbanners.",
    fi: "Sinulla ei ole oikeutta luoda sponsoribannereita.",
  },
  "You do not have permission to view sponsors.": {
    sv: "Du har inte behörighet att se sponsorer.",
    fi: "Sinulla ei ole oikeutta tarkastella sponsoreita.",
  },
  "You have view access only. Ask a staff member with sponsor change permission to edit this banner.":
    {
      sv: "Du har bara läsbehörighet. Be någon med behörighet att ändra sponsorer att redigera den här bannern.",
      fi: "Sinulla on vain lukuoikeus. Pyydä sponsorien muokkausoikeuden omaavaa henkilökunnan jäsentä muokkaamaan tätä banneria.",
    },
  "You have view access to this banner.": {
    sv: "Du har läsbehörighet till den här bannern.",
    fi: "Sinulla on lukuoikeus tähän banneriin.",
  },
  sponsors: {
    sv: "sponsorer",
    fi: "sponsoria",
  },
  "Partner name": {
    sv: "Partnernamn",
    fi: "Kumppanin nimi",
  },
  "Shown as the logo alternative text on the homepage.": {
    sv: "Visas som logotypens alt-text på startsidan.",
    fi: "Näytetään logon vaihtoehtoisena tekstinä etusivulla.",
  },
  "Visitors open this address when they click the logo.": {
    sv: "Besökare öppnar den här adressen när de klickar på logotypen.",
    fi: "Kävijät avaavat tämän osoitteen napsauttamalla logoa.",
  },
  "Lower numbers appear first on the homepage.": {
    sv: "Lägre nummer visas först på startsidan.",
    fi: "Pienemmät numerot näkyvät ensin etusivulla.",
  },
  "Active (visible on homepage)": {
    sv: "Aktiv (syns på startsidan)",
    fi: "Käytössä (näkyy etusivulla)",
  },
  "Hidden banners stay in admin but are not shown on the public site.": {
    sv: "Dolda banners finns kvar i administrationen men visas inte på den publika sidan.",
    fi: "Piilotetut bannerit säilyvät hallinnassa, mutta niitä ei näytetä julkisella sivustolla.",
  },
  Logo: {
    sv: "Logotyp",
    fi: "Logo",
  },
  "Upload a logo image or paste a public image URL.": {
    sv: "Ladda upp en logotypbild eller klistra in en publik bild-URL.",
    fi: "Lataa logokuva tai liitä julkinen kuvan URL-osoite.",
  },
  "Sponsor logo": {
    sv: "Sponsorlogotyp",
    fi: "Sponsorilogo",
  },
  "Upload logo": {
    sv: "Ladda upp logotyp",
    fi: "Lataa logo",
  },
  "Remove logo": {
    sv: "Ta bort logotyp",
    fi: "Poista logo",
  },
  "https://... or upload above": {
    sv: "https://... eller ladda upp ovan",
    fi: "https://... tai lataa yllä",
  },
  "Could not prepare logo upload.": {
    sv: "Det gick inte att förbereda logotypuppladdningen.",
    fi: "Logon lataamista ei voitu valmistella.",
  },
  "Could not upload logo to storage.": {
    sv: "Det gick inte att ladda upp logotypen till lagringen.",
    fi: "Logoa ei voitu ladata tallennustilaan.",
  },
  "Could not finalize logo upload.": {
    sv: "Det gick inte att slutföra logotypuppladdningen.",
    fi: "Logon latausta ei voitu viimeistellä.",
  },
  "Upload did not return a public URL.": {
    sv: "Uppladdningen returnerade ingen publik URL.",
    fi: "Lataus ei palauttanut julkista URL-osoitetta.",
  },
  "Could not upload the logo.": {
    sv: "Det gick inte att ladda upp logotypen.",
    fi: "Logon lataaminen epäonnistui.",
  },
  "All sponsors": {
    sv: "Alla sponsorer",
    fi: "Kaikki sponsorit",
  },
  "Delete sponsor": {
    sv: "Ta bort sponsor",
    fi: "Poista sponsori",
  },
  "Target URL": {
    sv: "Mållänk",
    fi: "Kohde-URL",
  },
  "Target URL (optional)": {
    sv: "Mål-URL (valfritt)",
    fi: "Kohde-URL (valinnainen)",
  },
  "Optional. Visitors open this address when they click the logo.": {
    sv: "Valfritt. Besökare öppnar den här adressen när de klickar på logotypen.",
    fi: "Valinnainen. Vierailijat avaavat tämän osoitteen klikatessaan logoa.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
