import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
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
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
