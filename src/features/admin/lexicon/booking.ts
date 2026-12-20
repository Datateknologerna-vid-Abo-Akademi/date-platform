import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All rooms": {
    sv: "Alla rum",
    fi: "Kaikki tilat",
  },
  "All bookings": {
    sv: "Alla bokningar",
    fi: "Kaikki tilaukset",
  },
  Closure: {
    sv: "Stängning",
    fi: "Sulku",
  },
  Closures: {
    sv: "Stängningar",
    fi: "Sulut",
  },
  Instructions: {
    sv: "Instruktioner",
    fi: "Ohjeet",
  },
  Rooms: {
    sv: "Rum",
    fi: "Tilat",
  },
  Restore: {
    sv: "Återställ",
    fi: "Palauta",
  },
  "Block dates when the room cannot be booked, such as holidays or renovations.": {
    sv: "Spärra datum när rummet inte kan bokas, till exempel under helgdagar eller renoveringar.",
    fi: "Estä päivät, jolloin tilaa ei voi varata, esimerkiksi juhlapyhinä tai remontin aikana.",
  },
  "No closures yet": {
    sv: "Inga stängningar ännu",
    fi: "Ei sulkuja vielä",
  },
  "Add a closure when the room is unavailable for a holiday, renovation, or other reason.": {
    sv: "Lägg till en stängning när rummet inte är tillgängligt på grund av helgdag, renovering eller annan orsak.",
    fi: "Lisää sulku, kun tila ei ole käytettävissä juhlapyhän, remontin tai muun syyn vuoksi.",
  },
  "Name, description, and the hours when members may book the room.": {
    sv: "Namn, beskrivning och de tider då medlemmar får boka rummet.",
    fi: "Nimi, kuvaus ja kellonajat, jolloin jäsenet voivat varata tilan.",
  },
  "You have view access to this room.": {
    sv: "Du har läsbehörighet till det här rummet.",
    fi: "Sinulla on lukuoikeus tähän tilaan.",
  },
  "Room, contact details, time window, and status.": {
    sv: "Rum, kontaktuppgifter, tidsperiod och status.",
    fi: "Tila, yhteystiedot, aikaväli ja tila.",
  },
  "Review room bookings, resolve overlaps, and cancel or restore reservations.": {
    sv: "Granska rumsbokningar, lös överlappningar och avboka eller återställ bokningar.",
    fi: "Tarkista tilavaraukset, ratkaise päällekkäisyydet sekä peru tai palauta varauksia.",
  },
  "Manage bookable rooms, bookings, and public booking instructions.": {
    sv: "Hantera bokningsbara rum, bokningar och publika bokningsinstruktioner.",
    fi: "Hallitse varattavia tiloja, varauksia ja julkisia varausohjeita.",
  },
  "Add a bookable room with its public name, description, and bookable hours.": {
    sv: "Lägg till ett bokningsbart rum med publikt namn, beskrivning och bokningsbara tider.",
    fi: "Lisää varattava tila sekä sen julkinen nimi, kuvaus ja varattavat ajat.",
  },
  "Public instructions for obtaining the booking code.": {
    sv: "Publika instruktioner för hur man får bokningskoden.",
    fi: "Julkiset ohjeet tilauskoodin hankkimiseen.",
  },
  "Shown publicly when a visitor asks how to get the booking code.": {
    sv: "Visas publikt när en besökare frågar hur man får bokningskoden.",
    fi: "Näytetään julkisesti, kun kävijä kysyy, miten tilauskoodin saa.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
