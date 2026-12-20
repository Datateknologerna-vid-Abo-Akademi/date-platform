import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All albums": {
    sv: "Alla album",
    fi: "Kaikki albumit",
  },
  Albums: {
    sv: "Album",
    fi: "Albumit",
  },
  "Freshmen hidden": {
    sv: "Dold för gulisar",
    fi: "Piilotettu ensimmäisen vuoden opiskelijoilta",
  },
  Photo: {
    sv: "Foto",
    fi: "Kuva",
  },
  Photos: {
    sv: "Foton",
    fi: "Kuvat",
  },
  Cover: {
    sv: "Omslag",
    fi: "Kansikuva",
  },
  Caption: {
    sv: "Bildtext",
    fi: "Kuvateksti",
  },
  "Title, year, visibility, and destination of this album.": {
    sv: "Titel, år, synlighet och destination för det här albumet.",
    fi: "Tämän albumin otsikko, vuosi, näkyvyys ja kohde.",
  },
  "You have view access to this album.": {
    sv: "Du har läsbehörighet till det här albumet.",
    fi: "Sinulla on lukuoikeus tähän albumiin.",
  },
  "Deleting an album removes all its photos from the gallery and cannot be undone.": {
    sv: "När ett album tas bort försvinner alla dess foton från galleriet och det går inte att ångra.",
    fi: "Albumin poistaminen poistaa kaikki sen kuvat galleriasta, eikä sitä voi perua.",
  },
  "Delete album": {
    sv: "Ta bort album",
    fi: "Poista albumi",
  },
  "Permanently delete this album and all its photos? This cannot be undone.": {
    sv: "Ta bort det här albumet och alla dess foton permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä albumi ja kaikki sen kuvat pysyvästi? Tätä ei voi perua.",
  },
  "Organise photos into albums for the public gallery.": {
    sv: "Ordna foton i album för det publika galleriet.",
    fi: "Järjestä kuvia albumeihin julkista galleriaa varten.",
  },
  "Create the album first, then add photos on the album page.": {
    sv: "Skapa albumet först och lägg sedan till foton på albumsidan.",
    fi: "Luo albumi ensin ja lisää sitten kuvia albumisivulla.",
  },
  "Choose a name, year, visibility, and where the album should lead.": {
    sv: "Välj namn, år, synlighet och vart albumet ska leda.",
    fi: "Valitse nimi, vuosi, näkyvyys ja mihin albumi johtaa.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
