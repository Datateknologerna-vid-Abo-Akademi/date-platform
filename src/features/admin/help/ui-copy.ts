import type { SupportedLocale } from "@associations/schema";
import type { AdminPageKind } from "./types";

export { COMMON_PAGE_TOUR_STEPS, SHELL_TOUR_STEPS } from "./tour-steps";

export interface AdminHelpUiCopy {
  buttonLabel: string;
  buttonTitle: string;
  dialogLabel: string;
  close: string;
  shortcutHint: string;
  sideBySideHint: string;
  tabs: {
    guide: string;
    tour: string;
    start: string;
    directory: string;
  };
  pageKinds: Record<AdminPageKind, string>;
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
    backToCurrentPage: string;
    startTour: string;
    backToDirectory: string;
    openAppAndTour: string;
    openAppOnly: string;
    onScreenHeading: string;
    workflowsHeading: string;
    checklistHint: string;
    resetChecklist: string;
    stepsDone: string;
    rulesHeading: string;
    permissionsHeading: string;
    yourAccessHeading: string;
    fullAccessBadge: string;
    readOnlyBadge: string;
    restrictedHint: string;
    lifetimeScopeHint: string;
    relatedHeading: string;
    basicsHeading: string;
    basicsItems: readonly string[];
  };
  start: {
    heading: string;
    subtitle: string;
    tourThisPage: string;
    tourShell: string;
    tourDoneBadge: string;
    starterPathsHeading: string;
    starterPathsSubtitle: string;
    conceptsHeading: string;
    conceptsSubtitle: string;
    openSection: string;
  };
  directory: {
    heading: string;
    subtitle: string;
    searchPlaceholder: string;
    searchLabel: string;
    clearSearch: string;
    suggestedLabel: string;
    matchesLabel: string;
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
    buttonTitle: "Open admin help and visual tour (shortcut: ?)",
    dialogLabel: "Admin help and visual walkthrough",
    close: "Close help",
    shortcutHint: "Press ? anytime to toggle help",
    sideBySideHint: "Keep this panel open while you work on the page.",
    tabs: {
      guide: "Guide",
      tour: "Tour",
      start: "Start here",
      directory: "All apps",
    },
    pageKinds: {
      overview: "Dashboard",
      list: "List view",
      create: "New record",
      detail: "Edit view",
      subpage: "Sub-section",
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
      noTargetsHint: "Everything on this page is explained in the Guide.",
      openGuideLink: "Open step-by-step guide",
    },
    guide: {
      onThisPage: "Current page",
      backToCurrentPage: "Back to current page",
      startTour: "Start visual tour",
      backToDirectory: "All apps",
      openAppAndTour: "Open & tour",
      openAppOnly: "Open page",
      onScreenHeading: "Jump to a spot on this screen",
      workflowsHeading: "Step-by-step tasks",
      checklistHint: "Click any step to check it off as you go.",
      resetChecklist: "Reset",
      stepsDone: "{done}/{total} done",
      rulesHeading: "Good to know",
      permissionsHeading: "Permissions & access",
      yourAccessHeading: "Your access here",
      fullAccessBadge: "Full access",
      readOnlyBadge: "Read-only",
      restrictedHint:
        "Missing a button? Locked actions are outside your staff group. Ask a board admin to adjust your group in Settings > Groups.",
      lifetimeScopeHint:
        "Your account is scoped to lifetime members only, so adding new members and editing staff groups are locked.",
      relatedHeading: "Related sections",
      basicsHeading: "Admin fundamentals",
      basicsItems: [
        "All event and publication dates use Europe/Helsinki time.",
        "Saving changes updates the live site immediately; drafts stay hidden until published.",
        "Delete controls always ask for a second confirmation before anything is removed.",
        "If a button or app is missing, your staff group does not have that permission or the feature is disabled for this association.",
      ],
    },
    start: {
      heading: "New to the admin panel?",
      subtitle:
        "Take a quick visual tour or pick one of the common board workflows your account can access.",
      tourThisPage: "Tour this page",
      tourShell: "Tour admin layout",
      tourDoneBadge: "Completed",
      starterPathsHeading: "Quick-start workflows for your role",
      starterPathsSubtitle: "Only paths matching your account's permissions are shown.",
      conceptsHeading: "How things work here",
      conceptsSubtitle: "Six essentials that save time on your first week.",
      openSection: "Open",
    },
    directory: {
      heading: "All admin guides",
      subtitle:
        "Search tasks, rules, or sections your account can access, or jump straight into a visual tour.",
      searchPlaceholder: "Search topics (e.g. waitlist, reset 2fa, invoice csv, menu)...",
      searchLabel: "Search admin guides",
      clearSearch: "Clear search",
      suggestedLabel: "Popular topics",
      matchesLabel: "Matches",
      noResults: "No matching guides found for your account.",
      currentBadge: "Current",
      readGuide: "Read guide",
      openAndTour: "Open & tour",
      shellTourCta: "Tour admin layout",
    },
  },
  sv: {
    buttonLabel: "Hjälp",
    buttonTitle: "Öppna adminhjälp och visuell guide (genväg: ?)",
    dialogLabel: "Hjälp och visuell genomgång för administrationen",
    close: "Stäng hjälp",
    shortcutHint: "Tryck ? när som helst för att öppna hjälpen",
    sideBySideHint: "Låt panelen vara öppen medan du jobbar på sidan.",
    tabs: {
      guide: "Guide",
      tour: "Rundtur",
      start: "Kom igång",
      directory: "Alla appar",
    },
    pageKinds: {
      overview: "Startsida",
      list: "Listvy",
      create: "Ny post",
      detail: "Redigeringsvy",
      subpage: "Underflik",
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
      noTargetsHint: "Allt på den här sidan förklaras i guiden.",
      openGuideLink: "Öppna steg-för-steg-guide",
    },
    guide: {
      onThisPage: "Aktuell sida",
      backToCurrentPage: "Tillbaka till aktuell sida",
      startTour: "Starta visuell guide",
      backToDirectory: "Alla appar",
      openAppAndTour: "Öppna & visa",
      openAppOnly: "Öppna sida",
      onScreenHeading: "Peka ut på den här sidan",
      workflowsHeading: "Steg-för-steg",
      checklistHint: "Klicka på ett steg för att bocka av det medan du jobbar.",
      resetChecklist: "Nollställ",
      stepsDone: "{done}/{total} klara",
      rulesHeading: "Bra att veta",
      permissionsHeading: "Behörigheter och åtkomst",
      yourAccessHeading: "Din åtkomst här",
      fullAccessBadge: "Full åtkomst",
      readOnlyBadge: "Endast läsning",
      restrictedHint:
        "Saknas en knapp? Låsta åtgärder ingår inte i din admingrupp. Be en styrelseadmin uppdatera gruppen under Inställningar > Grupper.",
      lifetimeScopeHint:
        "Ditt konto är begränsat till eviga medlemmar, så att skapa medlemmar och ändra admingrupper är låst.",
      relatedHeading: "Relaterade avdelningar",
      basicsHeading: "Grunderna i kontrollpanelen",
      basicsItems: [
        "Alla datum och klockslag för evenemang och publicering använder finsk tid (Europe/Helsinki).",
        "Sparade ändringar syns direkt på webbplatsen; utkast hålls dolda tills de publiceras.",
        "Radering kräver alltid en andra bekräftelse innan något tas bort.",
        "Om en knapp eller app saknas beror det på att din admingrupp saknar den behörigheten eller att funktionen är avstängd för föreningen.",
      ],
    },
    start: {
      heading: "Ny i kontrollpanelen?",
      subtitle:
        "Ta en kort visuell rundtur eller följ något av styrelsens vanligaste arbetsflöden.",
      tourThisPage: "Visa denna sida",
      tourShell: "Visa gränssnittet",
      tourDoneBadge: "Klar",
      starterPathsHeading: "Snabbstarter för din roll",
      starterPathsSubtitle: "Bara arbetsflöden som ditt konto har behörighet till visas.",
      conceptsHeading: "Så funkar kontrollpanelen",
      conceptsSubtitle: "Sex grunder som sparar tid första veckan.",
      openSection: "Öppna",
    },
    directory: {
      heading: "Alla adminguider",
      subtitle:
        "Sök bland uppgifter, regler och avdelningar du har åtkomst till, eller starta en visuell guide.",
      searchPlaceholder: "Sök ämne (t.ex. kölista, 2fa, faktura csv, meny)...",
      searchLabel: "Sök adminguider",
      clearSearch: "Rensa sökning",
      suggestedLabel: "Vanliga sökningar",
      matchesLabel: "Träffar",
      noResults: "Inga matchande guider hittades för ditt konto.",
      currentBadge: "Här är du",
      readGuide: "Läs guide",
      openAndTour: "Öppna & visa",
      shellTourCta: "Visa gränssnittet",
    },
  },
  fi: {
    buttonLabel: "Ohje",
    buttonTitle: "Avaa hallintaohje ja visuaalinen opastus (pikanäppäin: ?)",
    dialogLabel: "Hallintapaneelin ohje ja visuaalinen opastus",
    close: "Sulje ohje",
    shortcutHint: "Paina ? milloin tahansa avataksesi ohjeen",
    sideBySideHint: "Pidä paneeli auki samalla kun työskentelet sivulla.",
    tabs: {
      guide: "Ohjeet",
      tour: "Opastus",
      start: "Aloita tästä",
      directory: "Sovellukset",
    },
    pageKinds: {
      overview: "Yleiskuva",
      list: "Luettelo",
      create: "Uusi tietue",
      detail: "Muokkausnäkymä",
      subpage: "Aliosio",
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
      noTargetsHint: "Kaikki tämän sivun toiminnot selitetään ohjeessa.",
      openGuideLink: "Avaa vaiheittaiset ohjeet",
    },
    guide: {
      onThisPage: "Nykyinen sivu",
      backToCurrentPage: "Takaisin nykyiselle sivulle",
      startTour: "Aloita visuaalinen opastus",
      backToDirectory: "Kaikki sovellukset",
      openAppAndTour: "Avaa & opasta",
      openAppOnly: "Avaa sivu",
      onScreenHeading: "Korosta kohta tällä sivulla",
      workflowsHeading: "Vaiheittaiset ohjeet",
      checklistHint: "Klikkaa vaihetta merkitäksesi sen tehdyksi.",
      resetChecklist: "Nollaa",
      stepsDone: "{done}/{total} tehty",
      rulesHeading: "Hyvä tietää",
      permissionsHeading: "Käyttöoikeudet ja näkyvyys",
      yourAccessHeading: "Omat oikeutesi täällä",
      fullAccessBadge: "Täydet oikeudet",
      readOnlyBadge: "Vain luku",
      restrictedHint:
        "Puuttuuko painike? Lukitut toiminnot eivät kuulu ryhmällesi. Pyydä hallituksen ylläpitäjää päivittämään ryhmäsi kohdassa Asetukset > Ryhmät.",
      lifetimeScopeHint:
        "Tilisi on rajattu vain ainaisjäseniin, joten uusien jäsenten luonti ja ryhmien muokkaus on lukittu.",
      relatedHeading: "Liittyvät osiot",
      basicsHeading: "Hallintapaneelin perusteet",
      basicsItems: [
        "Kaikki tapahtuma- ja julkaisuajat käyttävät Suomen aikaa (Europe/Helsinki).",
        "Tallennetut muutokset päivittyvät sivustolle heti; luonnokset pysyvät piilossa julkaisuun asti.",
        "Poistotoiminnot pyytävät aina toisen vahvistuksen ennen tietojen poistamista.",
        "Jos painike tai sovellus puuttuu, ryhmältäsi puuttuu kyseinen oikeus tai ominaisuus ei ole käytössä yhdistykselle.",
      ],
    },
    start: {
      heading: "Uusi hallintapaneelissa?",
      subtitle: "Käy läpi nopea visuaalinen opastus tai valitse yleinen roolisi työnkulku.",
      tourThisPage: "Esittele tämä sivu",
      tourShell: "Esittele käyttöliittymä",
      tourDoneBadge: "Suoritettu",
      starterPathsHeading: "Pikastartit roolillesi",
      starterPathsSubtitle: "Vain tilisi oikeuksiin sopivat työnkulut näytetään.",
      conceptsHeading: "Näin hallintapaneeli toimii",
      conceptsSubtitle: "Kuusi perusasiaa, jotka säästävät aikaa ensimmäisellä viikolla.",
      openSection: "Avaa",
    },
    directory: {
      heading: "Kaikki hallintaohjeet",
      subtitle:
        "Hae tehtäviä, sääntöjä tai osioita, joihin tililläsi on oikeus, tai aloita visuaalinen opastus.",
      searchPlaceholder: "Hae aihetta (esim. jonotuslista, 2fa, lasku csv, valikko)...",
      searchLabel: "Hae hallintaohjeita",
      clearSearch: "Tyhjennä haku",
      suggestedLabel: "Suositut aiheet",
      matchesLabel: "Osumat",
      noResults: "Tilillesi ei löytynyt hakua vastaavia ohjeita.",
      currentBadge: "Nykyinen",
      readGuide: "Lue ohje",
      openAndTour: "Avaa & opasta",
      shellTourCta: "Esittele käyttöliittymä",
    },
  },
};
