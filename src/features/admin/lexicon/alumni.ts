import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "You do not have permission to view the alumni mailing list.": {
    sv: "Du har inte behörighet att se sändlistan för alumner.",
    fi: "Sinulla ei ole oikeutta tarkastella alumnien postituslistaa.",
  },
  "Manage the alumni mailing list and review signup and update submissions.": {
    sv: "Hantera sändlistan för alumner och granska anmälningar och uppdateringar.",
    fi: "Hallitse alumnien postituslistaa ja tarkista ilmoittautumiset ja päivitykset.",
  },
  "Search email address": {
    sv: "Sök e-postadress",
    fi: "Hae sähköpostiosoitetta",
  },
  "{count} address": {
    sv: "{count} adress",
    fi: "{count} osoite",
  },
  "{count} addresses": {
    sv: "{count} adresser",
    fi: "{count} osoitetta",
  },
  "These addresses receive alumni notification emails.": {
    sv: "Dessa adresser får e-postmeddelanden om alumner.",
    fi: "Nämä osoitteet saavat alumnitiedotteet sähköpostitse.",
  },
  "The address is stored in lowercase.": {
    sv: "Adressen sparas med små bokstäver.",
    fi: "Osoite tallennetaan pienillä kirjaimilla.",
  },
  "No addresses match this search": {
    sv: "Inga adresser matchar sökningen",
    fi: "Yksikään osoite ei vastaa hakua",
  },
  "No alumni recipients yet": {
    sv: "Inga mottagare i sändlistan ännu",
    fi: "Postituslistalla ei ole vielä vastaanottajia",
  },
  "Try a different email address.": {
    sv: "Prova en annan e-postadress.",
    fi: "Kokeile toista sähköpostiosoitetta.",
  },
  "Add the addresses that should receive alumni notifications.": {
    sv: "Lägg till adresserna som ska få meddelanden om alumner.",
    fi: "Lisää osoitteet, jotka saavat alumnitiedotteet.",
  },
  addresses: {
    sv: "adresser",
    fi: "osoitetta",
  },
  "Alumni address added.": {
    sv: "Alumnadressen tillagd.",
    fi: "Alumniosoite lisätty.",
  },
  "Could not add the alumni address.": {
    sv: "Det gick inte att lägga till alumnadressen.",
    fi: "Alumniosoitteen lisääminen epäonnistui.",
  },
  "The alumni address could not be found.": {
    sv: "Alumnadressen hittades inte.",
    fi: "Alumniosoitetta ei löytynyt.",
  },
  'Address "{email}" removed.': {
    sv: 'Adressen "{email}" togs bort.',
    fi: 'Osoite "{email}" poistettiin.',
  },
  "Could not remove the alumni address.": {
    sv: "Det gick inte att ta bort alumnadressen.",
    fi: "Alumniosoitteen poistaminen epäonnistui.",
  },
  Submissions: {
    sv: "Inlämningar",
    fi: "Vastaukset",
  },
  "Alumni sections": {
    sv: "Alumnavsnitt",
    fi: "Alumni-osiot",
  },
  "You do not have permission to view alumni submissions.": {
    sv: "Du har inte behörighet att se alumninlämningar.",
    fi: "Sinulla ei ole oikeutta tarkastella alumnivastauksia.",
  },
  "Review alumni signup and update submissions and track their sheet sync.": {
    sv: "Granska anmälningar och uppdateringar från alumner och följ synkroniseringen med kalkylbladet.",
    fi: "Tarkista alumnien ilmoittautumiset ja päivitykset sekä seuraa niiden synkronointia taulukkoon.",
  },
  "Search name, email, operation, or details": {
    sv: "Sök namn, e-post, åtgärd eller uppgifter",
    fi: "Hae nimellä, sähköpostilla, toimenpiteellä tai tiedoilla",
  },
  "{count} submission": {
    sv: "{count} inlämning",
    fi: "{count} vastaus",
  },
  "{count} submissions": {
    sv: "{count} inlämningar",
    fi: "{count} vastausta",
  },
  "Sync state": {
    sv: "Synkroniseringsstatus",
    fi: "Synkronointitila",
  },
  "Sync state: {state}": {
    sv: "Synkroniseringsstatus: {state}",
    fi: "Synkronointitila: {state}",
  },
  "All sync states": {
    sv: "Alla synkroniseringsstatusar",
    fi: "Kaikki synkronointitilat",
  },
  "Pending sync": {
    sv: "Väntar på synkronisering",
    fi: "Odottaa synkronointia",
  },
  "Open a submission to review its details and mark it as synced.": {
    sv: "Öppna en inlämning för att granska dess detaljer och markera den som synkroniserad.",
    fi: "Avaa vastaus tarkistaaksesi sen tiedot ja merkitse se synkronoiduksi.",
  },
  "No submissions match these filters": {
    sv: "Inga inlämningar matchar dessa filter",
    fi: "Yksikään vastaus ei vastaa suodattimia",
  },
  "No alumni submissions yet": {
    sv: "Inga inlämningar från alumner ännu",
    fi: "Ei vielä alumnivastauksia",
  },
  "Submissions appear here when someone fills in the alumni form.": {
    sv: "Inlämningar visas här när någon fyller i alumnformuläret.",
    fi: "Vastaukset näkyvät täällä, kun joku täyttää alumnilomakkeen.",
  },
  "Sync status": {
    sv: "Synkroniseringsstatus",
    fi: "Synkronointitila",
  },
  submissions: {
    sv: "inlämningar",
    fi: "vastausta",
  },
  "Submission not found": {
    sv: "Inlämningen hittades inte",
    fi: "Vastausta ei löytynyt",
  },
  "This submission may have been removed or the link is out of date.": {
    sv: "Inlämningen kan ha tagits bort eller så är länken gammal.",
    fi: "Vastaus on saatettu poistaa tai linkki on vanhentunut.",
  },
  "The submission could not be found.": {
    sv: "Inlämningen hittades inte.",
    fi: "Vastausta ei löytynyt.",
  },
  "Submission marked synced.": {
    sv: "Inlämningen markerad som synkroniserad.",
    fi: "Vastaus merkitty synkronoiduksi.",
  },
  "Could not mark the submission synced.": {
    sv: "Det gick inte att markera inlämningen som synkroniserad.",
    fi: "Vastauksen merkitseminen synkronoiduksi epäonnistui.",
  },
  "submitted {date}": {
    sv: "inskickad {date}",
    fi: "lähetetty {date}",
  },
  "Marking...": {
    sv: "Markerar...",
    fi: "Merkitään...",
  },
  "Mark synced": {
    sv: "Markera som synkroniserad",
    fi: "Merkitse synkronoiduksi",
  },
  "Contact, operation, and sheet sync status.": {
    sv: "Kontakt, åtgärd och status för kalkylbladssynkronisering.",
    fi: "Yhteystiedot, toimenpide ja taulukkosynkronoinnin tila.",
  },
  "Graduation year": {
    sv: "Inskrivningsår",
    fi: "Aloitusvuosi",
  },
  "Not provided": {
    sv: "Inte angivet",
    fi: "Ei ilmoitettu",
  },
  "Synced at": {
    sv: "Synkroniserad",
    fi: "Synkronoitu",
  },
  "Not synced": {
    sv: "Inte synkroniserad",
    fi: "Ei synkronoitu",
  },
  "Sheet reference": {
    sv: "Kalkylbladsreferens",
    fi: "Taulukkoviite",
  },
  "Fields collected in the alumni form.": {
    sv: "Fält som samlas in i alumnformuläret.",
    fi: "Alumnilomakkeessa kerätyt kentät.",
  },
  "No extra fields were submitted.": {
    sv: "Inga extra fält skickades in.",
    fi: "Ylimääräisiä kenttiä ei lähetetty.",
  },
  "Do not know": {
    sv: "Vet inte",
    fi: "En tiedä",
  },
  Phone: {
    sv: "Telefon",
    fi: "Puhelin",
  },
  "Postal code": {
    sv: "Postnummer",
    fi: "Postinumero",
  },
  City: {
    sv: "Stad",
    fi: "Kaupunki",
  },
  Country: {
    sv: "Land",
    fi: "Maa",
  },
  "Year of admission": {
    sv: "Inskrivningsår",
    fi: "Aloitusvuosi",
  },
  Employer: {
    sv: "Arbetsgivare",
    fi: "Työnantaja",
  },
  "Work title": {
    sv: "Arbetsuppgift",
    fi: "Työnimike",
  },
  "TFiF membership": {
    sv: "TFiF-medlemskap",
    fi: "TFiF-jäsenyys",
  },
  "Alumni newsletter": {
    sv: "Alumnnyhetsbrev",
    fi: "Alumnitiedote",
  },
  "All submissions": {
    sv: "Alla inlämningar",
    fi: "Kaikki vastaukset",
  },
  "Add address": {
    sv: "Lägg till adress",
    fi: "Lisää osoite",
  },
  Operation: {
    sv: "Åtgärd",
    fi: "Toimenpide",
  },
  Synced: {
    sv: "Synkroniserat",
    fi: "Synkronoitu",
  },
  "Mark as synced": {
    sv: "Markera som synkroniserad",
    fi: "Merkitse synkronoiduksi",
  },
  "Could not enqueue Google Sheets sync retry.": {
    sv: "Det gick inte att köa omförsök för Google Sheets-synkroniseringen.",
    fi: "Google Sheets -synkronoinnin uudelleenyritystä ei voitu asettaa jonoon.",
  },
  "Google Sheets sync retry queued.": {
    sv: "Omförsök för Google Sheets-synkronisering har lagts i kö.",
    fi: "Google Sheets -synkronoinnin uudelleenyritys asetettu jonoon.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
