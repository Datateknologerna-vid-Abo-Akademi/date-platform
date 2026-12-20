import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All configurations": {
    sv: "Alla konfigurationer",
    fi: "Kaikki asetukset",
  },
  Billing: {
    sv: "Fakturering",
    fi: "Laskutus",
  },
  Configuration: {
    sv: "Konfiguration",
    fi: "Asetukset",
  },
  Integration: {
    sv: "Integration",
    fi: "Integraatio",
  },
  Currency: {
    sv: "Valuta",
    fi: "Valuutta",
  },
  "Integration, due date, base price, currency, and price selector.": {
    sv: "Integration, förfallodag, grundpris, valuta och prisväljare.",
    fi: "Integraatio, eräpäivä, perushinta, valuutta ja hintavalitsin.",
  },
  "You have view access to this configuration.": {
    sv: "Du har läsbehörighet till den här konfigurationen.",
    fi: "Sinulla on lukuoikeus tähän asetukseen.",
  },
  "Deleting a billing configuration removes pricing settings for this event. Issued invoices stay.":
    {
      sv: "När en faktureringsinställning tas bort försvinner prisinställningarna för evenemanget. Utfärdade fakturor finns kvar.",
      fi: "Laskutusasetuksen poistaminen poistaa tämän tapahtuman hinta-asetukset. Luodut laskut säilyvät.",
    },
  "Delete configuration": {
    sv: "Ta bort konfiguration",
    fi: "Poista asetus",
  },
  "Permanently delete this billing configuration?": {
    sv: "Ta bort den här faktureringsinställningen permanent?",
    fi: "Poistetaanko tämä laskutusasetus pysyvästi?",
  },
  "Configure event invoice pricing, Finnish 7-3-1 reference number billing, and CSV exports.": {
    sv: "Konfigurera fakturapriser för evenemang, finska 7-3-1-referensnummer och CSV-exporter.",
    fi: "Määritä tapahtumien laskuhinnat, suomalaiset 7-3-1-viitenumerot ja CSV-viennit.",
  },
  "Search issued invoices and export event billing data.": {
    sv: "Sök utfärdade fakturor och exportera evenemangets faktureringsdata.",
    fi: "Hae luotuja laskuja ja vie tapahtumien laskutustietoja.",
  },
  "Choose an event and configure its invoice pricing and due date.": {
    sv: "Välj ett evenemang och konfigurera dess fakturapris och förfallodag.",
    fi: "Valitse tapahtuma ja määritä sen laskuhinta ja eräpäivä.",
  },
  "Event, integration, due date, base price, currency, and price selector.": {
    sv: "Evenemang, integration, förfallodag, grundpris, valuta och prisväljare.",
    fi: "Tapahtuma, integraatio, eräpäivä, perushinta, valuutta ja hintavalitsin.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
