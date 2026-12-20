import type { AdminHelpEntry } from "./types";

export const WORKSPACE_HELP_ENTRIES: readonly AdminHelpEntry[] = [
  {
    prefix: "/admin",
    label: "Overview",
    group: "Workspace",
    summary: {
      en: "Your starting dashboard showing live counts, upcoming events, pending work, and quick links to every section you can manage.",
      sv: "Din startsida med aktuella siffror, kommande evenemang, väntande ärenden och snabblänkar till allt du har behörighet att sköta.",
      fi: "Aloitussivusi, joka näyttää ajankohtaiset luvut, tulevat tapahtumat, odottavat tehtävät ja pikalinkit kaikkiin hallittaviin osioihin.",
    },
    sections: {
      en: ["Use the overview cards and menu to reach the apps your permissions allow."],
      sv: ["Använd översiktskorten och menyn för att nå de appar som dina behörigheter tillåter."],
      fi: [
        "Siirry yleiskuvan korteista ja valikosta sovelluksiin, joihin käyttöoikeutesi riittävät.",
      ],
    },
    tasks: [
      {
        id: "overview-check-attention",
        title: {
          en: "Check what needs board attention",
          sv: "Kolla vad som väntar på styrelsen",
          fi: "Tarkista hallituksen huomiota vaativat asiat",
        },
        steps: {
          en: [
            "Look at the Needs attention panel on the right for news drafts, hidden pages, unreviewed expense claims, or open polls.",
            "Click any item to jump straight to that list and handle it.",
          ],
          sv: [
            "Kolla rutan Kräver uppmärksamhet till höger för nyhetsutkast, dolda sidor, ogranskade utlägg eller öppna omröstningar.",
            "Klicka på en rad för att hoppa direkt till listan och hantera ärendet.",
          ],
          fi: [
            "Katso oikean reunan Vaatii huomiota -osiosta uutisluonnokset, piilotetut sivut, tarkistamattomat kulukorvaukset ja avoimet äänestykset.",
            "Klikkaa kohdetta siirtyäksesi suoraan luetteloon käsittelemään sen.",
          ],
        },
      },
      {
        id: "overview-jump-app",
        title: {
          en: "Jump to an app or start a page tour",
          sv: "Öppna en app eller starta en visuell guide",
          fi: "Avaa sovellus tai aloita visuaalinen opastus",
        },
        steps: {
          en: [
            "Pick any section from the left sidebar or from the Site sections grid at the bottom.",
            "Once inside that app, press the ? button in the top-right corner for a visual tour tailored to that screen.",
          ],
          sv: [
            "Välj en avdelning i vänstermenyn eller i rutnätet Avdelningar längst ner.",
            "När du är inne i appen trycker du på ?-knappen uppe till höger för en visuell guide anpassad för den sidan.",
          ],
          fi: [
            "Valitse osio vasemmasta valikosta tai alareunan Sivuston osiot -ruudukosta.",
            "Paina sovelluksen sisällä yläoikean ?-painiketta saadaksesi kyseisen sivun visuaalisen opastuksen.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Only cards and sections permitted for your staff group and enabled for this association appear on the overview.",
        "Counts reflect live database totals when the page loads.",
      ],
      sv: [
        "Bara kort och avdelningar som din admingrupp har behörighet till och som är aktiverade för föreningen visas här.",
        "Siffrorna visar aktuella antal från databasen när sidan laddas.",
      ],
      fi: [
        "Yleiskuvassa näkyvät vain ryhmällesi sallitut ja yhdistykselle käytössä olevat kortit ja osiot.",
        "Luvut vastaavat tietokannan ajantasaista tilannetta sivun lataushetkellä.",
      ],
    },
    permissionsNote: {
      en: "Visible to any signed-in member who holds at least one admin permission.",
      sv: "Visas för alla inloggade medlemmar som har minst en adminbehörighet.",
      fi: "Näkyy kaikille kirjautuneille jäsenille, joilla on vähintään yksi hallintaoikeus.",
    },
    keywords: ["dashboard", "home", "start", "översikt", "startsida", "yleiskuva", "etusivu"],
    tourSteps: [
      {
        id: "overview-stats",
        selectors: ['[data-admin-tour="overview-stats"]'],
        optionalIfMissing: true,
        placement: "bottom",
        title: {
          en: "Live summary cards",
          sv: "Aktuella nyckeltal",
          fi: "Ajankohtaiset tunnusluvut",
        },
        body: {
          en: "These cards summarize members, events, content, and pending expenses. Click any card to jump directly to its management list.",
          sv: "De här korten sammanfattar medlemmar, evenemang, innehåll och väntande utlägg. Klicka på valfritt kort för att öppna avdelningen.",
          fi: "Nämä kortit kokoavat yhteen jäsenet, tapahtumat, sisällön ja odottavat kulukorvaukset. Klikkaa korttia avataksesi osion.",
        },
      },
      {
        id: "overview-events",
        selectors: ['[data-admin-tour="overview-events"]'],
        optionalIfMissing: true,
        placement: "right",
        title: {
          en: "Upcoming and recent events",
          sv: "Kommande och senaste evenemang",
          fi: "Tulevat ja viimeisimmät tapahtumat",
        },
        body: {
          en: "See the next events by start date along with capacity limits and publication status. Click any event row to edit it or inspect registrations.",
          sv: "Se de närmaste evenemangen sorterade efter startdatum med platsantal och publiceringsstatus. Klicka på en rad för att redigera eller se anmälda.",
          fi: "Näet seuraavat tapahtumat alkamispäivän mukaan sekä osallistujarajat ja julkaisutilan. Klikkaa riviä muokataksesi tai tarkastellaksesi ilmoittautuneita.",
        },
      },
      {
        id: "overview-attention",
        selectors: ['[data-admin-tour="overview-attention"]'],
        optionalIfMissing: true,
        placement: "left",
        title: {
          en: "Needs attention queue",
          sv: "Kräver uppmärksamhet",
          fi: "Vaatii huomiota",
        },
        body: {
          en: "Unpublished news drafts, hidden pages, pending expense claims, and open polls surface here so nothing gets forgotten.",
          sv: "Opublicerade nyhetsutkast, dolda sidor, väntande utlägg och öppna omröstningar samlas här så att inget faller mellan stolarna.",
          fi: "Julkaisemattomat uutisluonnokset, piilotetut sivut, odottavat kulukorvaukset ja avoimet äänestykset näkyvät tässä, jotta mikään ei unohdu.",
        },
      },
      {
        id: "overview-sections",
        selectors: ['[data-admin-tour="overview-sections"]'],
        optionalIfMissing: true,
        placement: "top",
        title: {
          en: "All accessible sections",
          sv: "Alla dina avdelningar",
          fi: "Kaikki sallitut osiot",
        },
        body: {
          en: "Quick directory of every content and community module your account can manage, with item counts at a glance.",
          sv: "Snabböversikt över alla innehålls- och gemenskapsmoduler ditt konto får hantera, med aktuella antal.",
          fi: "Pikanäkymä kaikkiin sisältö- ja yhteisömoduuleihin, joita tilisi voi hallita, määrineen.",
        },
      },
    ],
  },
  {
    prefix: "/admin/events",
    label: "Events",
    group: "Workspace",
    summary: {
      en: "Create and publish association events, control member/public signup windows, customize registration forms, and manage attendees and waitlists.",
      sv: "Skapa och publicera föreningsevenemang, styr anmälningstider för medlemmar och övriga, bygg anmälningsformulär och hantera anmälda och kölistor.",
      fi: "Luo ja julkaise yhdistyksen tapahtumia, hallitse ilmoittautumisaikoja, mukauta ilmoittautumislomakkeita ja hallinnoi osallistujia ja jonotuslistoja.",
    },
    sections: {
      en: [
        "Create and edit events, manage registration fields, and open attendees from the change page tabs.",
      ],
      sv: [
        "Skapa och redigera evenemang, hantera anmälningsfält och öppna anmälda från flikarna på redigeringssidan.",
      ],
      fi: [
        "Luo ja muokkaa tapahtumia, hallitse ilmoittautumiskenttiä ja avaa ilmoittautuneet muokkaussivun välilehdistä.",
      ],
    },
    tasks: [
      {
        id: "events-create-publish",
        title: {
          en: "Create and publish a new event",
          sv: "Skapa och publicera ett nytt evenemang",
          fi: "Luo ja julkaise uusi tapahtuma",
        },
        steps: {
          en: [
            "Click New event in the top-right header.",
            "Fill in the Swedish title and URL slug, then switch the SV / EN / FI language tabs to add English and Finnish descriptions.",
            "Set start/end dates and signup open/close times (all in Europe/Helsinki time).",
            "Choose a publication date (now to publish immediately, a future time to schedule, or leave blank to keep as a draft) and save.",
          ],
          sv: [
            "Klicka på Nytt evenemang längst upp till höger.",
            "Fyll i svensk titel och URL-slug, och byt sedan mellan språkflikarna SV / EN / FI för engelsk och finsk beskrivning.",
            "Ange start- och sluttid samt när anmälan öppnar och stänger (finsk tid, Europe/Helsinki).",
            "Välj publiceringsdatum (nu för direkt publicering, framtida tid för schemaläggning, eller tomt för utkast) och spara.",
          ],
          fi: [
            "Napsauta Uusi tapahtuma -painiketta yläoikealla.",
            "Täytä ruotsinkielinen otsikko ja URL-tunniste, ja vaihda SV / EN / FI -kielivälilehtiä lisätäksesi englannin- ja suomenkieliset kuvaukset.",
            "Aseta alku- ja loppuaika sekä ilmoittautumisen aukeamis- ja sulkeutumisajat (Suomen aika, Europe/Helsinki).",
            "Valitse julkaisuaika (nyt heti julkaisua varten, tuleva aika ajastukseen tai tyhjä luonnokselle) ja tallenna.",
          ],
        },
      },
      {
        id: "events-custom-fields",
        title: {
          en: "Add custom registration questions (diet, avec, song wishes)",
          sv: "Lägg till egna anmälningsfrågor (diet, avec, sångönskemål)",
          fi: "Lisää mukautettuja ilmoittautumiskysymyksiä (ruokavalio, avec)",
        },
        steps: {
          en: [
            "Open the event from the list and switch to the Registration fields tab.",
            "Add text, checkbox, or choice fields, mark required questions, and choose whether answers appear on the public attendee list.",
          ],
          sv: [
            "Öppna evenemanget från listan och växla till fliken Anmälningsfält.",
            "Lägg till textfält, kryssrutor eller rullistor, markera obligatoriska frågor och välj om svaren ska synas på den publika deltagarlistan.",
          ],
          fi: [
            "Avaa tapahtuma luettelosta ja siirry Ilmoittautumiskentät-välilehdelle.",
            "Lisää teksti-, valintaruutu- tai monivalintakenttiä, merkitse pakolliset kentät ja valitse näkyvätkö vastaukset julkisella osallistujalistalla.",
          ],
        },
      },
      {
        id: "events-manage-attendees",
        title: {
          en: "View, edit, or export attendees and waitlists",
          sv: "Hantera och exportera anmälda och kölistan",
          fi: "Hallitse ja vie ilmoittautuneita ja jonotuslistaa",
        },
        steps: {
          en: [
            "Open the event and switch to the Attendees tab (or click the attendee count link directly from the events list).",
            "Search attendees, inspect waitlist spots, edit answers, cancel registrations, or export CSV/spreadsheets from the Attendees view.",
          ],
          sv: [
            "Öppna evenemanget och gå till fliken Anmälda (eller klicka direkt på deltagarantalet i evenemangslistan).",
            "Sök bland anmälda, kontrollera köplatser, redigera svar, avboka anmälningar eller exportera CSV.",
          ],
          fi: [
            "Avaa tapahtuma ja siirry Ilmoittautuneet-välilehdelle (tai klikkaa osallistujamäärää suoraan luettelosta).",
            "Hae osallistujia, tarkista jonotuspaikat, muokkaa vastauksia, peru ilmoittautumisia tai vie CSV-tiedosto.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Set Max participants to 0 for unlimited capacity. When full, extra signups automatically enter the waitlist.",
        "Staggered signup lets members register before non-members, or hides the event from freshmen (gulisar) when needed.",
        "Publishing or unpublishing multiple events at once works via row checkboxes on the list screen.",
        "If Billing is enabled and configured for the event, you can export its invoice CSV right from the events list.",
      ],
      sv: [
        "Sätt max antal deltagare till 0 för obegränsat antal platser. När evenemanget är fullt hamnar nya anmälningar automatiskt på kölistan.",
        "Du kan öppna anmälan tidigare för medlemmar än för övriga, eller dölja evenemanget för gulisar vid behov.",
        "Kryssrutorna i listan låter dig publicera eller avpublicera flera evenemang samtidigt.",
        "Om fakturering är konfigurerad för evenemanget kan du exportera faktura-CSV direkt från listan.",
      ],
      fi: [
        "Aseta osallistujarajaksi 0, jos paikkoja on rajoittamattomasti. Kun tapahtuma täyttyy, ylimääräiset siirtyvät automaattisesti jonoon.",
        "Porrastettu ilmoittautuminen antaa jäsenten ilmoittautua ennen muita, ja tapahtuman voi tarvittaessa piilottaa fukseilta.",
        "Luettelon valintaruuduilla voit julkaista tai piilottaa useita tapahtumia kerralla.",
        "Jos tapahtumalla on laskutusasetus, voit viedä lasku-CSV:n suoraan tapahtumaluettelosta.",
      ],
    },
    permissionsNote: {
      en: "Requires events view permission to browse; separate permissions control creating, editing, publishing, deleting events, and managing registrations.",
      sv: "Kräver läsbehörighet för evenemang; skapande, redigering, publicering, borttagning och anmälningshantering styrs av separata behörigheter.",
      fi: "Vaatii tapahtumien lukuoikeuden; luonti, muokkaus, julkaisu, poisto ja ilmoittautumisten hallinta hallitaan erillisillä oikeuksilla.",
    },
    keywords: [
      "sitz",
      "signup",
      "registration",
      "waitlist",
      "attendees",
      "anmälan",
      "kölista",
      "deltagare",
      "gulisar",
      "ilmoittautuminen",
      "jonotuslista",
      "osallistujat",
      "sitsit",
    ],
  },
  {
    prefix: "/admin/booking",
    label: "Booking",
    group: "Workspace",
    summary: {
      en: "Configure bookable rooms and club spaces, review or cancel bookings, block closure periods, and edit public booking instructions.",
      sv: "Hantera bokningsbara lokaler, granska eller avboka bokningar, lägga in stängningsperioder och redigera bokningsinstruktioner.",
      fi: "Hallitse varattavia tiloja, tarkastele tai peru varauksia, aseta sulkuaikoja ja muokkaa julkisia varausohjeita.",
    },
    sections: {
      en: [
        "Rooms, bookings, and booking instructions have separate pages. Closures live in the room change tabs.",
      ],
      sv: [
        "Rum, bokningar och bokningsinstruktioner har egna sidor. Stängningar finns i flikarna på rummets redigeringssida.",
      ],
      fi: [
        "Tiloilla, tilauksilla ja tilausohjeilla on omat sivut. Sulkuajat ovat tilan muokkaussivun välilehdissä.",
      ],
    },
    tasks: [
      {
        id: "booking-add-room",
        title: {
          en: "Add or edit a bookable room",
          sv: "Lägg till eller redigera en bokningsbar lokal",
          fi: "Lisää tai muokkaa varattavaa tilaa",
        },
        steps: {
          en: [
            "Stay on the Rooms tab and click New room (or open an existing room row).",
            "Set the room name, capacity, active status, and multilingual description, then save.",
          ],
          sv: [
            "Stanna på fliken Rum och klicka på Nytt rum (eller öppna ett befintligt rum).",
            "Ange namn, kapacitet, aktiv-status och flerspråkig beskrivning och spara.",
          ],
          fi: [
            "Pysy Tilat-välilehdellä ja napsauta Uusi tila (tai avaa olemassa oleva tila).",
            "Aseta tilan nimi, kapasiteetti, aktiivisuustila ja monikielinen kuvaus ja tallenna.",
          ],
        },
      },
      {
        id: "booking-closures",
        title: {
          en: "Block dates with room closures",
          sv: "Spärra datum med stängningstider",
          fi: "Estä varaukset sulkuajoilla",
        },
        steps: {
          en: [
            "Open the room's edit page and switch to its Closures tab.",
            "Add a start and end time plus reason so members cannot book during maintenance or private events.",
          ],
          sv: [
            "Öppna rummets redigeringssida och gå till fliken Stängningar.",
            "Lägg till start- och sluttid samt orsak så att ingen kan boka under städning eller privata tillställningar.",
          ],
          fi: [
            "Avaa tilan muokkaussivu ja siirry Sulkuajat-välilehdelle.",
            "Lisää alku- ja loppuaika sekä syy, jotta tilaa ei voi varata huollon tai yksityistilaisuuden aikana.",
          ],
        },
      },
      {
        id: "booking-manage-bookings",
        title: {
          en: "Review or edit member bookings and rules",
          sv: "Granska bokningar och uppdatera bokningsregler",
          fi: "Tarkastele varauksia ja päivitä varausohjeita",
        },
        steps: {
          en: [
            "Use the Bookings tab in the section bar to filter upcoming bookings and click any row to inspect or cancel it.",
            "Use the Settings / Instructions tab to edit the rules shown on the public booking page.",
          ],
          sv: [
            "Gå till fliken Bokningar i flikraden för att filtrera kommande bokningar och klicka på en rad för att ändra eller avboka.",
            "Använd fliken Inställningar för att redigera reglerna som visas på den publika bokningssidan.",
          ],
          fi: [
            "Siirry Varaukset-välilehdelle suodattaaksesi tulevia varauksia ja klikkaa riviä muokataksesi tai peruaksesi sen.",
            "Muokkaa julkisella varaussivulla näkyviä ohjeita Asetukset-välilehdellä.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Marking a room inactive hides it from new public bookings without erasing past booking history.",
        "Booking times are always interpreted in Europe/Helsinki time.",
      ],
      sv: [
        "Ett inaktivt rum döljs för nya bokningar utan att radera tidigare bokningshistorik.",
        "Bokningstider tolkas alltid i finsk tid (Europe/Helsinki).",
      ],
      fi: [
        "Tilan merkitseminen pois käytöstä estää uudet varaukset poistamatta vanhaa varaushistoriaa.",
        "Varausajat tulkitaan aina Suomen ajassa (Europe/Helsinki).",
      ],
    },
    permissionsNote: {
      en: "Separate permissions govern rooms, closures, bookings, and booking instructions.",
      sv: "Separata behörigheter styr rum, stängningar, bokningar och bokningsinstruktioner.",
      fi: "Tiloilla, sulkuajoilla, varauksilla ja varausohjeilla on erilliset käyttöoikeudet.",
    },
    keywords: [
      "room",
      "venue",
      "closure",
      "klubb",
      "lokal",
      "rum",
      "bokning",
      "tila",
      "tilavaraus",
    ],
  },
  {
    prefix: "/admin/attendance",
    label: "Attendance",
    group: "Workspace",
    summary: {
      en: "Track meeting attendance (such as general meetings), link live polls, check in members or non-member guests, and export attendance rolls.",
      sv: "För närvaro vid möten (t.ex. föreningsmöten), koppla omröstningar, pricka av medlemmar och gäster samt exportera närvarolistor.",
      fi: "Seuraa kokousläsnäoloa (esim. yhdistyksen kokoukset), liitä äänestyksiä, kirjaa jäseniä ja vieraita sekä vie läsnäololuetteloita.",
    },
    sections: {
      en: [
        "Create attendance events, link polls, and manage non-member guests from the section tabs.",
      ],
      sv: [
        "Skapa närvarohändelser, koppla omröstningar och hantera gäster (ej medlemmar) från avsnittsflikarna.",
      ],
      fi: [
        "Luo läsnäolotapahtumia, liitä äänestyksiä ja hallitse ei-jäsenvieraita osiovälilehdistä.",
      ],
    },
    tasks: [
      {
        id: "attendance-run-meeting",
        title: {
          en: "Set up and run check-in for a meeting",
          sv: "Förbered och sköt incheckning på ett möte",
          fi: "Valmistele ja hoida kokouksen läsnäolokirjaus",
        },
        steps: {
          en: [
            "Click New attendance event, set the meeting title, slug, and check-in window, and save.",
            "Open the event to record manual check-ins, monitor live check-ins, and review voting eligibility.",
          ],
          sv: [
            "Klicka på Ny närvarohändelse, ange mötestitel, slug och incheckningstid och spara.",
            "Öppna händelsen för att registrera manuell incheckning, följa närvaron i realtid och se röstberättigade.",
          ],
          fi: [
            "Napsauta Uusi läsnäolotapahtuma, anna kokouksen nimi, tunniste ja kirjausaika ja tallenna.",
            "Avaa tapahtuma käsinkirjauksia, reaaliaikaista seurantaa ja äänioikeuden tarkistusta varten.",
          ],
        },
      },
      {
        id: "attendance-polls-guests",
        title: {
          en: "Link polls and register non-member guests",
          sv: "Koppla omröstningar och hantera gäster",
          fi: "Liitä äänestyksiä ja hallitse vieraita",
        },
        steps: {
          en: [
            "Use the Polls tab to attach voting polls to an attendance event.",
            "Use the Guests tab to register visitors without a member account.",
          ],
          sv: [
            "Använd fliken Omröstningar för att koppla omröstningar till en närvarohändelse.",
            "Använd fliken Gäster för att registrera närvarande personer som inte har medlemskonto.",
          ],
          fi: [
            "Käytä Äänestykset-välilehteä liittääksesi äänestyksiä läsnäolotapahtumaan.",
            "Käytä Vieraat-välilehteä kirjataksesi vieraita ilman jäsentiliä.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Only checked-in eligible members are counted when polls are restricted to meeting attendees.",
        "Manual check-ins and guest entries can be recorded at any time from the event's detail screen.",
      ],
      sv: [
        "När omröstningar begränsas till mötesdeltagare räknas bara incheckade behöriga medlemmar.",
        "Manuell incheckning och gäster kan registreras när som helst från händelsens detaljsida.",
      ],
      fi: [
        "Kun äänestykset rajataan kokousosallistujille, vain sisäänkirjatut äänioikeutetut jäsenet lasketaan.",
        "Manuaaliset kirjaukset ja vieraat voidaan lisätä milloin tahansa tapahtuman hallintasivulta.",
      ],
    },
    permissionsNote: {
      en: "Requires attendance permissions; creating events, checking in participants, and managing guests can be granted separately.",
      sv: "Kräver närvarobehörighet; skapande, incheckning och gästhantering kan tilldelas separat.",
      fi: "Vaatii läsnäolo-oikeudet; luonti, sisäänkirjaus ja vieraiden hallinta voidaan myöntää erikseen.",
    },
    keywords: [
      "meeting",
      "check-in",
      "quorum",
      "voting",
      "möte",
      "incheckning",
      "röstning",
      "kokous",
      "läsnäolo",
    ],
  },
];
