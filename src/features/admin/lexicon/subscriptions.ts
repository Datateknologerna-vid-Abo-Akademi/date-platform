import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "You do not have permission to view subscription plans.": {
    sv: "Du har inte behörighet att visa prenumerationsplaner.",
    fi: "Sinulla ei ole oikeutta tarkastella tilaussuunnitelmia.",
  },
  "You do not have permission to create subscription plans.": {
    sv: "Du har inte behörighet att skapa prenumerationsplaner.",
    fi: "Sinulla ei ole oikeutta luoda tilaussuunnitelmia.",
  },
  "Manage membership fee plans and renewal periods.": {
    sv: "Hantera planer för medlemsavgifter och förnyelseperioder.",
    fi: "Hallinnoi jäsenmaksusuunnitelmia ja uusiutumiskausia.",
  },
  "Add a membership fee plan with its price and renewal period.": {
    sv: "Lägg till en medlemsavgiftsplan med pris och förnyelseperiod.",
    fi: "Lisää jäsenmaksusuunnitelma, sen hinta ja uusiutumiskausi.",
  },
  "Search subscription plan name": {
    sv: "Sök namn på prenumerationsplan",
    fi: "Hae tilaussuunnitelman nimellä",
  },
  "All plans": {
    sv: "Alla planer",
    fi: "Kaikki tilaussuunnitelmat",
  },
  "All subscription plans": {
    sv: "Alla prenumerationsplaner",
    fi: "Kaikki tilaussuunnitelmat",
  },
  "Expiring plans": {
    sv: "Tidsbegränsade planer",
    fi: "Määräaikaiset tilaussuunnitelmat",
  },
  "Lifetime plans": {
    sv: "Livstidsplaner",
    fi: "Elinikäiset tilaussuunnitelmat",
  },
  "Expiry: {expiry}": {
    sv: "Utgång: {expiry}",
    fi: "Voimassaolo: {expiry}",
  },
  "{count} plan": {
    sv: "{count} plan",
    fi: "{count} tilaussuunnitelma",
  },
  "{count} plans": {
    sv: "{count} planer",
    fi: "{count} tilaussuunnitelmaa",
  },
  plans: {
    sv: "planer",
    fi: "tilaussuunnitelmaa",
  },
  "Open a plan to edit its price, expiry, and renewal period.": {
    sv: "Öppna en plan för att redigera pris, utgång och förnyelseperiod.",
    fi: "Avaa tilaussuunnitelma muokataksesi sen hintaa, voimassaoloa ja uusiutumiskautta.",
  },
  "Name, price, expiry, and renewal period.": {
    sv: "Namn, pris, utgång och förnyelseperiod.",
    fi: "Nimi, hinta, voimassaolo ja uusiutumiskausi.",
  },
  "No subscription plans match these filters": {
    sv: "Inga prenumerationsplaner matchar dessa filter",
    fi: "Yksikään tilaussuunnitelma ei vastaa suodattimia",
  },
  "No subscription plans yet": {
    sv: "Inga prenumerationsplaner ännu",
    fi: "Ei tilaussuunnitelmia vielä",
  },
  "Create plans so members can pay membership fees and renewals.": {
    sv: "Skapa planer så att medlemmar kan betala medlemsavgifter och förnya sina prenumerationer.",
    fi: "Luo tilaussuunnitelmia, jotta jäsenet voivat maksaa jäsenmaksunsa ja uusia tilauksensa.",
  },
  "{period} year": {
    sv: "{period} år",
    fi: "{period} vuosi",
  },
  "{period} years": {
    sv: "{period} år",
    fi: "{period} vuotta",
  },
  "{period} month": {
    sv: "{period} månad",
    fi: "{period} kuukausi",
  },
  "{period} months": {
    sv: "{period} månader",
    fi: "{period} kuukautta",
  },
  "{period} day": {
    sv: "{period} dag",
    fi: "{period} päivä",
  },
  "{period} days": {
    sv: "{period} dagar",
    fi: "{period} päivää",
  },
  "Create subscription": {
    sv: "Skapa prenumeration",
    fi: "Luo tilaus",
  },
  "Save subscription": {
    sv: "Spara prenumeration",
    fi: "Tallenna tilaus",
  },
  "Delete subscription": {
    sv: "Ta bort prenumeration",
    fi: "Poista tilaus",
  },
  "Permanently delete this subscription plan?": {
    sv: "Ta bort den här prenumerationsplanen permanent?",
    fi: "Poistetaanko tämä tilaussuunnitelma pysyvästi?",
  },
  "Deleting a subscription plan cannot be undone.": {
    sv: "Det går inte att ångra när en prenumerationsplan tas bort.",
    fi: "Tilaussuunnitelman poistamista ei voi perua.",
  },
  "Could not create the subscription plan.": {
    sv: "Det gick inte att skapa prenumerationsplanen.",
    fi: "Tilaussuunnitelman luominen epäonnistui.",
  },
  "Could not save the subscription plan.": {
    sv: "Det gick inte att spara prenumerationsplanen.",
    fi: "Tilaussuunnitelman tallentaminen epäonnistui.",
  },
  "Could not delete the subscription plan.": {
    sv: "Det gick inte att ta bort prenumerationsplanen.",
    fi: "Tilaussuunnitelman poistaminen epäonnistui.",
  },
  "The subscription plan could not be found.": {
    sv: "Prenumerationsplanen kunde inte hittas.",
    fi: "Tilaussuunnitelmaa ei löytynyt.",
  },
  "Subscription saved.": {
    sv: "Prenumerationen sparades.",
    fi: "Tilaus tallennettu.",
  },
  "Subscription not found": {
    sv: "Prenumerationen hittades inte",
    fi: "Tilausta ei löytynyt",
  },
  "This subscription plan may have been deleted or the link is out of date.": {
    sv: "Prenumerationsplanen kan ha tagits bort eller så är länken gammal.",
    fi: "Tilaussuunnitelma on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Cannot delete: {count} payment references this subscription.": {
    sv: "Går inte att ta bort: {count} betalning refererar till den här prenumerationen.",
    fi: "Ei voi poistaa: {count} maksu viittaa tähän tilaukseen.",
  },
  "Cannot delete: {count} payments reference this subscription.": {
    sv: "Går inte att ta bort: {count} betalningar refererar till den här prenumerationen.",
    fi: "Ei voi poistaa: {count} maksua viittaa tähän tilaukseen.",
  },
  "This subscription is referenced by {count} payment. Reassign or remove them before deleting it.":
    {
      sv: "Den här prenumerationen används av {count} betalning. Flytta eller ta bort betalningen innan du tar bort prenumerationen.",
      fi: "Tähän tilaukseen viittaa {count} maksu. Siirrä tai poista maksu ennen tilauksen poistamista.",
    },
  "This subscription is referenced by {count} payments. Reassign or remove them before deleting it.":
    {
      sv: "Den här prenumerationen används av {count} betalningar. Flytta eller ta bort betalningarna innan du tar bort prenumerationen.",
      fi: "Tähän tilaukseen viittaa {count} maksua. Siirrä tai poista maksut ennen tilauksen poistamista.",
    },
  "{count} payment recorded": {
    sv: "{count} betalning registrerad",
    fi: "{count} maksu kirjattu",
  },
  "{count} payments recorded": {
    sv: "{count} betalningar registrerade",
    fi: "{count} maksua kirjattu",
  },
  "Payments recorded": {
    sv: "Registrerade betalningar",
    fi: "Kirjatut maksut",
  },
  "You have view access only. Ask a staff member with subscription change permission to edit this plan.":
    {
      sv: "Du har bara läsbehörighet. Be någon med behörighet att ändra prenumerationer att redigera den här planen.",
      fi: "Sinulla on vain lukuoikeus. Pyydä tilausten muokkausoikeuden omaavaa henkilökunnan jäsentä muokkaamaan tätä tilaussuunnitelmaa.",
    },
  "You have view access to this plan.": {
    sv: "Du har läsbehörighet till den här planen.",
    fi: "Sinulla on lukuoikeus tähän tilaussuunnitelmaan.",
  },
  "Subscription name is required.": {
    sv: "Prenumerationens namn krävs.",
    fi: "Tilauksen nimi on pakollinen.",
  },
  "Enter a valid non-negative price.": {
    sv: "Ange ett giltigt pris som inte är negativt.",
    fi: "Anna kelvollinen ei-negatiivinen hinta.",
  },
  "Price must be 100000 EUR or less.": {
    sv: "Priset får vara högst 100000 EUR.",
    fi: "Hinta saa olla enintään 100000 EUR.",
  },
  "Renewal period must be a whole number between 1 and 100.": {
    sv: "Förnyelseperioden måste vara ett heltal mellan 1 och 100.",
    fi: "Uusiutumiskauden on oltava kokonaisluku välillä 1 ja 100.",
  },
  "Price (EUR)": {
    sv: "Pris (EUR)",
    fi: "Hinta (EUR)",
  },
  "e.g. Årsmedlemskap 2026": {
    sv: "t.ex. Årsmedlemskap 2026",
    fi: "esim. Vuosijäsenyys 2026",
  },
  "Shown on member signup and renewal pages.": {
    sv: "Visas på sidorna för medlemsregistrering och förnyelse.",
    fi: "Näytetään jäsenen liittymis- ja uusiutumissivuilla.",
  },
  "Stored in cents to avoid rounding drift.": {
    sv: "Sparas i cent för att undvika avrundningsfel.",
    fi: "Tallennetaan sentteinä pyöristysvirheiden välttämiseksi.",
  },
  "Expires (uncheck for lifetime plans)": {
    sv: "Går ut (avmarkera för livstidsplaner)",
    fi: "Vanhenee (poista valinta, jos suunnitelma on elinikäinen)",
  },
  "Unchecked plans never expire and do not ask for a renewal period.": {
    sv: "Avmarkerade planer går aldrig ut och kräver ingen förnyelseperiod.",
    fi: "Valitsemattomat suunnitelmat eivät vanhene eikä uusiutumiskautta tarvita.",
  },
  "Renewal period": {
    sv: "Förnyelseperiod",
    fi: "Uusiutumiskausi",
  },
  "A whole number between 1 and 100.": {
    sv: "Ett heltal mellan 1 och 100.",
    fi: "Kokonaisluku välillä 1 ja 100.",
  },
  "Renews every": {
    sv: "Förnyas varje",
    fi: "Uusiutuu joka",
  },
  "year(s)": {
    sv: "år",
    fi: "vuosi",
  },
  "month(s)": {
    sv: "månad",
    fi: "kuukausi",
  },
  "day(s)": {
    sv: "dag",
    fi: "päivä",
  },
  "All subscriptions": {
    sv: "Alla prenumerationer",
    fi: "Kaikki tilaukset",
  },
  Expiry: {
    sv: "Utgång",
    fi: "Voimassaolo",
  },
  Price: {
    sv: "Pris",
    fi: "Hinta",
  },
  Plan: {
    sv: "Plan",
    fi: "Tilaus",
  },
  Renewal: {
    sv: "Förnyelse",
    fi: "Uusiutuminen",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
