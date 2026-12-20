import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All polls": {
    sv: "Alla omröstningar",
    fi: "Kaikki kyselyt",
  },
  Ended: {
    sv: "Avslutat",
    fi: "Päättynyt",
  },
  Reopen: {
    sv: "Öppna igen",
    fi: "Avaa uudelleen",
  },
  Question: {
    sv: "Fråga",
    fi: "Kysymys",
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
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
