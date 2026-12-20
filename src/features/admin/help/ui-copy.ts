import type { SupportedLocale } from "@associations/schema";
import type { AdminTourStepDefinition } from "./types";

export interface AdminHelpUiCopy {
  buttonLabel: string;
  buttonTitle: string;
  dialogLabel: string;
  close: string;
  tabs: {
    tour: string;
    guide: string;
    directory: string;
  };
  tour: {
    stepOf: string;
    previous: string;
    next: string;
    finish: string;
    shellTourButton: string;
    pageTourButton: string;
    tipLabel: string;
    keyboardHint: string;
    noTargetsHint: string;
    openGuideLink: string;
  };
  guide: {
    onThisPage: string;
    startTour: string;
    backToDirectory: string;
    openAppAndTour: string;
    workflowsHeading: string;
    rulesHeading: string;
    permissionsHeading: string;
    basicsHeading: string;
    basicsItems: readonly string[];
  };
  directory: {
    heading: string;
    subtitle: string;
    searchPlaceholder: string;
    searchLabel: string;
    noResults: string;
    currentBadge: string;
    readGuide: string;
    openAndTour: string;
    shellTourCta: string;
  };
}

export const ADMIN_HELP_UI_COPY: Record<SupportedLocale, AdminHelpUiCopy> = {
  en: {
    buttonLabel: "Help",
    buttonTitle: "Open visual admin help",
    dialogLabel: "Admin visual help and walkthrough",
    close: "Close help",
    tabs: {
      tour: "Tour",
      guide: "Guide",
      directory: "All apps",
    },
    tour: {
      stepOf: "Step {current} of {total}",
      previous: "Back",
      next: "Next",
      finish: "Done",
      shellTourButton: "Tour admin layout",
      pageTourButton: "Tour this page",
      tipLabel: "Tip",
      keyboardHint: "Arrow keys to step, Esc to close",
      noTargetsHint: "Everything on this page is explained below.",
      openGuideLink: "Read full how-to guide",
    },
    guide: {
      onThisPage: "Current page",
      startTour: "Start visual tour",
      backToDirectory: "All apps",
      openAppAndTour: "Open page & tour",
      workflowsHeading: "Step-by-step tasks",
      rulesHeading: "Good to know",
      permissionsHeading: "Permissions & access",
      basicsHeading: "Admin fundamentals",
      basicsItems: [
        "All event and publication dates use Europe/Helsinki time.",
        "Saving changes updates the live site immediately; drafts stay hidden until published.",
        "Delete controls always ask for a second confirmation before anything is removed.",
        "If a button or app is missing, your staff group does not have that permission or the feature is disabled for this association.",
      ],
    },
    directory: {
      heading: "All admin guides",
      subtitle:
        "Search any task or section your account can access, or jump straight into its visual tour.",
      searchPlaceholder: "Search topics (e.g. waitlist, invoice, menu, GDPR, 2FA)...",
      searchLabel: "Search admin guides",
      noResults: "No matching guides found for your account.",
      currentBadge: "Current",
      readGuide: "Read guide",
      openAndTour: "Open & tour",
      shellTourCta: "Tour the admin shell",
    },
  },
  sv: {
    buttonLabel: "Hjälp",
    buttonTitle: "Öppna visuell adminhjälp",
    dialogLabel: "Visuell hjälp och genomgång för administrationen",
    close: "Stäng hjälp",
    tabs: {
      tour: "Rundtur",
      guide: "Guide",
      directory: "Alla appar",
    },
    tour: {
      stepOf: "Steg {current} av {total}",
      previous: "Tillbaka",
      next: "Nästa",
      finish: "Klar",
      shellTourButton: "Visa gränssnittet",
      pageTourButton: "Visa denna sida",
      tipLabel: "Tips",
      keyboardHint: "Piltangenter för steg, Esc för att stänga",
      noTargetsHint: "Allt på den här sidan förklaras nedan.",
      openGuideLink: "Läs fullständiga instruktioner",
    },
    guide: {
      onThisPage: "Aktuell sida",
      startTour: "Starta visuell guide",
      backToDirectory: "Alla appar",
      openAppAndTour: "Öppna sida & guide",
      workflowsHeading: "Steg-för-steg",
      rulesHeading: "Bra att veta",
      permissionsHeading: "Behörigheter och åtkomst",
      basicsHeading: "Grunderna i kontrollpanelen",
      basicsItems: [
        "Alla datum och klockslag för evenemang och publicering använder finsk tid (Europe/Helsinki).",
        "Sparade ändringar syns direkt på webbplatsen; utkast hålls dolda tills de publiceras.",
        "Radering kräver alltid en andra bekräftelse innan något tas bort.",
        "Om en knapp eller app saknas beror det på att din admingrupp saknar den behörigheten eller att funktionen är avstängd för föreningen.",
      ],
    },
    directory: {
      heading: "Alla adminguider",
      subtitle:
        "Sök bland uppgifter och avdelningar du har åtkomst till, eller hoppa direkt till en visuell guide.",
      searchPlaceholder: "Sök ämne (t.ex. kölista, faktura, meny, GDPR, 2FA)...",
      searchLabel: "Sök adminguider",
      noResults: "Inga matchande guider hittades för ditt konto.",
      currentBadge: "Här är du",
      readGuide: "Läs guide",
      openAndTour: "Öppna & visa",
      shellTourCta: "Visa kontrollpanelens grunder",
    },
  },
  fi: {
    buttonLabel: "Ohje",
    buttonTitle: "Avaa visuaalinen hallintaohje",
    dialogLabel: "Hallintapaneelin visuaalinen ohje ja opastus",
    close: "Sulje ohje",
    tabs: {
      tour: "Opastus",
      guide: "Ohjeet",
      directory: "Sovellukset",
    },
    tour: {
      stepOf: "Vaihe {current} / {total}",
      previous: "Edellinen",
      next: "Seuraava",
      finish: "Valmis",
      shellTourButton: "Esittele käyttöliittymä",
      pageTourButton: "Esittele tämä sivu",
      tipLabel: "Vinkki",
      keyboardHint: "Nuolinäppäimillä vaiheet, Esc sulkee",
      noTargetsHint: "Kaikki tämän sivun toiminnot selitetään alla.",
      openGuideLink: "Lue täydet ohjeet",
    },
    guide: {
      onThisPage: "Nykyinen sivu",
      startTour: "Aloita visuaalinen opastus",
      backToDirectory: "Kaikki sovellukset",
      openAppAndTour: "Avaa sivu & opastus",
      workflowsHeading: "Vaiheittaiset ohjeet",
      rulesHeading: "Hyvä tietää",
      permissionsHeading: "Käyttöoikeudet ja näkyvyys",
      basicsHeading: "Hallintapaneelin perusteet",
      basicsItems: [
        "Kaikki tapahtuma- ja julkaisuajat käyttävät Suomen aikaa (Europe/Helsinki).",
        "Tallennetut muutokset päivittyvät sivustolle heti; luonnokset pysyvät piilossa julkaisuun asti.",
        "Poistotoiminnot pyytävät aina toisen vahvistuksen ennen tietojen poistamista.",
        "Jos painike tai sovellus puuttuu, ryhmältäsi puuttuu kyseinen oikeus tai ominaisuus ei ole käytössä yhdistykselle.",
      ],
    },
    directory: {
      heading: "Kaikki hallintaohjeet",
      subtitle:
        "Hae tehtäviä tai osioita, joihin tililläsi on oikeus, tai siirry suoraan visuaaliseen opastukseen.",
      searchPlaceholder: "Hae aihetta (esim. jonotuslista, lasku, valikko, GDPR, 2FA)...",
      searchLabel: "Hae hallintaohjeita",
      noResults: "Tilillesi ei löytynyt hakua vastaavia ohjeita.",
      currentBadge: "Nykyinen",
      readGuide: "Lue ohje",
      openAndTour: "Avaa & opasta",
      shellTourCta: "Esittele hallintapaneelin perusteet",
    },
  },
};

/**
 * Reusable visual tour steps for the admin shell chrome (sidebar, breadcrumbs,
 * language, theme, help trigger). Used on the Overview tour and whenever the
 * user clicks "Tour admin layout".
 */
export const SHELL_TOUR_STEPS: readonly AdminTourStepDefinition[] = [
  {
    id: "shell-sidebar",
    selectors: ['[data-admin-tour="sidebar"]'],
    requiresSidebar: true,
    placement: "right",
    title: {
      en: "Navigation menu",
      sv: "Navigeringsmenyn",
      fi: "Navigaatiovalikko",
    },
    body: {
      en: "Every section you can manage is grouped here under Workspace, Content, Community, Finance, and Settings. Only apps enabled for your association and granted to your staff group appear.",
      sv: "Alla avdelningar du kan hantera är grupperade här under Arbetsyta, Innehåll, Gemenskap, Ekonomi och Inställningar. Bara appar som är aktiverade för föreningen och tillåtna för din admingrupp visas.",
      fi: "Kaikki hallittavat osiot on ryhmitelty tänne: Työtila, Sisältö, Yhteisö, Talous ja Asetukset. Vain yhdistykselle käytössä olevat ja ryhmällesi sallitut sovellukset näkyvät.",
    },
    tip: {
      en: "At the bottom of the sidebar you can jump straight to the public site or sign out.",
      sv: "Längst ner i sidomenyn kan du hoppa direkt till den publika webbplatsen eller logga ut.",
      fi: "Sivupalkin alareunasta pääset suoraan julkiselle sivustolle tai kirjautumaan ulos.",
    },
  },
  {
    id: "shell-breadcrumbs",
    selectors: ['[data-admin-tour="breadcrumbs"]'],
    placement: "bottom",
    title: {
      en: "Breadcrumbs show where you are",
      sv: "Brödsmulorna visar var du är",
      fi: "Murupolku näyttää sijaintisi",
    },
    body: {
      en: "Use the breadcrumb trail to see which section or record you have open and to jump back up to a parent list in one click.",
      sv: "Använd brödsmulorna för att se vilken avdelning eller post du har öppen och för att hoppa tillbaka till listan med ett klick.",
      fi: "Murupolku näyttää avoimen osion tai tietueen ja vie yhdellä klikkauksella takaisin luetteloon.",
    },
  },
  {
    id: "shell-locale",
    selectors: ['[data-admin-tour="locale-switcher"]'],
    placement: "bottom",
    title: {
      en: "Switch admin language",
      sv: "Byt språk i kontrollpanelen",
      fi: "Vaihda hallintapaneelin kieli",
    },
    body: {
      en: "Choose Svenska, English, or Suomi for the admin interface and help guides. This changes only your interface language, not the public site's saved translations.",
      sv: "Välj Svenska, English eller Suomi för själva kontrollpanelen och hjälptexterna. Detta ändrar bara ditt gränssnittsspråk, inte innehållet på webbplatsen.",
      fi: "Valitse Svenska, English tai Suomi käyttöliittymälle ja ohjeille. Tämä muuttaa vain omaa näkymääsi, ei sivustolle tallennettuja käännöksiä.",
    },
  },
  {
    id: "shell-theme",
    selectors: ['[data-admin-tour="theme-toggle"]'],
    placement: "bottom",
    title: {
      en: "Light or dark mode",
      sv: "Ljust eller mörkt läge",
      fi: "Vaalea tai tumma tila",
    },
    body: {
      en: "Toggle between light and dark themes for the admin panel. Your preference is saved in your browser for future visits.",
      sv: "Växla mellan ljust och mörkt tema för kontrollpanelen. Ditt val sparas i webbläsaren till nästa gång.",
      fi: "Vaihda hallintapaneelin vaalean ja tumman teeman välillä. Valinta tallentuu selaimeesi.",
    },
  },
  {
    id: "shell-help-button",
    selectors: ['[data-admin-tour="help-button"]'],
    placement: "bottom",
    title: {
      en: "Contextual help is always one click away",
      sv: "Hjälpen finns alltid ett klick bort",
      fi: "Ohje on aina yhden klikkauksen päässä",
    },
    body: {
      en: "Press this question mark button on any admin page to highlight how that screen works, read step-by-step tasks, or search guides for every other app.",
      sv: "Tryck på frågetecknet på vilken adminsida som helst för att få en visuell genomgång av sidan, läsa steg-för-steg-instruktioner eller söka bland alla appar.",
      fi: "Paina tätä kysymysmerkkiä millä tahansa hallintasivulla saadaksesi visuaalisen opastuksen, vaiheittaiset ohjeet tai haun kaikkiin sovelluksiin.",
    },
  },
];

/**
 * Reusable live-element tour steps automatically attached when matching
 * standard admin primitives are mounted on a list, create, or edit page.
 */
export const COMMON_PAGE_TOUR_STEPS: readonly AdminTourStepDefinition[] = [
  {
    id: "page-actions",
    selectors: ['[data-admin-tour="page-actions"]'],
    pageKinds: ["list", "subpage"],
    optionalIfMissing: true,
    placement: "bottom",
    title: {
      en: "Primary actions",
      sv: "Huvudåtgärder",
      fi: "Päätoiminnot",
    },
    body: {
      en: "Use the action buttons in the top-right of the header to create a new record, open settings, or export data for this section.",
      sv: "Använd knapparna längst upp till höger i sidhuvudet för att skapa en ny post, öppna inställningar eller exportera data.",
      fi: "Otsikon oikean reunan painikkeilla luot uuden tietueen, avaat asetukset tai viet tietoja.",
    },
  },
  {
    id: "section-tabs",
    selectors: [
      '[data-admin-tour="section-tabs"]',
      "main nav[aria-label]",
      'main [role="tablist"]:not([data-admin-tour="language-tabs"])',
    ],
    optionalIfMissing: true,
    placement: "bottom",
    title: {
      en: "Switch between sub-sections",
      sv: "Växla mellan flikar",
      fi: "Vaihda aliosioiden välillä",
    },
    body: {
      en: "This app organizes related workflows into tabs here. Switch tabs to jump between main records, linked items, or section settings.",
      sv: "Den här appen delar upp relaterade arbetsflöden i flikar här. Byt flik för att hoppa mellan poster, kopplade objekt eller inställningar.",
      fi: "Tämä sovellus jakaa liittyvät työnkulut välilehtiin tässä. Vaihda välilehteä siirtyäksesi tietueiden, liitettyjen kohteiden ja asetusten välillä.",
    },
  },
  {
    id: "filter-bar",
    selectors: ['[data-admin-tour="filter-bar"]'],
    pageKinds: ["list", "subpage"],
    optionalIfMissing: true,
    placement: "bottom",
    title: {
      en: "Search and filter the list",
      sv: "Sök och filtrera listan",
      fi: "Hae ja suodata luetteloa",
    },
    body: {
      en: "Type in the search box and press Enter (or Search) to narrow results. Open Filters for status, date, or category filters; active filters appear as removable chips below.",
      sv: "Skriv i sökfältet och tryck Enter (eller Sök) för att begränsa listan. Öppna Filter för status-, datum- eller kategorifilter; aktiva filter visas som brickor som du kan klicka bort.",
      fi: "Kirjoita hakukenttään ja paina Enter (tai Hae). Avaa Suodattimet tila-, päiväys- tai kategoriasuodattimia varten; aktiiviset suodattimet näkyvät poistettavina tunnisteina.",
    },
  },
  {
    id: "records-table",
    selectors: ['[data-admin-tour="records-list"]', "main table"],
    pageKinds: ["list", "subpage"],
    optionalIfMissing: true,
    placement: "top",
    title: {
      en: "Open a row to edit",
      sv: "Öppna en rad för att redigera",
      fi: "Avaa rivi muokataksesi",
    },
    body: {
      en: "Click any row (or its Edit button) to open the full edit screen. Checkboxes, when shown, unlock bulk actions for multiple items at once.",
      sv: "Klicka på en rad (eller Redigera-knappen) för att öppna redigeringssidan. Kryssrutor, när de visas, låser upp massåtgärder för flera poster samtidigt.",
      fi: "Klikkaa mitä tahansa riviä (tai Muokkaa-painiketta) avataksesi muokkaussivun. Valintaruudut, kun niitä on, avaavat joukkotoiminnot usealle riville kerralla.",
    },
  },
  {
    id: "language-tabs",
    selectors: ['[data-admin-tour="language-tabs"]'],
    pageKinds: ["create", "detail", "subpage"],
    optionalIfMissing: true,
    placement: "bottom",
    title: {
      en: "Multilingual editing (SV / EN / FI)",
      sv: "Flerspråkig redigering (SV / EN / FI)",
      fi: "Monikielinen muokkaus (SV / EN / FI)",
    },
    body: {
      en: "Switch between Svenska, English, and Suomi here. A green checkmark shows which languages already have text filled in. Your changes in each tab are kept until you click Save.",
      sv: "Växla mellan Svenska, English och Suomi här. En grön bock visar vilka språk som redan har text ifylld. Ändringar i varje flik sparas i formuläret tills du klickar på Spara.",
      fi: "Vaihda Svenska-, English- ja Suomi-kielten välillä tästä. Vihreä merkki kertoo, missä kielissä on jo tekstiä. Kunkin välilehden muutokset säilyvät lomakkeessa tallennukseen asti.",
    },
  },
  {
    id: "rich-editor",
    selectors: ['[data-admin-tour="rich-editor"]'],
    pageKinds: ["create", "detail", "subpage"],
    optionalIfMissing: true,
    placement: "top",
    title: {
      en: "Rich text editor & images",
      sv: "Textredigerare och bilder",
      fi: "Tekstieditori ja kuvat",
    },
    body: {
      en: "Format headings, lists, links, and tables with the toolbar, or paste/upload images directly into the body. All HTML is automatically sanitized before appearing on the public site.",
      sv: "Formatera rubriker, listor, länkar och tabeller med verktygsfältet, eller klistra in och ladda upp bilder direkt i texten. All HTML tvättas automatiskt innan den visas publikt.",
      fi: "Muotoile otsikot, listat, linkit ja taulukot työkalupalkilla tai liitä ja lataa kuvia suoraan tekstiin. Kaikki HTML puhdistetaan automaattisesti ennen julkaisua.",
    },
  },
  {
    id: "save-footer",
    selectors: ['[data-admin-tour="save-bar"]', "main form button[type='submit']"],
    pageKinds: ["create", "detail", "subpage"],
    optionalIfMissing: true,
    placement: "top",
    title: {
      en: "Save your changes",
      sv: "Spara dina ändringar",
      fi: "Tallenna muutokset",
    },
    body: {
      en: "Nothing is written to the database until you click the save button at the bottom of the form or section. Watch the confirmation banner at the top of the page after saving.",
      sv: "Ingenting skrivs till databasen förrän du klickar på spara-knappen längst ner i formuläret eller avsnittet. Håll utkik efter bekräftelserutan högst upp efteråt.",
      fi: "Mitään ei tallenneta tietokantaan ennen kuin napsautat tallennuspainiketta lomakkeen tai osion alareunassa. Tarkista sivun yläreunan vahvistusilmoitus tallennuksen jälkeen.",
    },
  },
  {
    id: "danger-zone",
    selectors: ['[data-admin-tour="danger-zone"]'],
    pageKinds: ["detail", "subpage"],
    optionalIfMissing: true,
    placement: "top",
    title: {
      en: "Two-step delete protection",
      sv: "Radering i två steg",
      fi: "Kaksivaiheinen poiston vahvistus",
    },
    body: {
      en: "Destructive actions live down here in the Danger zone. Clicking Delete opens a confirmation prompt first, so an accidental click can never erase data.",
      sv: "Destruktiva åtgärder finns här nere i riskzonen. Första klicket på Ta bort visar en bekräftelsefråga, så ett misstag kan aldrig radera något direkt.",
      fi: "Poistotoiminnot sijaitsevat täällä vaaravyöhykkeessä. Ensimmäinen napsautus avaa vahvistuksen, joten vahinkoklikkaus ei poista tietoja.",
    },
  },
];
