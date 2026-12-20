import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All CTFs": {
    sv: "Alla CTF",
    fi: "Kaikki CTF:t",
  },
  "All CTF events": {
    sv: "Alla CTF-evenemang",
    fi: "Kaikki CTF-tapahtumat",
  },
  CTFs: {
    sv: "CTF:er",
    fi: "CTF:t",
  },
  "Not started": {
    sv: "Inte startat",
    fi: "Ei alkanut",
  },
  "Save flag": {
    sv: "Spara flagga",
    fi: "Tallenna lippu",
  },
  "Save post-mortem": {
    sv: "Spara efteranalys",
    fi: "Tallenna jälkianalyysi",
  },
  "Run capture-the-flag events, manage flags and clues, and publish post-mortems.": {
    sv: "Ordna capture-the-flag-evenemang, hantera flaggor och ledtrådar och publicera efteranalyser.",
    fi: "Järjestä capture-the-flag-tapahtumia, hallitse lippuja ja vihjeitä sekä julkaise jälkianalyyseja.",
  },
  "Search CTF title or slug": {
    sv: "Sök CTF-titel eller slug",
    fi: "Hae CTF:n otsikolla tai tunnisteella",
  },
  "No CTFs match these filters": {
    sv: "Inga CTF matchar dessa filter",
    fi: "Yksikään CTF ei vastaa suodattimia",
  },
  "No CTF events yet": {
    sv: "Inga CTF-evenemang ännu",
    fi: "Ei CTF-tapahtumia vielä",
  },
  "Create a CTF event to start adding flags and clues.": {
    sv: "Skapa ett CTF-evenemang för att börja lägga till flaggor och ledtrådar.",
    fi: "Luo CTF-tapahtuma aloittaaksesi lippujen ja vihjeiden lisäämisen.",
  },
  "You do not have permission to view CTF events.": {
    sv: "Du har inte behörighet att se CTF-evenemang.",
    fi: "Sinulla ei ole oikeutta tarkastella CTF-tapahtumia.",
  },
  "You do not have permission to create CTF events.": {
    sv: "Du har inte behörighet att skapa CTF-evenemang.",
    fi: "Sinulla ei ole oikeutta luoda CTF-tapahtumia.",
  },
  "You do not have permission to view this CTF.": {
    sv: "Du har inte behörighet att se den här CTF:en.",
    fi: "Sinulla ei ole oikeutta tarkastella tätä CTF:ää.",
  },
  "Create the event first. Flags and the post-mortem are managed on the CTF page.": {
    sv: "Skapa evenemanget först. Flaggor och efteranalys hanteras på CTF-sidan.",
    fi: "Luo tapahtuma ensin. Lippuja ja jälkianalyysia hallitaan CTF-sivulla.",
  },
  "Public title, URL slug, schedule, and description.": {
    sv: "Publik titel, URL-slug, schema och beskrivning.",
    fi: "Julkinen otsikko, URL-tunniste, aikataulu ja kuvaus.",
  },
  "Used in the public URL: /ctf/<slug>. Lowercase letters, digits, and hyphens.": {
    sv: "Används i den publika URL:en: /ctf/<slug>. Små bokstäver, siffror och bindestreck.",
    fi: "Käytetään julkisessa URL-osoitteessa: /ctf/<slug>. Pienet kirjaimet, numerot ja yhdysviivat.",
  },
  "Used in the public URL: /ctf/&lt;slug&gt;. Lowercase letters, digits, and hyphens.": {
    sv: "Används i den publika URL:en: /ctf/<slug>. Små bokstäver, siffror och bindestreck.",
    fi: "Käytetään julkisessa URL-osoitteessa: /ctf/<slug>. Pienet kirjaimet, numerot ja yhdysviivat.",
  },
  "The slug /": {
    sv: "Sluggen /",
    fi: "Tunniste /",
  },
  "stays fixed once the CTF exists.": {
    sv: "är fast när CTF:en finns.",
    fi: "on kiinteä, kun CTF on olemassa.",
  },
  "Could not create the CTF. Check that the slug is unique and try again.": {
    sv: "Det gick inte att skapa CTF:en. Kontrollera att sluggen är unik och försök igen.",
    fi: "CTF:n luominen epäonnistui. Varmista, että tunniste on yksilöllinen, ja yritä uudelleen.",
  },
  "Create CTF": {
    sv: "Skapa CTF",
    fi: "Luo CTF",
  },
  "CTF not found": {
    sv: "CTF hittades inte",
    fi: "CTF:tä ei löytynyt",
  },
  "This CTF may have been deleted or the link is out of date.": {
    sv: "Den här CTF:en kan ha tagits bort eller så är länken gammal.",
    fi: "Tämä CTF on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Title, schedule, and the description shown on the public page.": {
    sv: "Titel, schema och beskrivningen som visas på den publika sidan.",
    fi: "Otsikko, aikataulu ja julkinen kuvaus.",
  },
  "No description yet. Add one so participants know what this CTF involves.": {
    sv: "Ingen beskrivning ännu. Lägg till en så att deltagarna vet vad CTF:en handlar om.",
    fi: "Kuvausta ei vielä ole. Lisää sellainen, jotta osallistujat tietävät, mitä CTF sisältää.",
  },
  "Deleting a CTF also removes its flags, guesses, and post-mortem.": {
    sv: "När en CTF tas bort försvinner även flaggor, gissningar och efteranalys.",
    fi: "CTF:n poistaminen poistaa myös liput, arvaukset ja jälkianalyysin.",
  },
  "Permanently delete this CTF, its flags, guesses, and post-mortem? This cannot be undone.": {
    sv: "Ta bort den här CTF:en permanent, inklusive flaggor, gissningar och efteranalys? Detta kan inte ångras.",
    fi: "Poistetaanko tämä CTF pysyvästi liput, arvaukset ja jälkianalyysi mukaan lukien? Tätä ei voi perua.",
  },
  Solved: {
    sv: "Löst",
    fi: "Ratkaistu",
  },
  Unsolved: {
    sv: "Olöst",
    fi: "Ratkaisematta",
  },
  "Each flag has a public slug, a secret value, and optional clues and solution content.": {
    sv: "Varje flagga har en publik slug, ett hemligt värde och valfria ledtrådar och lösningsinnehåll.",
    fi: "Jokaisella lipulla on julkinen tunniste, salainen arvo sekä valinnaiset vihjeet ja ratkaisusisältö.",
  },
  "Flag value": {
    sv: "Flaggvärde",
    fi: "Lipun arvo",
  },
  "The exact string participants must submit.": {
    sv: "Den exakta strängen som deltagarna måste skicka in.",
    fi: "Tarkka merkkijono, jonka osallistujat lähettävät.",
  },
  "Solver (username, email, or user ID; blank to clear)": {
    sv: "Lösare (användarnamn, e-post eller användar-ID; lämna tomt för att rensa)",
    fi: "Ratkaisija (käyttäjätunnus, sähköposti tai käyttäjätunniste; jätä tyhjäksi tyhjentääksesi)",
  },
  "e.g. alice or leave blank": {
    sv: "t.ex. alice eller lämna tomt",
    fi: "esim. alice tai jätä tyhjäksi",
  },
  "Solved date (optional)": {
    sv: "Lösningsdatum (valfritt)",
    fi: "Ratkaisupäivä (valinnainen)",
  },
  Clues: {
    sv: "Ledtrådar",
    fi: "Vihjeet",
  },
  Solution: {
    sv: "Lösning",
    fi: "Ratkaisu",
  },
  Flag: {
    sv: "Flagga",
    fi: "Lippu",
  },
  Flags: {
    sv: "Flaggor",
    fi: "Liput",
  },
  Value: {
    sv: "Värde",
    fi: "Arvo",
  },
  "Add the first flag so participants can start solving this CTF.": {
    sv: "Lägg till den första flaggan så att deltagarna kan börja lösa CTF:en.",
    fi: "Lisää ensimmäinen lippu, jotta osallistujat voivat alkaa ratkaista CTF:ää.",
  },
  "A public write-up of the CTF, shown after the event ends.": {
    sv: "En publik genomgång av CTF:en som visas efter att evenemanget har slutat.",
    fi: "Julkinen läpikäynti CTF:stä, näytetään tapahtuman päätyttyä.",
  },
  "Publish post-mortem": {
    sv: "Publicera efteranalys",
    fi: "Julkaise jälkianalyysi",
  },
  "Publish post-mortem immediately": {
    sv: "Publicera efteranalysen direkt",
    fi: "Julkaise jälkianalyysi heti",
  },
  "The post-mortem is visible on the public page only after the CTF has ended.": {
    sv: "Efteranalysen syns på den publika sidan först efter att CTF:en har slutat.",
    fi: "Jälkianalyysi näkyy julkisella sivulla vasta CTF:n päätyttyä.",
  },
  "Delete post-mortem": {
    sv: "Ta bort efteranalys",
    fi: "Poista jälkianalyysi",
  },
  "Delete the post-mortem for this CTF? This cannot be undone.": {
    sv: "Ta bort efteranalysen för den här CTF:en? Detta kan inte ångras.",
    fi: "Poistetaanko tämän CTF:n jälkianalyysi? Tätä ei voi perua.",
  },
  "No member matched that solver username, email, or user ID.": {
    sv: "Ingen medlem matchade lösarens användarnamn, e-post eller användar-ID.",
    fi: "Yksikään jäsen ei vastannut ratkaisijan käyttäjätunnusta, sähköpostia tai käyttäjätunnistetta.",
  },
  "New flag": {
    sv: "Ny flagga",
    fi: "Uusi lippu",
  },
  "Add flag": {
    sv: "Lägg till flagga",
    fi: "Lisää lippu",
  },
  "Post-mortem saved.": {
    sv: "Efteranalysen sparad.",
    fi: "Jälkianalyysi tallennettu.",
  },
  "Could not save the post-mortem.": {
    sv: "Det gick inte att spara efteranalysen.",
    fi: "Jälkianalyysin tallentaminen epäonnistui.",
  },
  "Post-mortem deleted.": {
    sv: "Efteranalysen borttagen.",
    fi: "Jälkianalyysi poistettu.",
  },
  "Edit post-mortem": {
    sv: "Redigera efteranalys",
    fi: "Muokkaa jälkianalyysia",
  },
  "Write post-mortem": {
    sv: "Skriv efteranalys",
    fi: "Kirjoita jälkianalyysi",
  },
  "The post-mortem has no content yet.": {
    sv: "Efteranalysen har inget innehåll ännu.",
    fi: "Jälkianalyysissa ei ole vielä sisältöä.",
  },
  "No post-mortem yet. Write one after the CTF to share the solutions.": {
    sv: "Ingen efteranalys ännu. Skriv en efter CTF:en för att dela lösningarna.",
    fi: "Jälkianalyysia ei vielä ole. Kirjoita sellainen CTF:n jälkeen jakaaksesi ratkaisut.",
  },
  "Could not save the CTF details.": {
    sv: "Det gick inte att spara CTF-detaljerna.",
    fi: "CTF:n tietojen tallentaminen epäonnistui.",
  },
  "Could not delete the CTF.": {
    sv: "Det gick inte att ta bort CTF:en.",
    fi: "CTF:n poistaminen epäonnistui.",
  },
  "Could not delete the flag.": {
    sv: "Det gick inte att ta bort flaggan.",
    fi: "Lipun poistaminen epäonnistui.",
  },
  "Could not delete the post-mortem.": {
    sv: "Det gick inte att ta bort efteranalysen.",
    fi: "Jälkianalyysin poistaminen epäonnistui.",
  },
  "Could not save the flag.": {
    sv: "Det gick inte att spara flaggan.",
    fi: "Lipun tallentaminen epäonnistui.",
  },
  "CTF details saved.": {
    sv: "CTF-detaljerna sparades.",
    fi: "CTF:n tiedot tallennettu.",
  },
  "CTF unpublished.": {
    sv: "CTF:en avpublicerades.",
    fi: "CTF:n julkaisu peruttiin.",
  },
  "CTF published.": {
    sv: "CTF:en publicerades.",
    fi: "CTF julkaistiin.",
  },
  "Delete CTF": {
    sv: "Ta bort CTF",
    fi: "Poista CTF",
  },
  "Open a CTF to edit details, manage flags, and write its post-mortem.": {
    sv: "Öppna en CTF för att redigera detaljer, hantera flaggor och skriva dess efteranalys.",
    fi: "Avaa CTF muokataksesi tietoja, hallitaksesi lippuja ja kirjoittaaksesi sen jälkianalyysin.",
  },
  "Leave unchecked to save it as a draft and publish it from the CTF page.": {
    sv: "Låt rutan vara omarkerad för att spara som utkast och publicera från CTF-sidan.",
    fi: "Jätä valitsematta, niin tietue tallentuu luonnoksena ja voit julkaista sen CTF-sivulta.",
  },
  "Public page: /ctf/{slug}": {
    sv: "Publik sida: /ctf/{slug}",
    fi: "Julkinen sivu: /ctf/{slug}",
  },
  "by {solver}": {
    sv: "av {solver}",
    fi: "käyttäjältä {solver}",
  },
  'A flag with the slug "{slug}" already exists in this CTF. Choose a different slug.': {
    sv: 'Det finns redan en flagga med sluggen "{slug}" i den här CTF:en. Välj en annan slug.',
    fi: 'Tässä CTF:ssä on jo lippu tunnisteella "{slug}". Valitse toinen tunniste.',
  },
  'Flag "{title}" added.': {
    sv: 'Flaggan "{title}" lades till.',
    fi: 'Lippu "{title}" lisättiin.',
  },
  'Flag "{title}" saved.': {
    sv: 'Flaggan "{title}" sparades.',
    fi: 'Lippu "{title}" tallennettiin.',
  },
  'Flag "{title}" deleted.': {
    sv: 'Flaggan "{title}" togs bort.',
    fi: 'Lippu "{title}" poistettiin.',
  },
  "Flags ({count})": {
    sv: "Flaggor ({count})",
    fi: "Liput ({count})",
  },
  "Edit flag": {
    sv: "Redigera flagga",
    fi: "Muokkaa lippua",
  },
  flag: {
    sv: "flagga",
    fi: "lippu",
  },
  flags: {
    sv: "flaggor",
    fi: "lippua",
  },
  Correct: {
    sv: "Rätt",
    fi: "Oikein",
  },
  Guess: {
    sv: "Gissning",
    fi: "Arvaus",
  },
  "Guesses ({count})": {
    sv: "Gissningar ({count})",
    fi: "Arvaukset ({count})",
  },
  Incorrect: {
    sv: "Fel",
    fi: "Väärin",
  },
  "Leave blank to keep as a draft, or pick a future Europe/Helsinki time to schedule publishing.": {
    sv: "Lämna tomt för att behålla som utkast, eller välj en framtida tid i Europe/Helsinki för schemalagd publicering.",
    fi: "Jätä tyhjäksi säilyttääksesi luonnoksena tai valitse tuleva Europe/Helsinki-aika julkaisun ajastamiseksi.",
  },
  "Leave unchecked to save as a draft, or pick a future publish date above to schedule it.": {
    sv: "Lämna omarkerad för att spara som utkast, eller välj ett framtida publiceringsdatum ovan för att schemalägga.",
    fi: "Jätä valitsematta tallentaaksesi luonnoksena tai valitse tuleva julkaisupäivä yltä ajastaaksesi sen.",
  },
  Result: {
    sv: "Resultat",
    fi: "Tulos",
  },
  "Search guess, flag, or user": {
    sv: "Sök gissning, flagga eller användare",
    fi: "Hae arvausta, lippua tai käyttäjää",
  },
  "The CTF will be published at the chosen Europe/Helsinki time.": {
    sv: "CTF:en publiceras vid den valda tidpunkten (Europe/Helsinki).",
    fi: "CTF julkaistaan valittuna Europe/Helsinki-aikana.",
  },
  "The post-mortem will be published at the chosen Europe/Helsinki time (and shown publicly once the CTF has ended).":
    {
      sv: "Efteranalysen publiceras vid den valda tidpunkten (Europe/Helsinki) och visas publikt när CTF:en har avslutats.",
      fi: "Jälkianalyysi julkaistaan valittuna Europe/Helsinki-aikana (ja näytetään julkisesti CTF:n päätyttyä).",
    },
  guesses: {
    sv: "gissningar",
    fi: "arvausta",
  },
  "Submitted flag guesses from participants, newest first.": {
    sv: "Inskickade flaggissningar från deltagare, nyast först.",
    fi: "Osallistujien lähettämät lippuarvaukset, uusin ensin.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
