import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All roles": {
    sv: "Alla roller",
    fi: "Kaikki roolit",
  },
  Board: {
    sv: "Styrelse",
    fi: "Hallitus",
  },
  Tutor: {
    sv: "Tutor",
    fi: "Tuutori",
  },
  Functionary: {
    sv: "Funktionär",
    fi: "Toimihenkilö",
  },
  Roles: {
    sv: "Roller",
    fi: "Roolit",
  },
  Section: {
    sv: "Avsnitt",
    fi: "Osio",
  },
  Position: {
    sv: "Position",
    fi: "Tehtävä",
  },
  Assignment: {
    sv: "Uppdrag",
    fi: "Tehtävä",
  },
  History: {
    sv: "Historik",
    fi: "Historia",
  },
  "Manage in Assignments": {
    sv: "Hantera i Uppdrag",
    fi: "Hallitse tehtävissä",
  },
  "Title in each language, public section, and list order.": {
    sv: "Titel på respektive språk, publikt avsnitt och listordning.",
    fi: "Otsikko kullakin kielellä, julkinen osio ja listajärjestys.",
  },
  "You have view access to this role.": {
    sv: "Du har läsbehörighet till den här rollen.",
    fi: "Sinulla on lukuoikeus tähän rooliin.",
  },
  "People who hold or have held this functionary role.": {
    sv: "Personer som har eller har haft den här funktionärsrollen.",
    fi: "Henkilöt, joilla on tai on ollut tämä toimihenkilörooli.",
  },
  "Delete assignment?": {
    sv: "Ta bort uppdrag?",
    fi: "Poistetaanko tehtävä?",
  },
  "Delete role": {
    sv: "Ta bort roll",
    fi: "Poista rooli",
  },
  "Permanently delete this role and all its assignments in every year? This cannot be undone.": {
    sv: "Ta bort den här rollen och alla dess uppdrag för samtliga år permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä rooli ja kaikki sen tehtävät kaikilta vuosilta pysyvästi? Tätä ei voi perua.",
  },
  "Yearly board, tutor, and committee assignments for members and other people.": {
    sv: "Årliga styrelse-, tutor- och utskottsuppdrag för medlemmar och övriga personer.",
    fi: "Vuosittaiset hallitus-, tuutori- ja toimikuntatehtävät jäsenille ja muille henkilöille.",
  },
  "Record one person in one role for one year. Add the same role again in another year when it continues.":
    {
      sv: "Registrera en person i en roll för ett år. Lägg till samma roll igen för ett annat år om uppdraget fortsätter.",
      fi: "Kirjaa yksi henkilö yhteen rooliin yhdeksi vuodeksi. Lisää sama rooli uudelleen toiselle vuodelle, kun tehtävä jatkuu.",
    },
  "Role, optional linked member, display name, and year.": {
    sv: "Roll, valfri kopplad medlem, visningsnamn och år.",
    fi: "Rooli, valinnainen liitetty jäsen, näyttönimi ja vuosi.",
  },
  "Inspect all board, tutor, and committee roles for one member across years.": {
    sv: "Granska alla styrelse-, tutor- och utskottsroller för en medlem över åren.",
    fi: "Tarkastele yhden jäsenen kaikkia hallitus-, tuutori- ja toimikuntarooleja eri vuosilta.",
  },
  "Choose a member to see every recorded functionary role.": {
    sv: "Välj en medlem för att se alla registrerade funktionärsroller.",
    fi: "Valitse jäsen nähdäksesi kaikki kirjatut toimihenkilöroolit.",
  },
  "No recorded functionary roles": {
    sv: "Inga registrerade funktionärsroller",
    fi: "Ei kirjattuja toimihenkilörooleja",
  },
  "This member has not been assigned any functionary roles yet.": {
    sv: "Den här medlemmen har ännu inte tilldelats några funktionärsroller.",
    fi: "Tälle jäsenelle ei ole vielä kirjattu yhtään toimihenkilöroolia.",
  },
  "Manage board, tutor, and committee roles, yearly assignments, and per-member functionary history.":
    {
      sv: "Hantera styrelse-, tutor- och utskottsroller, årliga uppdrag och funktionärshistorik per medlem.",
      fi: "Hallitse hallitus-, tuutori- ja toimikuntarooleja, vuosittaisia tehtäviä ja jäsenkohtaista toimihenkilöhistoriaa.",
    },
  "Add a board, tutor, or committee role that can be assigned for each year.": {
    sv: "Lägg till en styrelse-, tutor- eller utskottsroll som kan tilldelas för varje år.",
    fi: "Lisää hallitus-, tuutori- tai toimikuntarooli, joka voidaan myöntää vuosittain.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
