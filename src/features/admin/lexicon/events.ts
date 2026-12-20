import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "You do not have permission to view events.": {
    sv: "Du har inte behörighet att visa evenemang.",
    fi: "Sinulla ei ole oikeutta tarkastella tapahtumia.",
  },
  "You do not have permission to view this event.": {
    sv: "Du har inte behörighet att visa det här evenemanget.",
    fi: "Sinulla ei ole oikeutta tarkastella tätä tapahtumaa.",
  },
  "You do not have permission to create events.": {
    sv: "Du har inte behörighet att skapa evenemang.",
    fi: "Sinulla ei ole oikeutta luoda tapahtumia.",
  },
  "Publish events, shape the registration form, and follow capacity and billing.": {
    sv: "Publicera evenemang, utforma anmälningsformuläret och följ kapacitet och fakturering.",
    fi: "Julkaise tapahtumia, muokkaa ilmoittautumislomaketta ja seuraa kapasiteettia ja laskutusta.",
  },
  "Search event title or slug": {
    sv: "Sök evenemangstitel eller slug",
    fi: "Hae tapahtuman otsikolla tai tunnisteella",
  },
  "Registration: {status}": {
    sv: "Anmälan: {status}",
    fi: "Ilmoittautuminen: {status}",
  },
  "Sign-up open": {
    sv: "Anmälan öppen",
    fi: "Ilmoittautuminen auki",
  },
  "Sign-up off": {
    sv: "Anmälan stängd",
    fi: "Ilmoittautuminen suljettu",
  },
  "Starts after": {
    sv: "Börjar efter",
    fi: "Alkaa aikaisintaan",
  },
  "Starts before": {
    sv: "Börjar före",
    fi: "Alkaa viimeistään",
  },
  "Starts after: {date}": {
    sv: "Börjar efter: {date}",
    fi: "Alkaa aikaisintaan: {date}",
  },
  "Starts before: {date}": {
    sv: "Börjar före: {date}",
    fi: "Alkaa viimeistään: {date}",
  },
  "{count} event published.": {
    sv: "{count} evenemang publicerades.",
    fi: "{count} tapahtuma julkaistiin.",
  },
  "{count} events published.": {
    sv: "{count} evenemang publicerades.",
    fi: "{count} tapahtumaa julkaistiin.",
  },
  "{count} event unpublished.": {
    sv: "{count} evenemang avpublicerades.",
    fi: "{count} tapahtuman julkaisu peruttiin.",
  },
  "{count} events unpublished.": {
    sv: "{count} evenemang avpublicerades.",
    fi: "{count} tapahtuman julkaisut peruttiin.",
  },
  "Could not update the selected events.": {
    sv: "Det gick inte att uppdatera de valda evenemangen.",
    fi: "Valittujen tapahtumien päivittäminen epäonnistui.",
  },
  "{count} event": {
    sv: "{count} evenemang",
    fi: "{count} tapahtuma",
  },
  "{count} events": {
    sv: "{count} evenemang",
    fi: "{count} tapahtumaa",
  },
  Any: {
    sv: "Alla",
    fi: "Kaikki",
  },
  "{count} selected": {
    sv: "{count} valda",
    fi: "{count} valittua",
  },
  "Clear selection": {
    sv: "Rensa val",
    fi: "Tyhjennä valinnat",
  },
  "Open an event to edit its details, registration fields, and attendees.": {
    sv: "Öppna ett evenemang för att redigera dess uppgifter, anmälningsfält och anmälda.",
    fi: "Avaa tapahtuma muokataksesi sen tietoja, ilmoittautumiskenttiä ja ilmoittautuneita.",
  },
  "Select all events on this page": {
    sv: "Välj alla evenemang på den här sidan",
    fi: "Valitse kaikki tämän sivun tapahtumat",
  },
  "Select page": {
    sv: "Välj sida",
    fi: "Valitse sivu",
  },
  "No events match these filters": {
    sv: "Inga evenemang matchar dessa filter",
    fi: "Yksikään tapahtuma ei vastaa suodattimia",
  },
  "No events yet": {
    sv: "Inga evenemang ännu",
    fi: "Ei tapahtumia vielä",
  },
  "Create the first event to open registration and publish it on the public site.": {
    sv: "Skapa det första evenemanget för att öppna anmälan och publicera det på den publika webbplatsen.",
    fi: "Luo ensimmäinen tapahtuma avataksesi ilmoittautumisen ja julkaise se julkisella sivustolla.",
  },
  Select: {
    sv: "Välj",
    fi: "Valitse",
  },
  "Select {title}": {
    sv: "Välj {title}",
    fi: "Valitse {title}",
  },
  "Export billing references for {title}": {
    sv: "Exportera faktureringsreferenser för {title}",
    fi: "Vie laskutusviitteet kohteelle {title}",
  },
  Unlimited: {
    sv: "Obegränsat",
    fi: "Rajoittamaton",
  },
  events: {
    sv: "evenemang",
    fi: "tapahtumaa",
  },
  "Could not create the event. Check that the slug is unique and review the required fields.": {
    sv: "Det gick inte att skapa evenemanget. Kontrollera att sluggen är unik och granska de obligatoriska fälten.",
    fi: "Tapahtuman luominen epäonnistui. Varmista, että tunniste on yksilöllinen, ja tarkista pakolliset kentät.",
  },
  "Create the event first, then shape registration, translations, and presentation on the event page.":
    {
      sv: "Skapa evenemanget först och utforma sedan anmälan, översättningar och utseende på evenemangssidan.",
      fi: "Luo tapahtuma ensin ja muokkaa sitten ilmoittautumista, käännöksiä ja esitystapaa tapahtumasivulla.",
    },
  "Name, schedule, capacity, and the public description.": {
    sv: "Namn, tidpunkter, kapacitet och den publika beskrivningen.",
    fi: "Nimi, aikataulu, kapasiteetti ja julkinen kuvaus.",
  },
  "Create event": {
    sv: "Skapa evenemang",
    fi: "Luo tapahtuma",
  },
  "Lowercase letters, digits, and hyphens.": {
    sv: "Små bokstäver, siffror och bindestreck.",
    fi: "Pienet kirjaimet, numerot ja yhdysviivat.",
  },
  "0 means no capacity limit.": {
    sv: "0 betyder ingen kapacitetsgräns.",
    fi: "0 tarkoittaa, ettei kapasiteettirajaa ole.",
  },
  "Swedish description. English and Finnish translations can be added on the event page.": {
    sv: "Svensk beskrivning. Engelska och finska översättningar kan läggas till på evenemangssidan.",
    fi: "Ruotsinkielinen kuvaus. Englannin- ja suomenkieliset käännökset voi lisätä tapahtumasivulla.",
  },
  "Årsfest 2027": {
    sv: "Årsfest 2027",
    fi: "Årsfest 2027",
  },
  "Allow self-service cancelling": {
    sv: "Tillåt egen avbokning",
    fi: "Salli oma peruutus",
  },
  "Leave unchecked to save the event as a draft and publish it from the event page.": {
    sv: "Låt rutan vara omarkerad för att spara evenemanget som utkast och publicera det från evenemangssidan.",
    fi: "Jätä valitsematta, niin tapahtuma tallentuu luonnoksena ja voit julkaista sen tapahtumasivulta.",
  },
  "The event is saved as a draft until someone with publish permission publishes it.": {
    sv: "Evenemanget sparas som utkast tills någon med publiceringsbehörighet publicerar det.",
    fi: "Tapahtuma tallentuu luonnoksena, kunnes julkaisuoikeuden omaava henkilö julkaisee sen.",
  },
  "Could not upload the image to storage.": {
    sv: "Det gick inte att ladda upp bilden till lagringen.",
    fi: "Kuvan lataaminen tallennustilaan epäonnistui.",
  },
  "Could not upload image.": {
    sv: "Det gick inte att ladda upp bilden.",
    fi: "Kuvan lataaminen epäonnistui.",
  },
  "Event not found.": {
    sv: "Evenemanget hittades inte.",
    fi: "Tapahtumaa ei löytynyt.",
  },
  "Could not delete the event.": {
    sv: "Det gick inte att ta bort evenemanget.",
    fi: "Tapahtuman poistaminen epäonnistui.",
  },
  "The event could not be saved.": {
    sv: "Evenemanget kunde inte sparas.",
    fi: "Tapahtuman tallentaminen epäonnistui.",
  },
  "The event could not be saved. Check the required fields.": {
    sv: "Evenemanget kunde inte sparas. Kontrollera de obligatoriska fälten.",
    fi: "Tapahtuman tallentaminen epäonnistui. Tarkista pakolliset kentät.",
  },
  "Untitled event": {
    sv: "Namnlöst evenemang",
    fi: "Nimetön tapahtuma",
  },
  "/{slug} · Edit the event, its registration window, and the public page.": {
    sv: "/{slug} · Redigera evenemanget, dess anmälningsperiod och den publika sidan.",
    fi: "/{slug} · Muokkaa tapahtumaa, sen ilmoittautumisaikaa ja julkista sivua.",
  },
  "/{slug} · Manage registrations for this event.": {
    sv: "/{slug} · Hantera anmälningarna till det här evenemanget.",
    fi: "/{slug} · Hallitse tämän tapahtuman ilmoittautumisia.",
  },
  "/{slug} · Manage custom registration questions.": {
    sv: "/{slug} · Hantera egna anmälningsfrågor.",
    fi: "/{slug} · Hallitse mukautettuja ilmoittautumiskysymyksiä.",
  },
  "You have view access only.": {
    sv: "Du har endast läsbehörighet.",
    fi: "Sinulla on vain lukuoikeus.",
  },
  "You have view access only. Ask a staff member with event change permission to edit this event.":
    {
      sv: "Du har bara läsbehörighet. Be någon med behörighet att ändra evenemang att redigera det här evenemanget.",
      fi: "Sinulla on vain lukuoikeus. Pyydä tapahtuman muokkausoikeuden omaavaa henkilökunnan jäsentä muokkaamaan tätä tapahtumaa.",
    },
  "Event sections": {
    sv: "Evenemangsavsnitt",
    fi: "Tapahtumaosiot",
  },
  "Save event": {
    sv: "Spara evenemang",
    fi: "Tallenna tapahtuma",
  },
  "The public name, URL, and description.": {
    sv: "Det publika namnet, URL:en och beskrivningen.",
    fi: "Julkinen nimi, URL-osoite ja kuvaus.",
  },
  "Description ({language})": {
    sv: "Beskrivning ({language})",
    fi: "Kuvaus ({language})",
  },
  Schedule: {
    sv: "Schema",
    fi: "Aikataulu",
  },
  "When the event happens and when it becomes visible.": {
    sv: "När evenemanget äger rum och när det blir synligt.",
    fi: "Milloin tapahtuma järjestetään ja milloin se tulee näkyviin.",
  },
  "Visible on the public site": {
    sv: "Synligt på den publika webbplatsen",
    fi: "Näkyy julkisella sivustolla",
  },
  "Leave unchecked for a draft. Set a time to schedule publication.": {
    sv: "Låt rutan vara omarkerad för ett utkast. Ange en tid för att schemalägga publiceringen.",
    fi: "Jätä valitsematta luonnosta varten. Aseta aika ajastaaksesi julkaisun.",
  },
  "Publish at": {
    sv: "Publiceringstid",
    fi: "Julkaisuaika",
  },
  "Empty means immediately on save.": {
    sv: "Tomt betyder direkt när du sparar.",
    fi: "Tyhjä tarkoittaa heti tallennuksen yhteydessä.",
  },
  "Capacity, sign-up windows, cancelling, and participant options.": {
    sv: "Kapacitet, anmälningsperioder, avbokning och deltagaralternativ.",
    fi: "Kapasiteetti, ilmoittautumisjaksot, peruuttaminen ja osallistujavalinnat.",
  },
  "Registration enabled": {
    sv: "Anmälan aktiverad",
    fi: "Ilmoittautuminen käytössä",
  },
  "Show the sign-up form on the public page.": {
    sv: "Visa anmälningsformuläret på den publika sidan.",
    fi: "Näytä ilmoittautumislomake julkisella sivulla.",
  },
  "Require registration terms": {
    sv: "Kräv anmälningsvillkor",
    fi: "Vaadi ilmoittautumisehdot",
  },
  "Participants must accept the event registration terms.": {
    sv: "Deltagarna måste godkänna evenemangets anmälningsvillkor.",
    fi: "Osallistujien on hyväksyttävä tapahtuman ilmoittautumisehdot.",
  },
  "Members only content": {
    sv: "Innehåll endast för medlemmar",
    fi: "Sisältö vain jäsenille",
  },
  "Require a signed-in member to view the event page.": {
    sv: "Kräv att en medlem är inloggad för att se evenemangssidan.",
    fi: "Vain kirjautunut jäsen voi katsoa tapahtumasivua.",
  },
  "Allow avec": {
    sv: "Tillåt avec",
    fi: "Salli avec",
  },
  "Participants may bring one accompanying guest.": {
    sv: "Deltagarna får ta med en avec.",
    fi: "Osallistujat voivat tuoda yhden seuralaisen.",
  },
  "Self-service cancelling": {
    sv: "Egen avbokning",
    fi: "Oma peruutus",
  },
  "Participants can cancel their own registration.": {
    sv: "Deltagarna kan avboka sin egen anmälan.",
    fi: "Osallistujat voivat perua oman ilmoittautumisensa.",
  },
  "0 means unlimited.": {
    sv: "0 betyder obegränsat.",
    fi: "0 tarkoittaa rajoittamatonta.",
  },
  "Sign-up opens (members)": {
    sv: "Anmälan öppnar (medlemmar)",
    fi: "Ilmoittautuminen avautuu (jäsenet)",
  },
  "Sign-up opens (others)": {
    sv: "Anmälan öppnar (övriga)",
    fi: "Ilmoittautuminen avautuu (muut)",
  },
  "Sign-up closes": {
    sv: "Anmälan stänger",
    fi: "Ilmoittautuminen sulkeutuu",
  },
  "Cancelling closes": {
    sv: "Avbokning stänger",
    fi: "Peruutus sulkeutuu",
  },
  "Empty follows the sign-up deadline.": {
    sv: "Tomt följer anmälningstiden.",
    fi: "Tyhjä noudattaa ilmoittautumisen määräaikaa.",
  },
  Passcode: {
    sv: "Åtkomstkod",
    fi: "Käyttökoodi",
  },
  "Optional public-page password.": {
    sv: "Valfritt lösenord för den publika sidan.",
    fi: "Valinnainen salasana julkiselle sivulle.",
  },
  "Captcha on sign-up": {
    sv: "Captcha vid anmälan",
    fi: "Captcha ilmoittautumisessa",
  },
  "Require Turnstile for the registration form.": {
    sv: "Kräv Turnstile för anmälningsformuläret.",
    fi: "Vaadi Turnstile ilmoittautumislomakkeessa.",
  },
  Presentation: {
    sv: "Utseende",
    fi: "Ulkoasu",
  },
  "How the event appears on the public site.": {
    sv: "Hur evenemanget visas på den publika webbplatsen.",
    fi: "Miten tapahtuma näkyy julkisella sivustolla.",
  },
  "Title shine": {
    sv: "Titelglans",
    fi: "Otsikon kiilto",
  },
  "Use the gold shine treatment on event titles.": {
    sv: "Använd guldglanseffekten på evenemangstitlar.",
    fi: "Käytä kultaista kiiltoa tapahtumien otsikoissa.",
  },
  "Event template": {
    sv: "Evenemangsmall",
    fi: "Tapahtumapohja",
  },
  "Optional legacy gala/seasonal presentation shell.": {
    sv: "Valfritt äldre presentationsskal för galor och säsonger.",
    fi: "Valinnainen vanha esitysrunko gaaloihin ja kausitapahtumiin.",
  },
  "Normal event page": {
    sv: "Vanlig evenemangssida",
    fi: "Normaali tapahtumasivu",
  },
  "Redirect link": {
    sv: "Omdirigeringslänk",
    fi: "Uudelleenohjauslinkki",
  },
  "Optional external URL (https://...) that visitors are redirected to instead of the event detail page.":
    {
      sv: "Valfri extern URL (https://...) som besökare omdirigeras till istället för evenemangets detaljsida.",
      fi: "Valinnainen ulkoinen URL (https://...), johon kävijät ohjataan tapahtuman tietosivun sijaan.",
    },
  "Parent event": {
    sv: "Överordnat evenemang",
    fi: "Ylätapahtuma",
  },
  "Only set this for child events.": {
    sv: "Ange bara detta för underevenemang.",
    fi: "Aseta vain alatapahtumille.",
  },
  "Standalone event": {
    sv: "Fristående evenemang",
    fi: "Itsenäinen tapahtuma",
  },
  "Background image key": {
    sv: "Bakgrundsbildens nyckel",
    fi: "Taustakuvan avain",
  },
  "Upload an image or enter a B2 object key (e.g. events/2027/arsfest.jpg).": {
    sv: "Ladda upp en bild eller ange en B2-objektnyckel (t.ex. events/2027/arsfest.jpg).",
    fi: "Lataa kuva tai anna B2-objektin avain (esim. events/2027/arsfest.jpg).",
  },
  "Upload image": {
    sv: "Ladda upp bild",
    fi: "Lataa kuva",
  },
  "Clear image": {
    sv: "Rensa bild",
    fi: "Tyhjennä kuva",
  },
  "Background layout": {
    sv: "Bakgrundslayout",
    fi: "Taustan asettelu",
  },
  "Full background": {
    sv: "Hel bakgrund",
    fi: "Koko tausta",
  },
  "Image on the sides": {
    sv: "Bild vid sidorna",
    fi: "Kuva sivuilla",
  },
  "The event is visible according to its publish time.": {
    sv: "Evenemanget är synligt enligt publiceringstiden.",
    fi: "Tapahtuma näkyy julkaisuajankohdan mukaan.",
  },
  "The event is hidden from visitors.": {
    sv: "Evenemanget är dolt för besökare.",
    fi: "Tapahtuma on piilotettu kävijöiltä.",
  },
  Avec: {
    sv: "Avec",
    fi: "Avec",
  },
  Allowed: {
    sv: "Tillåtet",
    fi: "Sallittu",
  },
  "Not allowed": {
    sv: "Inte tillåtet",
    fi: "Ei sallittu",
  },
  "Public page": {
    sv: "Publik sida",
    fi: "Julkinen sivu",
  },
  "Changes to the slug change the public URL.": {
    sv: "Ändringar av sluggen ändrar den publika URL:en.",
    fi: "Tunnisteen muuttaminen muuttaa julkista URL-osoitetta.",
  },
  "Deleting an event also removes registrations and linked billing records.": {
    sv: "När ett evenemang tas bort försvinner även anmälningar och kopplade faktureringsposter.",
    fi: "Tapahtuman poistaminen poistaa myös ilmoittautumiset ja niihin liittyvät laskutustiedot.",
  },
  "Permanently delete this event and all linked registration records? This cannot be undone.": {
    sv: "Ta bort det här evenemanget permanent och alla kopplade anmälningsposter? Detta kan inte ångras.",
    fi: "Poistetaanko tämä tapahtuma pysyvästi ja kaikki siihen liittyvät ilmoittautumistiedot? Tätä ei voi perua.",
  },
  "All changes saved.": {
    sv: "Alla ändringar sparade.",
    fi: "Kaikki muutokset tallennettu.",
  },
  "Unsaved changes stay on this page until you save.": {
    sv: "Ej sparade ändringar finns kvar på sidan tills du sparar.",
    fi: "Tallentamattomat muutokset pysyvät tällä sivulla, kunnes tallennat.",
  },
  "Back to events": {
    sv: "Tillbaka till evenemang",
    fi: "Takaisin tapahtumiin",
  },
  "That email is already registered for this event.": {
    sv: "Den e-postadressen är redan registrerad för det här evenemanget.",
    fi: "Tällä sähköpostiosoitteella on jo ilmoittauduttu tähän tapahtumaan.",
  },
  "Could not add attendee.": {
    sv: "Det gick inte att lägga till anmäld.",
    fi: "Ilmoittautuneen lisääminen epäonnistui.",
  },
  "Attendee added.": {
    sv: "Anmäld tillagd.",
    fi: "Ilmoittautunut lisätty.",
  },
  "Another attendee on this event already uses that email.": {
    sv: "En annan anmäld i det här evenemanget använder redan den e-postadressen.",
    fi: "Toinen tämän tapahtuman ilmoittautunut käyttää jo samaa sähköpostiosoitetta.",
  },
  "Attendee not found.": {
    sv: "Anmäld hittades inte.",
    fi: "Ilmoittautunutta ei löytynyt.",
  },
  "Attendee updated.": {
    sv: "Anmäld uppdaterad.",
    fi: "Ilmoittautunut päivitetty.",
  },
  "Could not update attendee.": {
    sv: "Det gick inte att uppdatera anmäld.",
    fi: "Ilmoittautuneen päivittäminen epäonnistui.",
  },
  "Could not delete attendee.": {
    sv: "Det gick inte att ta bort anmäld.",
    fi: "Ilmoittautuneen poistaminen epäonnistui.",
  },
  "Attendee removed.": {
    sv: "Anmäld borttagen.",
    fi: "Ilmoittautunut poistettu.",
  },
  "Search attendee": {
    sv: "Sök anmäld",
    fi: "Hae ilmoittautunutta",
  },
  "Search name, email, or number": {
    sv: "Sök namn, e-post eller nummer",
    fi: "Hae nimeä, sähköpostia tai numeroa",
  },
  "{count} attendee": {
    sv: "{count} anmäld",
    fi: "{count} ilmoittautunut",
  },
  "{count} attendees": {
    sv: "{count} anmälda",
    fi: "{count} ilmoittautunutta",
  },
  "Attendees ({count})": {
    sv: "Anmälda ({count})",
    fi: "Ilmoittautuneet ({count})",
  },
  "Attendees ({count} / {max})": {
    sv: "Anmälda ({count} / {max})",
    fi: "Ilmoittautuneet ({count} / {max})",
  },
  "View, add, edit, or remove registrations. Changes sync with the live room seat count.": {
    sv: "Visa, lägg till, redigera eller ta bort anmälningar. Ändringar synkroniseras med rummets aktuella platsantal.",
    fi: "Tarkastele, lisää, muokkaa tai poista ilmoittautumisia. Muutokset synkronoituvat huoneen senhetkisen paikkamäärän kanssa.",
  },
  "Add attendee": {
    sv: "Lägg till anmäld",
    fi: "Lisää ilmoittautunut",
  },
  "New attendee": {
    sv: "Ny anmäld",
    fi: "Uusi ilmoittautunut",
  },
  "First name": {
    sv: "Förnamn",
    fi: "Etunimi",
  },
  "Last name": {
    sv: "Efternamn",
    fi: "Sukunimi",
  },
  "Hide name from the public attendee list": {
    sv: "Dölj namnet i den publika deltagarlistan",
    fi: "Piilota nimi julkisesta ilmoittautuneiden listasta",
  },
  "Adding...": {
    sv: "Lägger till...",
    fi: "Lisätään...",
  },
  "No attendees match this search": {
    sv: "Inga anmälda matchar den här sökningen",
    fi: "Yksikään ilmoittautunut ei vastaa hakua",
  },
  "No attendees yet": {
    sv: "Inga anmälda ännu",
    fi: "Ei ilmoittautuneita vielä",
  },
  "Try a different name, email, or attendee number.": {
    sv: "Prova ett annat namn, en annan e-post eller ett annat anmälningsnummer.",
    fi: "Kokeile toista nimeä, sähköpostia tai ilmoittautumisnumeroa.",
  },
  "Add the first attendee, or share the public event page to open registration.": {
    sv: "Lägg till den första anmälda eller dela evenemangets publika sida för att öppna anmälan.",
    fi: "Lisää ensimmäinen ilmoittautunut tai jaa tapahtuman julkinen sivu avataksesi ilmoittautumisen.",
  },
  Reserve: {
    sv: "Reservplats",
    fi: "Varapaikka",
  },
  attendees: {
    sv: "anmälda",
    fi: "ilmoittautunutta",
  },
  "The registration field could not be found.": {
    sv: "Anmälningsfältet hittades inte.",
    fi: "Ilmoittautumiskenttää ei löytynyt.",
  },
  'Field "{label}" saved.': {
    sv: 'Fältet "{label}" sparades.',
    fi: 'Kenttä "{label}" tallennettiin.',
  },
  'Field "{label}" added.': {
    sv: 'Fältet "{label}" lades till.',
    fi: 'Kenttä "{label}" lisättiin.',
  },
  "Could not save the registration field.": {
    sv: "Det gick inte att spara anmälningsfältet.",
    fi: "Ilmoittautumiskentän tallentaminen epäonnistui.",
  },
  "Could not add the registration field.": {
    sv: "Det gick inte att lägga till anmälningsfältet.",
    fi: "Ilmoittautumiskentän lisääminen epäonnistui.",
  },
  "Could not delete the registration field.": {
    sv: "Det gick inte att ta bort anmälningsfältet.",
    fi: "Ilmoittautumiskentän poistaminen epäonnistui.",
  },
  'Field "{label}" deleted.': {
    sv: 'Fältet "{label}" togs bort.',
    fi: 'Kenttä "{label}" poistettiin.',
  },
  "Could not reorder registration fields.": {
    sv: "Det gick inte att ändra ordningen på anmälningsfälten.",
    fi: "Ilmoittautumiskenttien järjestyksen muuttaminen epäonnistui.",
  },
  "Custom questions shown after the participant enters their details.": {
    sv: "Egna frågor som visas efter att deltagaren har angett sina uppgifter.",
    fi: "Mukautetut kysymykset, jotka näytetään, kun osallistuja on syöttänyt tietonsa.",
  },
  "Add field": {
    sv: "Lägg till fält",
    fi: "Lisää kenttä",
  },
  "Edit registration field": {
    sv: "Redigera anmälningsfält",
    fi: "Muokkaa ilmoittautumiskenttää",
  },
  "New registration field": {
    sv: "Nytt anmälningsfält",
    fi: "Uusi ilmoittautumiskenttä",
  },
  "Internal identifier, for example dietary.": {
    sv: "Intern identifierare, till exempel dietary.",
    fi: "Sisäinen tunniste, esimerkiksi dietary.",
  },
  Label: {
    sv: "Etikett",
    fi: "Nimike",
  },
  "Shown to participants on the sign-up form.": {
    sv: "Visas för deltagarna i anmälningsformuläret.",
    fi: "Näytetään osallistujille ilmoittautumislomakkeessa.",
  },
  Text: {
    sv: "Text",
    fi: "Teksti",
  },
  Choice: {
    sv: "Val",
    fi: "Valinta",
  },
  Checkbox: {
    sv: "Kryssruta",
    fi: "Valintaruutu",
  },
  Number: {
    sv: "Nummer",
    fi: "Numero",
  },
  "Lower numbers appear first.": {
    sv: "Lägre nummer visas först.",
    fi: "Pienemmät numerot näkyvät ensin.",
  },
  "Comma-separated, only used for choice fields.": {
    sv: "Kommaseparerat, används bara för valfält.",
    fi: "Pilkulla erotettu, käytetään vain valintakentissä.",
  },
  Required: {
    sv: "Obligatorisk",
    fi: "Pakollinen",
  },
  "Show in attendee list": {
    sv: "Visa i deltagarlistan",
    fi: "Näytä ilmoittautuneiden listalla",
  },
  "Hide for avec": {
    sv: "Dölj för avec",
    fi: "Piilota seuralaisilta",
  },
  "Save field": {
    sv: "Spara fält",
    fi: "Tallenna kenttä",
  },
  "No registration fields yet": {
    sv: "Inga anmälningsfält ännu",
    fi: "Ei ilmoittautumiskenttiä vielä",
  },
  "Add a question to collect extra information during sign-up.": {
    sv: "Lägg till en fråga för att samla in extra information under anmälan.",
    fi: "Lisää kysymys kerätäksesi lisätietoja ilmoittautumisen aikana.",
  },
  Field: {
    sv: "Fält",
    fi: "Kenttä",
  },
  "Move {label} up": {
    sv: "Flytta {label} upp",
    fi: "Siirrä {label} ylös",
  },
  "Move {label} down": {
    sv: "Flytta {label} ned",
    fi: "Siirrä {label} alas",
  },
  "Remove selected": {
    sv: "Ta bort valda",
    fi: "Poista valitut",
  },
  "Confirm remove": {
    sv: "Bekräfta borttagning",
    fi: "Vahvista poisto",
  },
  "All events": {
    sv: "Alla evenemang",
    fi: "Kaikki tapahtumat",
  },
  "Delete event": {
    sv: "Ta bort evenemang",
    fi: "Poista tapahtuma",
  },
  Registration: {
    sv: "Anmälan",
    fi: "Ilmoittautuminen",
  },
  Capacity: {
    sv: "Kapacitet",
    fi: "Kapasiteetti",
  },
  Choices: {
    sv: "Val",
    fi: "Vaihtoehdot",
  },
  "Registration fields": {
    sv: "Anmälningsfält",
    fi: "Ilmoittautumiskentät",
  },
  Attendees: {
    sv: "Anmälda",
    fi: "Ilmoittautuneet",
  },
  "Guest list": {
    sv: "Gästlista",
    fi: "Vieraslista",
  },
  "Could not export attendee CSV.": {
    sv: "Kunde inte exportera deltagar-CSV.",
    fi: "Osallistuja-CSV:n vienti epäonnistui.",
  },
  "Another registration field on this event already uses that name.": {
    sv: "Ett annat anmälningsfält för det här evenemanget använder redan det namnet.",
    fi: "Toinen ilmoittautumiskenttä tässä tapahtumassa käyttää jo tätä nimeä.",
  },
  "Attendee and linked invoice removed.": {
    sv: "Deltagaren och den kopplade fakturan togs bort.",
    fi: "Osallistuja ja liitetty lasku poistettiin.",
  },
  "Attendee has an invoice that will also be deleted. Delete?": {
    sv: "Deltagaren har en faktura som också kommer att tas bort. Ta bort?",
    fi: "Osallistujalla on lasku, joka myös poistetaan. Poistetaanko?",
  },
  "Avec for": {
    sv: "Avec till",
    fi: "Avec henkilölle",
  },
  "Cannot delete attendee because an invoice has already been issued.": {
    sv: "Det går inte att ta bort deltagaren eftersom en faktura redan har utfärdats.",
    fi: "Osallistujaa ei voi poistaa, koska lasku on jo luotu.",
  },
  "Choice fields must include at least one choice.": {
    sv: "Valfält måste innehålla minst ett alternativ.",
    fi: "Valintakentissä on oltava vähintään yksi vaihtoehto.",
  },
  "Choice options must be unique.": {
    sv: "Valalternativen måste vara unika.",
    fi: "Valintavaihtoehtojen on oltava yksilöllisiä.",
  },
  "Could not reorder attendee.": {
    sv: "Det gick inte att ändra ordning på deltagaren.",
    fi: "Osallistujan järjestystä ei voitu muuttaa.",
  },
  "Delete with invoice": {
    sv: "Ta bort med faktura",
    fi: "Poista laskun kanssa",
  },
  "Enter a field name.": {
    sv: "Ange ett fältnamn.",
    fi: "Anna kentän nimi.",
  },
  "Invalid avec pairing selection.": {
    sv: "Ogiltigt val för avec-koppling.",
    fi: "Virheellinen avec-parivalinta.",
  },
  "Invalid registration answers.": {
    sv: "Ogiltiga anmälningssvar.",
    fi: "Virheelliset ilmoittautumisvastaukset.",
  },
  Invoiced: {
    sv: "Fakturerad",
    fi: "Laskutettu",
  },
  "Move {name} down": {
    sv: "Flytta {name} nedåt",
    fi: "Siirrä kohdetta {name} alas",
  },
  "Move {name} up": {
    sv: "Flytta {name} uppåt",
    fi: "Siirrä kohdetta {name} ylös",
  },
  "None (primary attendee)": {
    sv: "Ingen (huvuddeltagare)",
    fi: "Ei mikään (pääosallistuja)",
  },
  "Swedish label is required.": {
    sv: "Svensk etikett krävs.",
    fi: "Ruotsinkielinen otsikko on pakollinen.",
  },
  "That field name is reserved by the registration form. Choose a different name.": {
    sv: "Det fältnamnet är reserverat av anmälningsformuläret. Välj ett annat namn.",
    fi: "Tämä kentän nimi on ilmoittautumislomakkeen varaama. Valitse toinen nimi.",
  },
  "The internal field name cannot be changed after attendees have registered.": {
    sv: "Det interna fältnamnet kan inte ändras efter att deltagare har anmält sig.",
    fi: "Sisäistä kentän nimeä ei voi muuttaa osallistujien ilmoittautumisen jälkeen.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
