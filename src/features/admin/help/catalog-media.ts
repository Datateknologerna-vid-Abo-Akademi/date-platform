import type { AdminHelpEntry } from "./types";

export const MEDIA_HELP_ENTRIES: readonly AdminHelpEntry[] = [
  {
    prefix: "/admin/gallery",
    label: "Gallery",
    group: "Content",
    summary: {
      en: "Create photo albums from events, upload batches of images, pick album covers, and control public vs members-only visibility.",
      sv: "Skapa fotoalbum från evenemang, ladda upp bilder i omgångar, välj omslagsbild och styr om albumet är publikt eller bara för medlemmar.",
      fi: "Luo kuva-albumeja tapahtumista, lataa kuvia, valitse kansikuva ja hallitse näkyvyyttä.",
    },
    sections: {
      en: ["Albums hold photos. Open an album to manage its photos and cover."],
      sv: ["Album innehåller foton. Öppna ett album för att hantera foton och omslag."],
      fi: ["Albumit sisältävät kuvia. Avaa albumi hallitaksesi kuvia ja kansikuvaa."],
    },
    tasks: [
      {
        id: "gallery-create-upload",
        title: {
          en: "Create an album and upload event photos",
          sv: "Skapa ett album och ladda upp evenemangsbilder",
          fi: "Luo albumi ja lataa tapahtumakuvat",
        },
        steps: {
          en: [
            "Click New album, enter the album title, event date, and visibility, then save.",
            "On the album's edit page, upload one or more photos, set a cover image, and remove any unwanted shots.",
          ],
          sv: [
            "Klicka på Nytt album, fyll i titel, datum och synlighet och spara.",
            "På albumets redigeringssida laddar du upp bilder, väljer omslagsbild och tar bort eventuella bilder som inte ska med.",
          ],
          fi: [
            "Napsauta Uusi albumi, anna otsikko, päivämäärä ja näkyvyys ja tallenna.",
            "Lataa kuvat albumin muokkaussivulla, valitse kansikuva ja poista ylimääräiset otokset.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Deleting an album also deletes its uploaded photos from storage after two-step confirmation.",
        "Large photos are processed automatically during upload so public galleries stay fast.",
      ],
      sv: [
        "När ett album raderas tas även uppladdade bilder bort från lagringen efter tvåstegsbekräftelse.",
        "Stora bilder optimeras automatiskt vid uppladdning så att galleriet förblir snabbt.",
      ],
      fi: [
        "Albumin poistaminen poistaa myös sen kuvat tallennustilasta kahden vaiheen vahvistuksen jälkeen.",
        "Suuret kuvat käsitellään automaattisesti latauksen yhteydessä.",
      ],
    },
    permissionsNote: {
      en: "Requires gallery album/photo permissions and the Gallery feature enabled for the association.",
      sv: "Kräver galleribehörighet och att funktionen Galleri är aktiverad för föreningen.",
      fi: "Vaatii galleriaoikeudet ja että Galleria on käytössä yhdistyksellä.",
    },
    keywords: [
      "photo",
      "image",
      "album",
      "pictures",
      "foto",
      "bilder",
      "album",
      "kuvat",
      "galleria",
    ],
  },
  {
    prefix: "/admin/archive",
    label: "Archive",
    group: "Content",
    summary: {
      en: "Organize association document collections (meeting minutes, annual reports, policies) and upload PDF or document files to each collection.",
      sv: "Ordna föreningens dokumentsamlingar (protokoll, verksamhetsberättelser, policydokument) och ladda upp filer i varje samling.",
      fi: "Järjestä yhdistyksen asiakirjakokoelmat (pöytäkirjat, toimintakertomukset, säännöt) ja lataa tiedostoja niihin.",
    },
    sections: {
      en: ["Collections hold documents. Upload files on the change page."],
      sv: ["Samlingar innehåller dokument. Ladda upp filer på redigeringssidan."],
      fi: ["Kokoelmat sisältävät dokumentteja. Lataa tiedostoja muokkaussivulla."],
    },
    tasks: [
      {
        id: "archive-upload-docs",
        title: {
          en: "Create a collection and upload documents",
          sv: "Skapa en dokumentsamling och ladda upp filer",
          fi: "Luo kokoelma ja lataa asiakirjoja",
        },
        steps: {
          en: [
            "Click New collection to group documents by year or topic (for example Board minutes 2026).",
            "Open the collection and upload PDFs or documents with clear display titles.",
          ],
          sv: [
            "Klicka på Ny samling för att gruppera dokument per år eller ämne (t.ex. Styrelseprotokoll 2026).",
            "Öppna samlingen och ladda upp PDF-filer eller andra dokument med tydliga rubriker.",
          ],
          fi: [
            "Napsauta Uusi kokoelma ryhmitelläksesi asiakirjat vuoden tai aiheen mukaan.",
            "Avaa kokoelma ja lataa PDF-tiedostot selkeillä otsikoilla.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Set visibility carefully: internal board or member documents should be restricted rather than public.",
      ],
      sv: [
        "Kontrollera synligheten noga: interna styrelse- eller medlemsdokument bör begränsas snarare än läggas publikt.",
      ],
      fi: [
        "Tarkista näkyvyysasetukset: sisäiset hallituksen tai jäsenten asiakirjat kannattaa rajata julkiselta näkyvyydeltä.",
      ],
    },
    permissionsNote: {
      en: "Requires archive collection and document permissions.",
      sv: "Kräver behörighet för arkivsamlingar och dokument.",
      fi: "Vaatii arkistokokoelmien ja asiakirjojen oikeudet.",
    },
    keywords: [
      "minutes",
      "pdf",
      "documents",
      "protokoll",
      "dokument",
      "arkiv",
      "pöytäkirja",
      "arkisto",
    ],
  },
  {
    prefix: "/admin/exams",
    label: "Exam bank",
    group: "Content",
    summary: {
      en: "Maintain course exam archives, moderate or upload old exam files, and adjust exam bank access and upload settings.",
      sv: "Hantera kurser i tentbanken, ladda upp eller moderera gamla tenter och styr åtkomst- och uppladdningsinställningar.",
      fi: "Hallitse tenttipankin kurssiarkistoja, lataa tai tarkista tenttitiedostoja ja säädä käyttöoikeusasetuksia.",
    },
    sections: {
      en: ["Create archives and manage files and access settings from the change page."],
      sv: ["Skapa arkiv och hantera filer och åtkomstinställningar från redigeringssidan."],
      fi: ["Luo arkistoja ja hallitse tiedostoja ja käyttöoikeusasetuksia muokkaussivulla."],
    },
    tasks: [
      {
        id: "exams-manage",
        title: {
          en: "Add a course archive and manage exam files",
          sv: "Lägg till en kurs och hantera tentfiler",
          fi: "Lisää kurssiarkisto ja hallitse tenttitiedostoja",
        },
        steps: {
          en: [
            "Click New archive to create a course folder, or open an existing course to review and upload exam PDFs.",
            "Use the Settings button in the header to configure who can browse or submit exams.",
          ],
          sv: [
            "Klicka på Nytt arkiv för att skapa en kursmapp, eller öppna en befintlig kurs för att granska och ladda upp tent-PDF:er.",
            "Använd Inställningar i sidhuvudet för att styra vem som får läsa eller ladda upp tenter.",
          ],
          fi: [
            "Napsauta Uusi arkisto luodaksesi kurssikansion, tai avaa olemassa oleva kurssi tenttitiedostojen hallintaan.",
            "Säädä katselu- ja latausoikeuksia otsikon Asetukset-painikkeesta.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Exam files can be uploaded by admins directly or submitted by members if public/member upload is enabled in settings.",
      ],
      sv: [
        "Tentfiler kan laddas upp direkt av admins eller skickas in av medlemmar om uppladdning är påslagen i inställningarna.",
      ],
      fi: [
        "Tenttitiedostoja voivat ladata ylläpitäjät tai jäsenet, jos lataus on sallittu asetuksissa.",
      ],
    },
    permissionsNote: {
      en: "Requires exam bank permissions; global exam bank settings have their own change permission.",
      sv: "Kräver behörighet för tentbanken; globala inställningar har en egen behörighet.",
      fi: "Vaatii tenttipankkioikeudet; yleisillä asetuksilla on oma muokkausoikeutensa.",
    },
    keywords: ["exam", "course", "tent", "tentbank", "tenter", "tentti", "tenttipankki"],
  },
  {
    prefix: "/admin/publications",
    label: "Publications",
    group: "Content",
    summary: {
      en: "Publish association magazines, songbooks, or periodical collections and upload individual issues with cover art and PDFs.",
      sv: "Publicera föreningstidningar, sångböcker och andra publikationsserier samt ladda upp enskilda nummer med omslag och PDF.",
      fi: "Julkaise yhdistyksen lehtiä ja julkaisusarjoja sekä lataa yksittäisiä numeroita kansikuvineen ja PDF-tiedostoineen.",
    },
    sections: {
      en: ["Collections hold issues. Issues and uploads live on the collection change page."],
      sv: [
        "Samlingar innehåller utgåvor. Utgåvor och uppladdningar finns på samlingens redigeringssida.",
      ],
      fi: ["Kokoelmat sisältävät numeroita. Numerot ja lataukset ovat kokoelman muokkaussivulla."],
    },
    tasks: [
      {
        id: "publications-add-issue",
        title: {
          en: "Publish a new magazine issue",
          sv: "Publicera ett nytt nummer i en publikationsserie",
          fi: "Julkaise uusi numero julkaisusarjassa",
        },
        steps: {
          en: [
            "Open the publication collection (or create one with New collection).",
            "In the Issues panel on the edit page, add the issue number/title, upload the PDF and optional cover image, and publish.",
          ],
          sv: [
            "Öppna publikationssamlingen (eller skapa en med Ny samling).",
            "I panelen för utgåvor på redigeringssidan lägger du till nummer och titel, laddar upp PDF och eventuell omslagsbild och publicerar.",
          ],
          fi: [
            "Avaa julkaisukokoelma (tai luo uusi).",
            "Lisää muokkaussivun Numerot-osiossa numeron otsikko, lataa PDF ja mahdollinen kansikuva ja julkaise.",
          ],
        },
      },
    ],
    rules: {
      en: ["Each collection groups related issues under one public URL slug."],
      sv: ["Varje samling samlar sina nummer under en gemensam publik URL-slug."],
      fi: ["Jokainen kokoelma kokoaa numeronsa yhden julkisen osoitteen alle."],
    },
    permissionsNote: {
      en: "Requires publications permissions and the Publications feature enabled.",
      sv: "Kräver behörighet för publikationer och att funktionen är aktiverad.",
      fi: "Vaatii julkaisuoikeudet ja että Julkaisut on käytössä.",
    },
    keywords: ["magazine", "tidning", "bladet", "pdf", "utgåva", "lehti", "julkaisu"],
  },
  {
    prefix: "/admin/ctf",
    label: "CTF",
    group: "Content",
    summary: {
      en: "Run Capture The Flag competitions: configure CTF events, add flags and timed clues, and publish post-mortem writeups.",
      sv: "Kör Capture The Flag-tävlingar: skapa CTF-evenemang, lägg till flaggor och ledtrådar samt publicera efteranalyser.",
      fi: "Järjestä Capture The Flag -kilpailuja: luo CTF-tapahtumia, lisää lippuja ja vihjeitä sekä julkaise jälkianalyyseja.",
    },
    sections: {
      en: [
        "Create challenges, flags, clues, and post-mortems. Flags and edit forms load lazily on the change page.",
      ],
      sv: [
        "Skapa utmaningar, flaggor, ledtrådar och efteranalyser. Flaggor och redigeringsformulär laddas vid behov på redigeringssidan.",
      ],
      fi: [
        "Luo haasteita, lippuja, vihjeitä ja jälkianalyyseja. Liput ja muokkauslomakkeet latautuvat tarvittaessa muokkaussivulla.",
      ],
    },
    tasks: [
      {
        id: "ctf-setup",
        title: {
          en: "Set up a CTF event with flags and clues",
          sv: "Skapa en CTF med flaggor och ledtrådar",
          fi: "Luo CTF-tapahtuma lippuineen ja vihjeineen",
        },
        steps: {
          en: [
            "Click New CTF, configure the title, slug, start/end times, and description, then save.",
            "Open the CTF edit page to add flags, secret tokens, point values, and progressive clues, plus post-mortem notes once the event ends.",
          ],
          sv: [
            "Klicka på Ny CTF, ange titel, slug, start- och sluttid samt beskrivning och spara.",
            "Öppna CTF-redigeringen för att lägga till flaggor, hemliga flaggsträngar, poäng, ledtrådar och efteranalys när tävlingen är slut.",
          ],
          fi: [
            "Napsauta Uusi CTF, määritä otsikko, tunniste, alku- ja loppuaika sekä kuvaus ja tallenna.",
            "Lisää muokkaussivulla liput, pisteet, vihjeet ja kilpailun jälkeen jälkianalyysi.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Keep CTF events unpublished until all flags and clues are tested.",
        "Flag lists load lazily on the edit page to keep navigation fast.",
      ],
      sv: [
        "Håll CTF-evenemanget opublicerat tills alla flaggor och ledtrådar är testade.",
        "Flagglistor laddas vid behov på redigeringssidan för att hålla admin snabbt.",
      ],
      fi: [
        "Pidä CTF julkaisemattomana, kunnes kaikki liput ja vihjeet on testattu.",
        "Lippulistat ladataan muokkaussivulla tarpeen mukaan.",
      ],
    },
    permissionsNote: {
      en: "Requires CTF event or post-mortem permissions and the CTF feature enabled.",
      sv: "Kräver CTF-behörighet och att CTF-funktionen är aktiverad.",
      fi: "Vaatii CTF-oikeudet ja että CTF on käytössä.",
    },
    keywords: ["capture the flag", "challenge", "flag", "clue", "flaggor", "ledtråd", "lippu"],
  },
  {
    prefix: "/admin/polls",
    label: "Polls",
    group: "Content",
    summary: {
      en: "Create member or public polls, add multilingual answer choices, open or close voting, and inspect live vote counts.",
      sv: "Skapa omröstningar för medlemmar eller allmänheten, lägg till svarsalternativ på flera språk, öppna/stäng röstning och följ resultatet.",
      fi: "Luo jäsen- tai julkisia äänestyksiä, lisää monikieliset vaihtoehdot, avaa tai sulje äänestys ja seuraa tuloksia.",
    },
    sections: {
      en: [
        "Edit questions and choices with one language switch. Choice editing locks after votes.",
      ],
      sv: ["Redigera frågor och val med en språkväxling. Valredigering låses efter röster."],
      fi: [
        "Muokkaa kysymyksiä ja vaihtoehtoja yhdellä kielivalinnalla. Vaihtoehtojen muokkaus lukittuu äänten jälkeen.",
      ],
    },
    tasks: [
      {
        id: "polls-create",
        title: {
          en: "Create and open a poll",
          sv: "Skapa och öppna en omröstning",
          fi: "Luo ja avaa äänestys",
        },
        steps: {
          en: [
            "Click New poll, enter the question and all choices across SV / EN / FI using the language tabs.",
            "Choose who can vote (members only or public) and set open/published status, then save.",
          ],
          sv: [
            "Klicka på Ny omröstning och fyll i frågan och alla svarsalternativ på SV / EN / FI med hjälp av språkflikarna.",
            "Välj vem som får rösta (endast medlemmar eller alla) och ställ in publiceringsstatus, spara sedan.",
          ],
          fi: [
            "Napsauta Uusi äänestys ja täytä kysymys ja vaihtoehdot kielivälilehdillä.",
            "Valitse äänioikeutetut ja julkaisutila ja tallenna.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Once at least one vote has been cast, answer choices lock automatically so results cannot be altered retroactively.",
        "Open polls are highlighted on the Overview page so you remember to close them when voting ends.",
      ],
      sv: [
        "Så fort den första rösten har kommit in låses svarsalternativen automatiskt så att resultatet inte kan förvrängas.",
        "Öppna omröstningar visas på översiktssidan så att du kommer ihåg att stänga dem när röstningen är över.",
      ],
      fi: [
        "Ensimmäisen äänen jälkeen vaihtoehtojen muokkaus lukittuu automaattisesti tulosten suojaamiseksi.",
        "Avoimet äänestykset näkyvät yleiskuvassa muistutuksena niiden sulkemisesta.",
      ],
    },
    permissionsNote: {
      en: "Requires polls permissions; can also be linked to Attendance meetings for quorum-verified voting.",
      sv: "Kräver omröstningsbehörighet; kan även kopplas till Närvaro vid föreningsmöten.",
      fi: "Vaatii äänestysoikeudet; voidaan liittää myös Läsnäolo-kokouksiin.",
    },
    keywords: ["vote", "voting", "survey", "röstning", "omröstning", "äänestys"],
  },
];
