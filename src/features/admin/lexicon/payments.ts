import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "Record and manage paid membership subscriptions for voting eligibility.": {
    sv: "Registrera och hantera betalda medlemsprenumerationer för röstberättigande.",
    fi: "Kirjaa ja hallinnoi maksettuja jäsenyystilauksia äänioikeutta varten.",
  },
  "Record a paid membership subscription for voting eligibility.": {
    sv: "Registrera en betald medlemsprenumeration för röstberättigande.",
    fi: "Kirjaa maksettu jäsenyystilaus äänioikeutta varten.",
  },
  "Record a payment to grant membership voting eligibility.": {
    sv: "Registrera en betalning för att bevilja röstberättigande.",
    fi: "Kirjaa maksu myöntääksesi äänioikeuden.",
  },
  "You do not have permission to view subscription payments.": {
    sv: "Du har inte behörighet att visa prenumerationsbetalningar.",
    fi: "Sinulla ei ole oikeutta tarkastella tilausten maksuja.",
  },
  "You do not have permission to record subscription payments.": {
    sv: "Du har inte behörighet att registrera prenumerationsbetalningar.",
    fi: "Sinulla ei ole oikeutta kirjata tilausten maksuja.",
  },
  "You have view access only. Ask a staff member with payment change permission to edit this payment.":
    {
      sv: "Du har bara läsbehörighet. Be någon med behörighet att ändra betalningar att redigera den här betalningen.",
      fi: "Sinulla on vain lukuoikeus. Pyydä maksujen muokkausoikeuden omaavaa henkilökunnan jäsentä muokkaamaan tätä maksua.",
    },
  "You have view access to this payment.": {
    sv: "Du har läsbehörighet till den här betalningen.",
    fi: "Sinulla on lukuoikeus tähän maksuun.",
  },
  "Search member or subscription": {
    sv: "Sök medlem eller prenumeration",
    fi: "Hae jäsentä tai tilausta",
  },
  "Open a payment to edit its paid date, expiry, and amount.": {
    sv: "Öppna en betalning för att redigera betaldatum, utgång och belopp.",
    fi: "Avaa maksu muokataksesi maksupäivää, vanhenemispäivää ja summaa.",
  },
  "No payments match these filters": {
    sv: "Inga betalningar matchar dessa filter",
    fi: "Yksikään maksu ei vastaa suodattimia",
  },
  "No subscription payments yet": {
    sv: "Inga prenumerationsbetalningar ännu",
    fi: "Ei tilausten maksuja vielä",
  },
  "Not recorded": {
    sv: "Inte registrerat",
    fi: "Ei kirjattu",
  },
  "Payment not found": {
    sv: "Betalningen hittades inte",
    fi: "Maksua ei löytynyt",
  },
  "This payment may have been deleted or the link is out of date.": {
    sv: "Betalningen kan ha tagits bort eller så är länken gammal.",
    fi: "Maksu on saatettu poistaa tai linkki on vanhentunut.",
  },
  "The payment could not be found.": {
    sv: "Betalningen kunde inte hittas.",
    fi: "Maksua ei löytynyt.",
  },
  "Payment saved.": {
    sv: "Betalningen sparades.",
    fi: "Maksu tallennettu.",
  },
  "Could not save the payment.": {
    sv: "Det gick inte att spara betalningen.",
    fi: "Maksun tallentaminen epäonnistui.",
  },
  "Could not delete the payment.": {
    sv: "Det gick inte att ta bort betalningen.",
    fi: "Maksun poistaminen epäonnistui.",
  },
  "Could not record the payment.": {
    sv: "Det gick inte att registrera betalningen.",
    fi: "Maksun kirjaaminen epäonnistui.",
  },
  "Select a member and a subscription plan before recording a payment.": {
    sv: "Välj en medlem och en prenumerationsplan innan du registrerar en betalning.",
    fi: "Valitse jäsen ja tilaussuunnitelma ennen maksun kirjaamista.",
  },
  "Choose the date the payment was made.": {
    sv: "Välj datumet då betalningen gjordes.",
    fi: "Valitse päivä, jolloin maksu suoritettiin.",
  },
  "Set an expiry date, or tick the lifetime checkbox for a non-expiring payment.": {
    sv: "Ange ett utgångsdatum eller markera livstidsrutan för en betalning som inte löper ut.",
    fi: "Aseta vanhenemispäivä tai valitse elinikäinen maksu, jos maksu ei vanhene.",
  },
  "Enter a valid non-negative amount.": {
    sv: "Ange ett giltigt belopp som inte är negativt.",
    fi: "Anna kelvollinen ei-negatiivinen summa.",
  },
  "Amount is too large.": {
    sv: "Beloppet är för stort.",
    fi: "Summa on liian suuri.",
  },
  "Member, plan, paid date, expiry, and amount.": {
    sv: "Medlem, plan, betaldatum, utgång och belopp.",
    fi: "Jäsen, tilaus, maksupäivä, vanhenemispäivä ja summa.",
  },
  "Paid date, expiry, and amount. The member and plan stay fixed once recorded.": {
    sv: "Betaldatum, utgång och belopp. Medlemmen och planen är fasta när betalningen har registrerats.",
    fi: "Maksupäivä, vanhenemispäivä ja summa. Jäsen ja tilaus pysyvät muuttumattomina kirjaamisen jälkeen.",
  },
  "Deleting a payment removes it from voting eligibility records.": {
    sv: "När en betalning tas bort försvinner den från underlaget för röstberättigande.",
    fi: "Maksun poistaminen poistaa sen äänioikeuden kirjauksista.",
  },
  "Delete payment": {
    sv: "Ta bort betalning",
    fi: "Poista maksu",
  },
  "Permanently delete this payment?": {
    sv: "Ta bort den här betalningen permanent?",
    fi: "Poistetaanko tämä maksu pysyvästi?",
  },
  "Save payment": {
    sv: "Spara betalning",
    fi: "Tallenna maksu",
  },
  Subscription: {
    sv: "Prenumeration",
    fi: "Tilaus",
  },
  Paid: {
    sv: "Betald",
    fi: "Maksettu",
  },
  Expires: {
    sv: "Går ut",
    fi: "Vanhenee",
  },
  Expired: {
    sv: "Utgången",
    fi: "Vanhentunut",
  },
  Payments: {
    sv: "Betalningar",
    fi: "Maksut",
  },
  payments: {
    sv: "betalningar",
    fi: "maksua",
  },
  "{count} payment": {
    sv: "{count} betalning",
    fi: "{count} maksu",
  },
  "{count} payments": {
    sv: "{count} betalningar",
    fi: "{count} maksua",
  },
  "Date paid": {
    sv: "Betaldatum",
    fi: "Maksupäivä",
  },
  "Date expires": {
    sv: "Utgångsdatum",
    fi: "Vanhenemispäivä",
  },
  "Amount paid": {
    sv: "Betalt belopp",
    fi: "Maksettu summa",
  },
  "Amount paid (EUR)": {
    sv: "Betalt belopp (EUR)",
    fi: "Maksettu summa (EUR)",
  },
  "Select member...": {
    sv: "Välj medlem...",
    fi: "Valitse jäsen...",
  },
  "Select plan...": {
    sv: "Välj plan...",
    fi: "Valitse tilaus...",
  },
  Optional: {
    sv: "Valfritt",
    fi: "Valinnainen",
  },
  "Non-expiring / lifetime payment": {
    sv: "Livstidsbetalning utan utgång",
    fi: "Elinikäinen maksu",
  },
  "Lifetime payments never expire and are always counted as active.": {
    sv: "Livstidsbetalningar löper aldrig ut och räknas alltid som aktiva.",
    fi: "Elinikäiset maksut eivät vanhene ja ne lasketaan aina voimassa oleviksi.",
  },
  "All payments": {
    sv: "Alla betalningar",
    fi: "Kaikki maksut",
  },
  "Expiry date": {
    sv: "Utgångsdatum",
    fi: "Voimassaolon päättymispäivä",
  },
  Lifetime: {
    sv: "Livstid",
    fi: "Elinikäinen",
  },
  "Recalculate expiry from plan": {
    sv: "Beräkna utgångsdatum på nytt från planen",
    fi: "Laske vanhenemispäivä uudelleen suunnitelmasta",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
