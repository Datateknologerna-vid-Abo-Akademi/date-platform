import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All embeds": {
    sv: "Alla inbäddningar",
    fi: "Kaikki upotukset",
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
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
