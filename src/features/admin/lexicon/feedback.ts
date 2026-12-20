import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "Add recipient": {
    sv: "Lägg till mottagare",
    fi: "Lisää vastaanottaja",
  },
  "Remove recipient?": {
    sv: "Ta bort mottagare?",
    fi: "Poistetaanko vastaanottaja?",
  },
  Recipients: {
    sv: "Mottagare",
    fi: "Vastaanottajat",
  },
  "Delete submission": {
    sv: "Ta bort svar",
    fi: "Poista vastaus",
  },
  "Contact and submission time.": {
    sv: "Kontaktuppgifter och tidpunkt för inlämning.",
    fi: "Yhteystiedot ja lähetysaika.",
  },
  "Full message submitted through the public feedback form.": {
    sv: "Hela meddelandet som skickades in via det publika feedbackformuläret.",
    fi: "Julkisen palautelomakkeen kautta lähetetty koko viesti.",
  },
  "Deleting a feedback submission permanently removes it from the admin workbench.": {
    sv: "När en feedbackinlämning tas bort raderas den permanent från administrationen.",
    fi: "Palautevastauksen poistaminen poistaa sen pysyvästi hallintapaneelista.",
  },
  "Permanently delete this feedback submission? This cannot be undone.": {
    sv: "Ta bort den här feedbackinlämningen permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä palautevastaus pysyvästi? Tätä ei voi perua.",
  },
  "Review feedback messages submitted through the public form.": {
    sv: "Granska feedbackmeddelanden som skickats in via det publika formuläret.",
    fi: "Tarkista julkisen lomakkeen kautta lähetetyt palauteviestit.",
  },
  "Control the public feedback form intro copy and who receives feedback notifications.": {
    sv: "Styr inledningstexten på det publika feedbackformuläret och vilka e-postmottagare som får feedback.",
    fi: "Hallitse julkisen palautelomakkeen johdantotekstiä ja sitä, ketkä saavat palauteilmoitukset.",
  },
  "Shown at the top of the public feedback form in the selected language.": {
    sv: "Visas överst i det publika feedbackformuläret på valt språk.",
    fi: "Näytetään julkisen palautelomakkeen yläosassa valitulla kielellä.",
  },
  "Active recipients receive an email when new feedback is submitted.": {
    sv: "Aktiva e-postmottagare får ett mejl när ny feedback skickas in.",
    fi: "Aktiiviset vastaanottajat saavat sähköpostin, kun uusi palaute lähetetään.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
