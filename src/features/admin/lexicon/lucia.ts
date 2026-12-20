import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All candidates": {
    sv: "Alla kandidater",
    fi: "Kaikki ehdokkaat",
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
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
