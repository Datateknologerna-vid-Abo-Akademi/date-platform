import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "Access mode": {
    sv: "Åtkomstläge",
    fi: "Käyttötapa",
  },
  "Password protected": {
    sv: "Lösenordsskyddad",
    fi: "Salasanasuojattu",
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
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
