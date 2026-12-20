import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All members": {
    sv: "Alla medlemmar",
    fi: "Kaikki jäsenet",
  },
  "2FA": {
    sv: "2FA",
    fi: "2FA",
  },
  Username: {
    sv: "Användarnamn",
    fi: "Käyttäjätunnus",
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
  "Permission profile": {
    sv: "Behörighetsprofil",
    fi: "Käyttöoikeusprofiili",
  },
  "Create accounts, activate membership, and grant board capabilities.": {
    sv: "Skapa konton, aktivera medlemskap och tilldela styrelsebehörigheter.",
    fi: "Luo tilejä, aktivoi jäsenyyksiä ja myönnä hallituksen oikeuksia.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
