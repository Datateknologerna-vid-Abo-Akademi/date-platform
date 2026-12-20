import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "Meeting title, schedule, code validity, and guest check-in access.": {
    sv: "Mötestitel, schema, kodens giltighet och incheckning för gäster.",
    fi: "Kokouksen otsikko, aikataulu, koodin voimassaolo ja vieraiden kirjautumisoikeus.",
  },
  "Check-in code secret": {
    sv: "Hemlighet för incheckningskod",
    fi: "Kirjautumiskoodin salaisuus",
  },
  "Rotate the TOTP secret if a meeting check-in code has leaked. Active codes become invalid immediately.":
    {
      sv: "Rotera TOTP-hemligheten om en incheckningskod har läckt. Aktiva koder blir ogiltiga direkt.",
      fi: "Vaihda TOTP-salaisuus, jos kokouksen kirjautumiskoodi on vuotanut. Aktiiviset koodit lakkaavat toimimasta heti.",
    },
  "Add manual attendance entry": {
    sv: "Lägg till manuell närvaropost",
    fi: "Lisää manuaalinen läsnäolomerkintä",
  },
  "Record an enter or leave entry for a member or guest with an optional custom Helsinki timestamp.":
    {
      sv: "Registrera en ankomst- eller avfärdspost för en medlem eller gäst med valfri tidpunkt (Helsingforstid).",
      fi: "Kirjaa saapumis- tai poistumismerkintä jäsenelle tai vieraalle valinnaisella Helsingin ajan aikaleimalla.",
    },
  "Meeting reports": {
    sv: "Mötesrapporter",
    fi: "Kokousraportit",
  },
  "Open the printable HTML meeting report or export Excel-safe CSV reports.": {
    sv: "Öppna den utskriftsvänliga HTML-mötesrapporten eller exportera Excel-kompatibla CSV-rapporter.",
    fi: "Avaa tulostettava HTML-kokousraportti tai vie Excel-yhteensopivia CSV-raportteja.",
  },
  "Deleting an event removes its check-in history. Unlink any attendance polls before deleting.": {
    sv: "När en händelse tas bort försvinner dess incheckningshistorik. Koppla bort eventuella närvaro-omröstningar före borttagning.",
    fi: "Tapahtuman poistaminen poistaa sen kirjautumishistorian. Poista mahdollisten läsnäoloäänestysten liitos ennen poistoa.",
  },
  "Permanently delete this event and all its check-in history? This cannot be undone.": {
    sv: "Ta bort den här händelsen och all dess incheckningshistorik permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä tapahtuma ja koko sen kirjautumishistoria pysyvästi? Tätä ei voi perua.",
  },
  "Meeting report": {
    sv: "Mötesrapport",
    fi: "Kokousraportti",
  },
  "Attendance summary, chronological log, and linked poll results.": {
    sv: "Närvarosammanfattning, kronologisk logg och resultat från kopplade omröstningar.",
    fi: "Läsnäoloyhteenveto, aikajärjestyksessä oleva loki ja liitettyjen äänestysten tulokset.",
  },
  "Polls breakdown": {
    sv: "Omröstningsöversikt",
    fi: "Äänestysten erittely",
  },
  "Linked meeting polls with ballot totals, voter counts, and share percentages.": {
    sv: "Kopplade mötesomröstningar med antal röster, antal röstande och procentandelar.",
    fi: "Liitetyt kokousäänestykset äänimäärineen, äänestäjämäärineen ja prosenttiosuuksineen.",
  },
  "Chronological timeline": {
    sv: "Kronologisk tidslinje",
    fi: "Aikajana",
  },
  "Guest names remembered for non-member check-ins. Deleting a guest also removes their check-in records.":
    {
      sv: "Gästnamn som sparas för incheckning av icke-medlemmar. När en gäst tas bort försvinner även dess incheckningsposter.",
      fi: "Vieraiden nimet, jotka tallennetaan ei-jäsenten kirjautumisia varten. Vieraan poistaminen poistaa myös hänen kirjautumistietonsa.",
    },
  "Delete guest?": {
    sv: "Ta bort gäst?",
    fi: "Poistetaanko vieras?",
  },
  "Manage meeting attendance events, TOTP check-in rooms, and non-member guests.": {
    sv: "Hantera mötens närvarohändelser, TOTP-incheckningsrum och gäster (ej medlemmar).",
    fi: "Hallitse kokousten läsnäolotapahtumia, TOTP-kirjautumishuoneita ja ei-jäsenvieraita.",
  },
  "Create a meeting event with a check-in code and optional guest check-ins.": {
    sv: "Skapa en möteshändelse med incheckningskod och valfri gästincheckning.",
    fi: "Luo kokoustapahtuma kirjautumiskoodilla ja valinnaisella vieraiden kirjautumisella.",
  },
  "Polls linked to an attendance event require voters to be checked in.": {
    sv: "Omröstningar som kopplas till en närvarohändelse kräver att de röstande är incheckade.",
    fi: "Läsnäolotapahtumaan liitetyt äänestykset edellyttävät, että äänestäjä on kirjautunut läsnäolevaksi.",
  },
  "Choose an attendance event and an unlinked poll.": {
    sv: "Välj en närvarohändelse och en okopplad omröstning.",
    fi: "Valitse läsnäolotapahtuma ja liittämätön äänestys.",
  },
  "Polls that require a member to be checked in.": {
    sv: "Omröstningar som kräver att en medlem är incheckad.",
    fi: "Äänestykset, jotka edellyttävät jäsenen kirjautumista läsnäolevaksi.",
  },
  Unlink: {
    sv: "Koppla bort",
    fi: "Poista liitos",
  },
  "Confirm unlink": {
    sv: "Bekräfta bortkoppling",
    fi: "Vahvista liitoksen poisto",
  },
  "Unlink?": {
    sv: "Koppla bort?",
    fi: "Poistetaanko liitos?",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
