import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "All categories": {
    sv: "Alla kategorier",
    fi: "Kaikki kategoriat",
  },
  "All news": {
    sv: "Alla nyheter",
    fi: "Kaikki uutiset",
  },
  "All posts": {
    sv: "Alla inlägg",
    fi: "Kaikki postaukset",
  },
  "Delete post": {
    sv: "Ta bort inlägg",
    fi: "Poista postaus",
  },
  "Leave blank to keep as a draft, or pick a future date and time in Europe/Helsinki to schedule publishing.":
    {
      sv: "Lämna tomt för att behålla som utkast, eller välj ett framtida datum och klockslag i Europe/Helsinki för schemalagd publicering.",
      fi: "Jätä tyhjäksi säilyttääksesi luonnoksena tai valitse tuleva päivämäärä ja kellonaika (Europe/Helsinki) julkaisun ajastamiseksi.",
    },
  "Write the post in Swedish, English, and Finnish. Use the language tabs to switch.": {
    sv: "Skriv inlägget på svenska, engelska och finska. Använd språkflikarna för att byta.",
    fi: "Kirjoita postaus ruotsiksi, englanniksi ja suomeksi. Vaihda kieltä välilehdillä.",
  },
  "You have view access to this post. Ask a staff member with news change permission to edit it.": {
    sv: "Du har läsbehörighet till det här inlägget. Be någon med behörighet att ändra nyheter att redigera det.",
    fi: "Sinulla on lukuoikeus tähän postaukseen. Pyydä uutisten muokkausoikeuden omaavaa ylläpitäjää muokkaamaan sitä.",
  },
  "Deleting a post removes it from the public news pages and feeds.": {
    sv: "När ett inlägg tas bort försvinner det från de publika nyhetssidorna och flödena.",
    fi: "Postauksen poistaminen poistaa sen julkisilta uutissivuilta ja syötteistä.",
  },
  "Permanently delete this news post? This cannot be undone.": {
    sv: "Ta bort det här nyhetsinlägget permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä uutispostaus pysyvästi? Tätä ei voi perua.",
  },
  "Names appear on the public news pages in the reader's language.": {
    sv: "Namnen visas på de publika nyhetssidorna på läsarens språk.",
    fi: "Nimet näkyvät julkisilla uutissivuilla lukijan kielellä.",
  },
  "You have view access to this category.": {
    sv: "Du har läsbehörighet till den här kategorin.",
    fi: "Sinulla on lukuoikeus tähän kategoriaan.",
  },
  "Deleting a category keeps its posts and removes their category.": {
    sv: "När en kategori tas bort behålls dess inlägg men de blir okategoriserade.",
    fi: "Kategorian poistaminen säilyttää sen postaukset ja poistaa niistä kategorian.",
  },
  "Delete category": {
    sv: "Ta bort kategori",
    fi: "Poista kategoria",
  },
  "Delete this category? Posts in it become uncategorized. This cannot be undone.": {
    sv: "Ta bort den här kategorin? Inlägg i den blir okategoriserade. Detta kan inte ångras.",
    fi: "Poistetaanko tämä kategoria? Sen postaukset muuttuvat luokittelemattomiksi. Tätä ei voi perua.",
  },
  "Group posts so readers can follow a topic.": {
    sv: "Gruppera inlägg så att läsare kan följa ett ämne.",
    fi: "Ryhmittele postauksia, jotta lukijat voivat seurata aihetta.",
  },
  "Group related news posts under a short name.": {
    sv: "Gruppera relaterade nyhetsinlägg under ett kort namn.",
    fi: "Ryhmittele toisiinsa liittyvät uutispostaukset lyhyen nimen alle.",
  },
  "Write, categorise, and publish association news.": {
    sv: "Skriv, kategorisera och publicera föreningsnyheter.",
    fi: "Kirjoita, luokittele ja julkaise yhdistyksen uutisia.",
  },
  "Write the post and choose its language and category.": {
    sv: "Skriv inlägget och välj språk och kategori.",
    fi: "Kirjoita postaus ja valitse sen kieli ja kategoria.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
