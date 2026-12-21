import type { SupportedLocale } from "@associations/schema";
import { getActiveLocale } from "@/platform/i18n";
import {
  type AdminLocalizedLabel,
  deriveAdminAppSegmentLabels,
  deriveAdminGroupLabels,
  deriveAdminNavLabels,
} from "../apps";

type AdminShellCopy = {
  controlPanel: string;
  viewSite: string;
  signOut: string;
  staff: string;
  closeMenu: string;
  openMenu: string;
  switchToLight: string;
  switchToDark: string;
  language: string;
  breadcrumb: string;
  editEvent: string;
  guide: string;
  closeGuide: string;
};

type AdminGuideCopy = {
  title: string;
  onThisPage: string;
  sections: string[];
};

type AdminSharedCopy = {
  filters: string;
  search: string;
  clearFilters: string;
  removeFilter: string;
  dismissNotification: string;
  previous: string;
  next: string;
  pageOf: string;
  dangerZone: string;
  cancel: string;
  deleting: string;
};

export type AdminCopy = {
  shell: AdminShellCopy;
  guide: AdminGuideCopy;
  shared: AdminSharedCopy;
  groups: Record<string, string>;
  nav: Record<string, string>;
  segments: Record<string, string>;
};

/**
 * Shared sub-route URL breadcrumb segments (not owned by a single top-level app).
 * Top-level app segments, nav labels, and sidebar group labels are derived
 * automatically from `src/features/admin/apps.ts`.
 */
const SUBROUTE_SEGMENTS: Readonly<Record<string, AdminLocalizedLabel>> = {
  signatures: { en: "Signatures", sv: "Signaturer", fi: "Allekirjoitukset" },
  settings: { en: "Settings", sv: "Inställningar", fi: "Asetukset" },
  categories: { en: "Categories", sv: "Kategorier", fi: "Kategoriat" },
  new: { en: "New", sv: "Ny", fi: "Uusi" },
  assignments: { en: "Assignments", sv: "Uppdrag", fi: "Tehtävät" },
  bookings: { en: "Bookings", sv: "Bokningar", fi: "Tilaukset" },
  clients: { en: "OAuth clients", sv: "OAuth-klienter", fi: "OAuth-asiakkaat" },
  "feature-disabled": {
    en: "Feature disabled",
    sv: "Funktion inaktiverad",
    fi: "Ominaisuus pois käytöstä",
  },
  guests: { en: "Guests", sv: "Gäster", fi: "Vieraat" },
  history: { en: "History", sv: "Historik", fi: "Historia" },
  invoices: { en: "Invoices", sv: "Fakturor", fi: "Laskut" },
  recipients: { en: "Recipients", sv: "Mottagare", fi: "Vastaanottajat" },
  submissions: { en: "Submissions", sv: "Inskickade", fi: "Vastaukset" },
  tokens: { en: "Tokens", sv: "Token", fi: "Tunnukset" },
  details: { en: "Details", sv: "Detaljer", fi: "Tiedot" },
};

function buildSegments(locale: SupportedLocale): Record<string, string> {
  const out = deriveAdminAppSegmentLabels(locale);
  for (const [segment, label] of Object.entries(SUBROUTE_SEGMENTS)) {
    out[segment] = label[locale];
  }
  return out;
}

const SHELL_CHROME_BY_LOCALE: Record<
  SupportedLocale,
  Pick<AdminCopy, "shell" | "guide" | "shared">
> = {
  en: {
    shell: {
      controlPanel: "Control panel",
      viewSite: "View site",
      signOut: "Sign out",
      staff: "Staff",
      closeMenu: "Close menu",
      openMenu: "Open menu",
      switchToLight: "Switch to light mode",
      switchToDark: "Switch to dark mode",
      language: "Language",
      breadcrumb: "Breadcrumb",
      editEvent: "Edit event",
      guide: "Guide",
      closeGuide: "Close guide",
    },
    guide: {
      title: "How the admin works",
      onThisPage: "On this page",
      sections: [
        "The menu shows only apps your permissions allow.",
        "Search is always visible. Use Filters to narrow a list and remove filters with the chips.",
        "Open a record to edit it; form actions sit in the section footer.",
        "For multilingual content, switch language tabs; only the active language editor is mounted.",
        "Delete actions ask for confirmation in two steps.",
        "Apps disabled for this association show a disabled notice instead of an editor.",
      ],
    },
    shared: {
      filters: "Filters",
      search: "Search",
      clearFilters: "Clear filters",
      removeFilter: "Remove filter",
      dismissNotification: "Dismiss notification",
      previous: "Previous",
      next: "Next",
      pageOf: "Page {page} of {totalPages} ({totalCount} {itemLabel} total)",
      dangerZone: "Danger zone",
      cancel: "Cancel",
      deleting: "Deleting...",
    },
  },
  sv: {
    shell: {
      controlPanel: "Kontrollpanel",
      viewSite: "Visa webbplats",
      signOut: "Logga ut",
      staff: "Admin",
      closeMenu: "Stäng meny",
      openMenu: "Öppna meny",
      switchToLight: "Byt till ljust läge",
      switchToDark: "Byt till mörkt läge",
      language: "Språk",
      breadcrumb: "Brödsmulor",
      editEvent: "Redigera evenemang",
      guide: "Guide",
      closeGuide: "Stäng guide",
    },
    guide: {
      title: "Så här fungerar administrationen",
      onThisPage: "På den här sidan",
      sections: [
        "Menyn visar bara appar som dina behörigheter ger dig tillgång till.",
        "Sökningen är alltid synlig. Använd Filter för att filtrera listan och klicka bort aktiva filter vid behov.",
        "Öppna en rad för att redigera den; spara-knapparna finns längst ner i avsnittet.",
        "För flerspråkigt innehåll byter du språkflikar; bara redigeraren för det aktiva språket laddas.",
        "Radering kräver bekräftelse i två steg.",
        "Appar som är avstängda för föreningen visar ett meddelande istället för en redigerare.",
      ],
    },
    shared: {
      filters: "Filter",
      search: "Sök",
      clearFilters: "Rensa filter",
      removeFilter: "Ta bort filter",
      dismissNotification: "Stäng meddelande",
      previous: "Föregående",
      next: "Nästa",
      pageOf: "Sida {page} av {totalPages} ({totalCount} {itemLabel} totalt)",
      dangerZone: "Riskzon",
      cancel: "Avbryt",
      deleting: "Tar bort...",
    },
  },
  fi: {
    shell: {
      controlPanel: "Hallintapaneeli",
      viewSite: "Näytä sivusto",
      signOut: "Kirjaudu ulos",
      staff: "Henkilökunta",
      closeMenu: "Sulje valikko",
      openMenu: "Avaa valikko",
      switchToLight: "Vaihda vaaleaan tilaan",
      switchToDark: "Vaihda tummaan tilaan",
      language: "Kieli",
      breadcrumb: "Murupolku",
      editEvent: "Muokkaa tapahtumaa",
      guide: "Opas",
      closeGuide: "Sulje opas",
    },
    guide: {
      title: "Näin hallintapaneeli toimii",
      onThisPage: "Tällä sivulla",
      sections: [
        "Valikko näyttää vain ne sovellukset, joihin käyttöoikeutesi riittävät.",
        "Haku näkyy aina. Rajaa luetteloa Suodattimet-painikkeella ja poista suodattimia tunnisteilla.",
        "Avaa tietue muokataksesi sitä; lomakkeen toiminnot ovat osion alatunnisteessa.",
        "Monikielisessä sisällössä vaihda kielivälilehtiä; vain aktiivisen kielen muokkain ladataan.",
        "Poisto vahvistetaan kahdessa vaiheessa.",
        "Yhdistyksessä poistetut käytöstä olevat sovellukset näyttävät ilmoituksen muokkaimen sijaan.",
      ],
    },
    shared: {
      filters: "Suodattimet",
      search: "Hae",
      clearFilters: "Tyhjennä suodattimet",
      removeFilter: "Poista suodatin",
      dismissNotification: "Sulje ilmoitus",
      previous: "Edellinen",
      next: "Seuraava",
      pageOf: "Sivu {page} / {totalPages} ({totalCount} {itemLabel} yhteensä)",
      dangerZone: "Vaaravyöhyke",
      cancel: "Peruuta",
      deleting: "Poistetaan...",
    },
  },
};

function buildAdminCopy(locale: SupportedLocale): AdminCopy {
  const chrome = SHELL_CHROME_BY_LOCALE[locale];
  return {
    ...chrome,
    groups: deriveAdminGroupLabels(locale),
    nav: deriveAdminNavLabels(locale),
    segments: buildSegments(locale),
  };
}

export const ADMIN_COPY_BY_LOCALE: Record<SupportedLocale, AdminCopy> = {
  en: buildAdminCopy("en"),
  sv: buildAdminCopy("sv"),
  fi: buildAdminCopy("fi"),
};

export function getAdminCopy(locale: SupportedLocale): AdminCopy {
  return ADMIN_COPY_BY_LOCALE[locale];
}

export function adminCancelLabel(): string {
  return getAdminCopy(getActiveLocale()).shared.cancel;
}
