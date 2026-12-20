import type { AdminHelpEntry } from "./types";

export const CONTENT_HELP_ENTRIES: readonly AdminHelpEntry[] = [
  {
    prefix: "/admin/news",
    label: "News",
    group: "Content",
    summary: {
      en: "Write, categorize, translate, and publish association news posts shown on the homepage and news feed.",
      sv: "Skriv, kategorisera, översätt och publicera föreningens nyhetsinlägg som visas på startsidan och i nyhetsflödet.",
      fi: "Kirjoita, luokittele, käännä ja julkaise yhdistyksen uutisia etusivulle ja uutisvirtaan.",
    },
    sections: {
      en: [
        "Create posts and categories, switch language in the editor, and publish from the post form.",
      ],
      sv: [
        "Skapa inlägg och kategorier, byt språk i redigeraren och publicera från inläggsformuläret.",
      ],
      fi: [
        "Luo postauksia ja kategorioita, vaihda kieltä muokkaimessa ja julkaise postauslomakkeesta.",
      ],
    },
    tasks: [
      {
        id: "news-publish-post",
        title: {
          en: "Write and publish a news post",
          sv: "Skriv och publicera ett nyhetsinlägg",
          fi: "Kirjoita ja julkaise uutinen",
        },
        steps: {
          en: [
            "Click New post, pick a category, and enter the title and body text.",
            "Switch between Svenska, English, and Suomi tabs to add translations.",
            "Toggle Published (or keep unpublished to save as a draft) and save.",
          ],
          sv: [
            "Klicka på Nytt inlägg, välj kategori och skriv rubrik och brödtext.",
            "Växla mellan flikarna Svenska, English och Suomi för att lägga till översättningar.",
            "Slå på Publicerad (eller lämna av för utkast) och spara.",
          ],
          fi: [
            "Napsauta Uusi postaus, valitse kategoria ja kirjoita otsikko ja sisältö.",
            "Vaihda Svenska-, English- ja Suomi-välilehtiä käännösten lisäämiseksi.",
            "Valitse Julkaistu (tai jätä luonnokseksi) ja tallenna.",
          ],
        },
      },
      {
        id: "news-categories",
        title: {
          en: "Organize posts with categories",
          sv: "Ordna inlägg med kategorier",
          fi: "Järjestä uutiset kategorioilla",
        },
        steps: {
          en: [
            "Open the Categories button in the header to create or rename news categories.",
            "Assign each post to a category so visitors can filter the public news archive.",
          ],
          sv: [
            "Öppna Kategorier i sidhuvudet för att skapa eller döpa om nyhetskategorier.",
            "Koppla varje inlägg till en kategori så att besökare kan filtrera nyhetsarkivet.",
          ],
          fi: [
            "Avaa Kategoriat otsikosta luodaksesi tai muokataksesi uutiskategorioita.",
            "Valitse jokaiselle uutiselle kategoria, jotta lukijat voivat suodattaa uutisarkistoa.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Unpublished posts remain visible only in admin and appear in the Overview Needs attention list.",
        "Only the active language editor mounts at a time, keeping switching fast while preserving your edits across tabs.",
      ],
      sv: [
        "Opublicerade inlägg syns bara i admin och listas under Kräver uppmärksamhet på översikten.",
        "Bara redigeraren för det aktiva språket laddas åt gången, men dina ändringar bevaras när du byter flik.",
      ],
      fi: [
        "Julkaisemattomat postaukset näkyvät vain hallinnassa ja nousevat yleiskuvan Vaatii huomiota -listaan.",
        "Vain aktiivisen kielen editori ladataan kerrallaan, mutta muokkauksesi säilyvät välilehtiä vaihdettaessa.",
      ],
    },
    permissionsNote: {
      en: "Viewing, adding, editing, publishing, and deleting news posts and categories are controlled by news permissions.",
      sv: "Visning, skapande, redigering, publicering och borttagning styrs av nyhetsbehörigheter.",
      fi: "Katselu, luonti, muokkaus, julkaisu ja poisto hallitaan uutisoikeuksilla.",
    },
    keywords: ["blog", "announcement", "draft", "nyhet", "inlägg", "utkast", "uutinen", "luonnos"],
  },
  {
    prefix: "/admin/pages",
    label: "Pages",
    group: "Content",
    summary: {
      en: "Create and edit static informational pages (such as About, Board, Statutes, or Freshmen guides) with multilingual content and visibility controls.",
      sv: "Skapa och redigera statiska informationssidor (t.ex. Om oss, Styrelsen, Stadgar eller Gulisguide) med flerspråkigt innehåll och synlighetsval.",
      fi: "Luo ja muokkaa staattisia tietosivuja (esim. Yhdistys, Hallitus, Säännöt tai Fuksiopas) monikielisesti ja hallitse niiden näkyvyyttä.",
    },
    sections: {
      en: [
        "Edit page content with one language editor at a time and control visibility and background image.",
      ],
      sv: [
        "Redigera sidinnehåll med en språkredigerare i taget och styr synlighet och bakgrundsbild.",
      ],
      fi: [
        "Muokkaa sivun sisältöä yhdellä kielimuokkaimella kerrallaan ja hallitse näkyvyyttä ja taustakuvaa.",
      ],
    },
    tasks: [
      {
        id: "pages-create-link",
        title: {
          en: "Create a page and place it in the site menu",
          sv: "Skapa en sida och lägg till den i webbplatsmenyn",
          fi: "Luo sivu ja lisää se sivuston valikkoon",
        },
        steps: {
          en: [
            "Click New page, set the URL slug (for example about-us), fill in content across SV / EN / FI, and publish it.",
            "Switch to the Navigation tab in the section bar to add a menu item pointing to your new page.",
          ],
          sv: [
            "Klicka på Ny sida, ange URL-slug (t.ex. om-oss), fyll i innehåll på SV / EN / FI och publicera sidan.",
            "Växla till fliken Navigering i flikraden för att lägga till en menylänk som pekar på den nya sidan.",
          ],
          fi: [
            "Napsauta Uusi sivu, aseta URL-tunniste (esim. yhdistys), täytä sisältö kielillä SV / EN / FI ja julkaise sivu.",
            "Vaihda Navigaatio-välilehdelle lisätäksesi valikkokohdan uuteen sivuun.",
          ],
        },
      },
      {
        id: "pages-restrict-members",
        title: {
          en: "Restrict a page to signed-in members",
          sv: "Begränsa en sida till inloggade medlemmar",
          fi: "Rajaa sivu vain kirjautuneille jäsenille",
        },
        steps: {
          en: [
            "Open the page editor and enable Members only visibility.",
            "Save the page; visitors who are not logged in will be asked to sign in before seeing it.",
          ],
          sv: [
            "Öppna sidans redigerare och aktivera Endast för medlemmar.",
            "Spara sidan; besökare som inte är inloggade ombeds då logga in först.",
          ],
          fi: [
            "Avaa sivun muokkaus ja ota käyttöön Vain jäsenille -näkyvyys.",
            "Tallenna sivu; kirjautumattomat kävijät ohjataan kirjautumaan ennen sivun avaamista.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Pages listed as Standalone still work via direct URL even if they are not linked in the header menu.",
        "Hidden or draft pages do not appear to the public and are surfaced in the Overview Needs attention panel.",
      ],
      sv: [
        "Fristående sidor fungerar fortfarande via direktlänk även om de inte ligger i huvudmenyn.",
        "Dolda sidor och utkast syns inte publikt och visas under Kräver uppmärksamhet på översikten.",
      ],
      fi: [
        "Itsenäiset sivut toimivat suoralla osoitteella, vaikka ne eivät olisikaan ylävalikossa.",
        "Piilotetut sivut ja luonnokset eivät näy julkisesti ja näkyvät yleiskuvan Vaatii huomiota -osiossa.",
      ],
    },
    permissionsNote: {
      en: "Requires pages permissions; editing header menus additionally requires navigation permissions.",
      sv: "Kräver sidbehörigheter; redigering av huvudmenyn kräver dessutom navigeringsbehörighet.",
      fi: "Vaatii sivuoikeudet; päävalikon muokkaaminen vaatii lisäksi navigaatio-oikeuden.",
    },
    keywords: ["static page", "cms", "about", "statutes", "stadgar", "sida", "sivu", "säännöt"],
  },
  {
    prefix: "/admin/navigation",
    label: "Navigation",
    group: "Content",
    summary: {
      en: "Control the public site's header navigation tree, dropdown groups, links, visibility, and sibling ordering.",
      sv: "Styr webbplatsens huvudmeny, rullgardinsgrupper, länkar, synlighet och inbördes ordning.",
      fi: "Hallitse julkisen sivuston päävalikkoa, alavalikkoryhmiä, linkkejä, näkyvyyttä ja järjestystä.",
    },
    sections: {
      en: [
        "Items follow their parent group. Use Move up and Move down on an item to change sibling order.",
      ],
      sv: [
        "Objekt följer sin föräldragrupp. Använd Flytta upp och Flytta ned på ett objekt för att ändra ordning bland syskon.",
      ],
      fi: [
        "Kohdat noudattavat pääryhmäänsä. Muuta sisarusjärjestystä Siirrä ylös ja Siirrä alas -painikkeilla.",
      ],
    },
    tasks: [
      {
        id: "navigation-add-reorder",
        title: {
          en: "Add a menu link and reorder items",
          sv: "Lägg till en menylänk och ändra ordningen",
          fi: "Lisää valikkolinkki ja järjestä kohteet",
        },
        steps: {
          en: [
            "Click New menu item, choose whether it sits at the top level or under a parent dropdown, and pick a static page or custom URL.",
            "Use Move up and Move down directly in the navigation list to arrange items within the same level.",
          ],
          sv: [
            "Klicka på Nytt menyobjekt, välj om det ligger på toppnivå eller under en föräldragrupp och ange sida eller egen URL.",
            "Använd Flytta upp och Flytta ned direkt i listan för att ordna menyobjekten på samma nivå.",
          ],
          fi: [
            "Napsauta Uusi valikkokohta, valitse pää- tai alataso ja määritä kohdesivu tai URL-osoite.",
            "Järjestä saman tason kohteet suoraan luettelosta Siirrä ylös ja Siirrä alas -painikkeilla.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Moving or hiding a parent group affects the dropdown menu displayed to visitors.",
        "Changes apply to the public header menu immediately after saving.",
      ],
      sv: [
        "Om du flyttar eller döljer en föräldragrupp påverkas hela undermenyn för besökarna.",
        "Ändringar syns i webbplatsens huvudmeny direkt efter att du sparat.",
      ],
      fi: [
        "Pääryhmän siirtäminen tai piilottaminen vaikuttaa koko sen alavalikkoon.",
        "Muutokset tulevat voimaan julkisessa päävalikossa heti tallennuksen jälkeen.",
      ],
    },
    permissionsNote: {
      en: "Requires navigation view/add/change/delete permissions.",
      sv: "Kräver navigeringsbehörighet för att se, skapa, ändra eller ta bort menyobjekt.",
      fi: "Vaatii navigaation katselu-, lisäys-, muokkaus- tai poisto-oikeuden.",
    },
    keywords: ["menu", "header", "navbar", "dropdown", "meny", "valikko", "navigaatio"],
  },
  {
    prefix: "/admin/ads",
    label: "Sponsors",
    group: "Content",
    summary: {
      en: "Manage partner and sponsor banners shown on the site, including logos, target links, sort order, and active status.",
      sv: "Hantera samarbetspartners och sponsorbanners på webbplatsen, inklusive logotyper, mållänkar, ordning och synlighet.",
      fi: "Hallitse sivustolla näkyviä yhteistyökumppaneiden ja sponsorien bannereita, logoja, linkkejä, järjestystä ja näkyvyyttä.",
    },
    sections: {
      en: ["Upload banner images, set target links, and choose visibility and sort order."],
      sv: ["Ladda upp bannerbilder, ange mållänkar och välj synlighet och sorteringsordning."],
      fi: ["Lataa bannerikuvat, aseta kohdelinkit ja valitse näkyvyys ja järjestys."],
    },
    tasks: [
      {
        id: "ads-add-sponsor",
        title: {
          en: "Add a sponsor banner",
          sv: "Lägg till en sponsorbanner",
          fi: "Lisää sponsoribanneri",
        },
        steps: {
          en: [
            "Click New sponsor banner and enter the sponsor name and website URL (starting with https://).",
            "Upload the banner image, set the sort order, toggle Active, and save.",
          ],
          sv: [
            "Klicka på Ny sponsorbanner och ange sponsorns namn samt webbadress (med https://).",
            "Ladda upp bannerbilden, välj sorteringsordning, aktivera synlighet och spara.",
          ],
          fi: [
            "Napsauta Uusi sponsoribanneri ja syötä sponsorin nimi sekä verkkosivuosoite (https://).",
            "Lataa bannerikuva, aseta järjestysnumero, valitse aktiiviseksi ja tallenna.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Deactivating a banner hides it from the site without deleting the uploaded image or link.",
        "Lower sort order numbers appear earlier in the sponsor strip.",
      ],
      sv: [
        "Avaktivering döljer bannern på webbplatsen utan att radera bilden eller länken.",
        "Lägre ordningstal visas först i sponsorraden.",
      ],
      fi: [
        "Bannerin poistaminen käytöstä piilottaa sen sivustolta poistamatta kuvaa tai linkkiä.",
        "Pienempi järjestysnumero näkyy sponsoririvissä ensin.",
      ],
    },
    permissionsNote: {
      en: "Visible only when Sponsors (ads) is enabled for the association and granted to your staff group.",
      sv: "Visas bara när Sponsorer är aktiverat för föreningen och din admingrupp har behörighet.",
      fi: "Näkyy vain, kun Sponsorit on käytössä yhdistyksellä ja ryhmälläsi on siihen oikeus.",
    },
    keywords: ["banner", "partner", "logo", "sponsor", "reklam", "yhteistyökumppani", "mainos"],
  },
  {
    prefix: "/admin/instagram",
    label: "Instagram",
    group: "Content",
    summary: {
      en: "Manage curated Instagram embeds displayed on the association's homepage or community section.",
      sv: "Hantera utvalda Instagram-inbäddningar som visas på föreningens webbplats.",
      fi: "Hallitse yhdistyksen sivustolla näytettäviä Instagram-upotuksia.",
    },
    sections: {
      en: ["This app appears only when the association enables Instagram."],
      sv: ["Den här appen visas bara när föreningen aktiverar Instagram."],
      fi: ["Tämä sovellus näkyy vain, kun yhdistys ottaa Instagramin käyttöön."],
    },
    tasks: [
      {
        id: "instagram-add",
        title: {
          en: "Add or reorder an Instagram embed",
          sv: "Lägg till eller ordna en Instagram-inbäddning",
          fi: "Lisää tai järjestä Instagram-upotus",
        },
        steps: {
          en: [
            "Click New embed, paste the public Instagram post URL, and set its title/order.",
            "Save to publish the embed on the public surface, or deactivate older posts to rotate the feed.",
          ],
          sv: [
            "Klicka på Ny inbäddning, klistra in den publika Instagram-länken och välj titel och ordning.",
            "Spara för att visa inlägget på webbplatsen, eller avaktivera äldre poster för att förnya flödet.",
          ],
          fi: [
            "Napsauta Uusi upotus, liitä julkisen Instagram-postauksen osoite ja aseta otsikko ja järjestys.",
            "Tallenna julkaistaksesi upotuksen, tai poista vanhoja käytöstä syötteen päivittämiseksi.",
          ],
        },
      },
    ],
    rules: {
      en: ["Only public Instagram post URLs can be embedded reliably."],
      sv: ["Endast länkar till publika Instagram-inlägg kan bäddas in pålitligt."],
      fi: ["Vain julkisten Instagram-postauksien osoitteet toimivat upotuksissa."],
    },
    permissionsNote: {
      en: "Available only for associations with the Instagram feature enabled.",
      sv: "Tillgänglig endast för föreningar som har aktiverat Instagram-funktionen.",
      fi: "Käytettävissä vain yhdistyksissä, joissa Instagram-ominaisuus on päällä.",
    },
    keywords: ["social", "embed", "instagram", "feed", "some"],
  },
];
