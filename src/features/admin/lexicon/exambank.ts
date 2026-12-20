import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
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
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
