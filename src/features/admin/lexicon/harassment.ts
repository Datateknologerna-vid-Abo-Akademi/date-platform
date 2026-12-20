import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All reports": {
    sv: "Alla rapporter",
    fi: "Kaikki ilmoitukset",
  },
  Harassment: {
    sv: "Trakasserier",
    fi: "Häirintä",
  },
  Reviewed: {
    sv: "Granskad",
    fi: "Tarkistettu",
  },
  "Delete report": {
    sv: "Ta bort anmälan",
    fi: "Poista ilmoitus",
  },
  "Contact and submission time. Notification emails contain only a redacted label and an admin link.":
    {
      sv: "Kontaktuppgifter och tidpunkt för inlämning. E-postaviseringar innehåller bara en maskerad etikett och en adminlänk.",
      fi: "Yhteystiedot ja lähetysaika. Ilmoitussähköpostit sisältävät vain pelkistetyn tunnisteen ja hallintalinkin.",
    },
  "Report content stays in admin and is never sent by email.": {
    sv: "Rapportens innehåll stannar i admin och skickas aldrig via e-post.",
    fi: "Ilmoituksen sisältö pysyy hallinnassa eikä sitä koskaan lähetetä sähköpostitse.",
  },
  "Deleting a harassment report permanently removes it from the admin workbench.": {
    sv: "När en trakasserirapport tas bort raderas den permanent från administrationen.",
    fi: "Häirintäilmoituksen poistaminen poistaa sen pysyvästi hallintapaneelista.",
  },
  "Permanently delete this harassment report? This cannot be undone.": {
    sv: "Ta bort den här trakasserirapporten permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä häirintäilmoitus pysyvästi? Tätä ei voi perua.",
  },
  "Confidential reports submitted through the public form. Report content stays in admin.": {
    sv: "Konfidentiella rapporter som skickats in via det publika formuläret. Innehållet stannar i admin.",
    fi: "Julkisen lomakkeen kautta lähetetyt luottamukselliset ilmoitukset. Ilmoituksen sisältö pysyy hallinnassa.",
  },
  "Only redacted notification links are sent to these addresses; report content stays in admin.": {
    sv: "Endast maskerade länkar skickas till dessa adresser; rapportens innehåll stannar i admin.",
    fi: "Näihin osoitteisiin lähetetään vain pelkistetty ilmoituslinkki; ilmoituksen sisältö pysyy hallinnassa.",
  },
  "Active recipients receive a redacted notification when a new report is submitted.": {
    sv: "Aktiva e-postmottagare får ett maskerat meddelande när en ny rapport skickas in.",
    fi: "Aktiiviset vastaanottajat saavat pelkistetyn ilmoituksen, kun uusi ilmoitus lähetetään.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
