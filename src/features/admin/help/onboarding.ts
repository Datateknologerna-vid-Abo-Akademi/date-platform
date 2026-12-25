import type {
  AdminHelpConcept,
  AdminHelpEntry,
  AdminHelpSearchChip,
  AdminHelpStarterPath,
} from "./types";

/**
 * Role-based onboarding paths shown in the "Start here" panel.
 * Automatically filtered to paths that match at least one app the current admin
 * can access.
 */
export const ADMIN_HELP_STARTER_PATHS: readonly AdminHelpStarterPath[] = [
  {
    id: "starter-events",
    title: {
      en: "Organize an event",
      sv: "Ordna ett evenemang",
      fi: "Järjestä tapahtuma",
    },
    description: {
      en: "Publish an event, set up signup questions, and manage attendees or invoicing.",
      sv: "Publicera ett evenemang, lägg till anmälningsfrågor och hantera deltagare eller fakturering.",
      fi: "Julkaise tapahtuma, lisää ilmoittautumiskysymykset ja hallitse osallistujia tai laskutusta.",
    },
    prefixes: ["/admin/events", "/admin/billing", "/admin/gallery"],
    steps: {
      en: [
        "Create the event in Events (leave publish date blank while drafting).",
        "Open the Registration fields tab to add diet, avec, or custom signup questions.",
        "If the event has a fee, attach a Billing configuration before opening signup.",
      ],
      sv: [
        "Skapa evenemanget under Evenemang (lämna publiceringsdatum tomt medan du skriver utkast).",
        "Lägg till diet-, avec- eller andra frågor på fliken Anmälningsfält.",
        "Om evenemanget har en avgift kopplar du fakturering under Fakturering innan anmälan öppnar.",
      ],
      fi: [
        "Luo tapahtuma Tapahtumat-osiossa (jätä julkaisuaika tyhjäksi luonnosvaiheessa).",
        "Lisää ruokavalio-, avec- tai muut kysymykset Ilmoittautumiskentät-välilehdellä.",
        "Jos tapahtuma on maksullinen, liitä laskutusasetus Laskutus-osiossa ennen ilmoittautumisen alkua.",
      ],
    },
  },
  {
    id: "starter-expenses",
    title: {
      en: "Review and pay expense claims",
      sv: "Granska och betala utlägg",
      fi: "Tarkista ja maksa kulukorvaukset",
    },
    description: {
      en: "Follow the board review, treasurer signature, and payout workflow safely.",
      sv: "Följ arbetsflödet för granskning, kassörssignering och utbetalning.",
      fi: "Seuraa tarkistuksen, allekirjoituksen ja maksamisen työnkulkua turvallisesti.",
    },
    prefixes: ["/admin/expenses", "/admin/billing"],
    steps: {
      en: [
        "Upload and activate a treasurer signature under Expenses > Signatures before signing.",
        "Open an unpaid claim to check receipts, then Approve (or Reject with a reason).",
        "Sign the approved claim to lock the PDF, then Mark paid once the bank transfer is sent.",
      ],
      sv: [
        "Ladda upp och aktivera en kassörssignatur under Utlägg > Signaturer innan du signerar.",
        "Öppna ett obetalt utlägg, kontrollera kvitton och klicka Godkänn (eller Avslå med orsak).",
        "Signera utlägget så att PDF-blanketten låses och markera det som Betalt efter banköverföringen.",
      ],
      fi: [
        "Lataa ja aktivoi rahastonhoitajan allekirjoitus kohdassa Kulukorvaukset > Allekirjoitukset.",
        "Avaa maksamaton kulukorvaus, tarkista kuitit ja merkitse se hyväksytyksi (tai hylätyksi).",
        "Allekirjoita hyväksytty korvaus PDF:n lukitsemiseksi ja merkitse maksetuksi tilisiirron jälkeen.",
      ],
    },
  },
  {
    id: "starter-website",
    title: {
      en: "Update website pages and menu",
      sv: "Uppdatera webbplatsens sidor och meny",
      fi: "Päivitä sivuston sivut ja valikko",
    },
    description: {
      en: "Edit static pages, arrange the top navigation bar, and publish news posts.",
      sv: "Redigera sidor, ordna toppmenyn med dra-och-släpp och publicera nyheter.",
      fi: "Muokkaa staattisia sivuja, järjestä ylävalikkoa ja julkaise uutisia.",
    },
    prefixes: ["/admin/pages", "/admin/navigation", "/admin/news", "/admin/ads"],
    steps: {
      en: [
        "Create or edit a page in Pages & menu (a new page stays standalone unless added to the menu).",
        "Switch to the Header menu tab to drag links into place or group them in dropdowns.",
        "Use News for dated announcements and Sponsors for partner logos.",
      ],
      sv: [
        "Skapa eller redigera en sida under Sidor & meny (en ny sida visas inte i menyn förrän den läggs till).",
        "Byt till fliken Huvudmeny för att dra länkar i rätt ordning eller bygga rullgardinsmenyer.",
        "Använd Nyheter för aktuella inlägg och Sponsorer för samarbetslogon.",
      ],
      fi: [
        "Luo tai muokkaa sivu kohdassa Sivut & valikko (uusi sivu ei tule valikkoon automaattisesti).",
        "Vaihda Ylävalikko-välilehdelle järjestääksesi linkkejä vetämällä ja luodaksesi alavalikoita.",
        "Käytä Uutiset-osiota ajankohtaisiin tiedotteisiin ja Sponsorit-osiota yhteistyökumppaneille.",
      ],
    },
  },
  {
    id: "starter-members-handover",
    title: {
      en: "Approve members and run a board handover",
      sv: "Godkänn medlemmar och gör styrelsebyte",
      fi: "Hyväksy jäsenet ja hoida hallitusvaihdos",
    },
    description: {
      en: "Activate pending signups, swap board groups cleanly, and check who holds access.",
      sv: "Aktivera väntande medlemmar, uppdatera admingrupper och kontrollera behörigheter.",
      fi: "Aktivoi uudet jäsenet, päivitä hallitusryhmät ja tarkista käyttöoikeudet.",
    },
    prefixes: [
      "/admin/members",
      "/admin/settings/groups",
      "/admin/settings/permissions",
      "/admin/settings/audit",
    ],
    steps: {
      en: [
        "In Members, filter Status: Pending to review and activate new member applications.",
        "In Settings > Groups, add incoming board members and remove outgoing ones from each role group.",
        "Check Feedback and Harassment notification recipients so emails reach the new board.",
      ],
      sv: [
        "I Medlemmar filtrerar du på Status: Väntande för att granska och aktivera nya ansökningar.",
        "Under Inställningar > Grupper lägger du till nya styrelsemedlemmar och tar bort avgående i varje grupp.",
        "Uppdatera mottagaradresserna under Feedback och Trakasserier så att mejlen går till den nya styrelsen.",
      ],
      fi: [
        "Suodata Jäsenet-osiossa Tila: Odottava tarkistaaksesi ja aktivoidaksesi uudet hakemukset.",
        "Lisää uudet hallitusjäsenet ja poista väistyvät kohdassa Asetukset > Ryhmät.",
        "Päivitä sähköpostivastaanottajat Palaute- ja Häirintä-osioissa uudelle hallitukselle.",
      ],
    },
  },
  {
    id: "starter-meeting",
    title: {
      en: "Run a general meeting",
      sv: "Håll ett föreningsmöte",
      fi: "Järjestä yhdistyksen kokous",
    },
    description: {
      en: "Check in voting members, link live polls, and archive signed meeting minutes.",
      sv: "Pricka av röstberättigade medlemmar, koppla omröstningar och arkivera protokoll.",
      fi: "Kirjaa äänioikeutetut läsnäolijat, liitä äänestykset ja arkistoi pöytäkirjat.",
    },
    prefixes: ["/admin/attendance", "/admin/polls", "/admin/archive"],
    steps: {
      en: [
        "Create a meeting in Attendance and open it to handle live or manual member check-ins.",
        "Create Polls and link them under Attendance > Poll links for quorum-verified voting.",
        "Upload the finalized meeting minutes PDF into Archive once approved.",
      ],
      sv: [
        "Skapa mötet under Närvaro och öppna det för incheckning i realtid eller manuell avprickning.",
        "Skapa omröstningar under Omröstningar och koppla dem under Närvaro > Kopplade omröstningar.",
        "Ladda upp det justerade protokollet som PDF i Arkiv när mötet är klart.",
      ],
      fi: [
        "Luo kokous Läsnäolo-osiossa ja avaa se osallistujien sisäänkirjausta varten.",
        "Luo äänestykset ja liitä ne kokoukseen kohdassa Läsnäolo > Äänestyslinkit.",
        "Lataa hyväksytty kokouspöytäkirja PDF-tiedostona Arkisto-osioon.",
      ],
    },
  },
];

/**
 * Plain-language mental model concepts that trip up new admins most often.
 */
export const ADMIN_HELP_CONCEPTS: readonly AdminHelpConcept[] = [
  {
    id: "concept-draft-publish",
    title: {
      en: "Draft, Scheduled, and Published",
      sv: "Utkast, schemalagd och publicerad",
      fi: "Luonnos, ajastettu ja julkaistu",
    },
    body: {
      en: "Leaving the publish date blank keeps an event or post hidden as a draft. Setting a future date schedules it automatically; setting now or an earlier time makes it live right away after you click Save.",
      sv: "Lämnar du publiceringsdatumet tomt sparas evenemanget eller inlägget som ett dolt utkast. Ett framtida datum schemalägger det automatiskt; nu eller ett tidigare datum publicerar det direkt när du klickar Spara.",
      fi: "Tyhjä julkaisuaika pitää tapahtuman tai uutisen piilotettuna luonnoksena. Tuleva aika ajastaa julkaisun automaattisesti, ja nykyhetki tai mennyt aika julkaisee sen heti tallennuksen jälkeen.",
    },
  },
  {
    id: "concept-slugs",
    title: {
      en: "URL slugs",
      sv: "URL-sluggar",
      fi: "URL-tunnisteet (slug)",
    },
    body: {
      en: "A slug is the short web address at the end of a link, such as /events/annual-ball. Use lowercase letters, numbers, and hyphens. For some records (like rooms or publications), the slug locks after creation so shared links never break.",
      sv: "En slug är den korta adressdelen i slutet av länken, t.ex. /events/arsfest-2026. Använd små bokstäver, siffror och bindestreck. För vissa poster låses sluggen när den skapats så att delade länkar inte slutar fungera.",
      fi: "Tunniste on osoitteen loppuosa, esimerkiksi /events/vuosijuhla-2026. Käytä pieniä kirjaimia, numeroita ja väliviivoja. Osa tunnisteista lukittuu luonnin jälkeen, jotta jaetut linkit eivät rikkoudu.",
    },
  },
  {
    id: "concept-multilingual",
    title: {
      en: "SV / EN / FI language tabs",
      sv: "Språkflikarna SV / EN / FI",
      fi: "Kielivälilehdet SV / EN / FI",
    },
    body: {
      en: "Swedish (SV) is the required baseline for most content; English and Finnish are optional. A green checkmark on a language tab shows it already has text. Switching tabs keeps your unsaved edits until you click Save.",
      sv: "Svenska (SV) är obligatoriskt grundspråk för det mesta innehållet; engelska och finska är frivilliga. En grön bock på en språkflik visar att den har text. Dina ändringar ligger kvar mellan flikarna tills du klickar Spara.",
      fi: "Ruotsi (SV) on useimmissa sisällöissä pakollinen peruskieli; englanti ja suomi ovat valinnaisia. Vihreä merkki kertoo, että kielellä on sisältöä. Muutokset säilyvät välilehtien välillä tallennukseen asti.",
    },
  },
  {
    id: "concept-permissions",
    title: {
      en: "Permissions and why buttons may be hidden",
      sv: "Behörigheter och varför knappar kan saknas",
      fi: "Käyttöoikeudet ja piilotetut painikkeet",
    },
    body: {
      en: "Apps and action buttons only appear if your staff group has that permission and the feature is enabled for your association. Check the 'Your access here' badges in any Guide to see exactly what your account can do on that page.",
      sv: "Appar och knappar visas bara om din admingrupp har rätt behörighet och funktionen är påslagen för föreningen. Titta på 'Din åtkomst här' i valfri guide för att se exakt vad ditt konto får göra på sidan.",
      fi: "Sovellukset ja painikkeet näkyvät vain, jos ryhmälläsi on niihin oikeus ja ominaisuus on käytössä yhdistykselle. Kunkin ohjeen 'Omat oikeutesi täällä' -osa kertoo heti, mitä voit sivulla tehdä.",
    },
  },
  {
    id: "concept-timezone",
    title: {
      en: "All times use Europe/Helsinki",
      sv: "Alla tider använder finsk tid (Europe/Helsinki)",
      fi: "Kaikki ajat ovat Suomen ajassa (Europe/Helsinki)",
    },
    body: {
      en: "Event starts, signup windows, booking slots, and scheduled publish dates are always stored and shown in Finnish time, even if you edit the admin panel while traveling abroad.",
      sv: "Evenemangstider, anmälningsöppningar, lokalbokningar och publiceringstider tolkas alltid i finsk tid, även om du sitter utomlands när du redigerar.",
      fi: "Tapahtuma-ajat, ilmoittautumisikkunat, tilavaraukset ja ajastukset käsitellään aina Suomen ajassa, vaikka käyttäisit hallintapaneelia ulkomailta.",
    },
  },
  {
    id: "concept-safety",
    title: {
      en: "Two-step delete and locked records",
      sv: "Tvåstegsradering och låsta poster",
      fi: "Kaksivaiheinen poisto ja lukitut tietueet",
    },
    body: {
      en: "Clicking Delete always asks for a second confirmation before erasing anything. Signed expense claims, issued invoices, and polls with cast votes lock automatically to protect accounting and voting integrity.",
      sv: "Ta bort kräver alltid en andra bekräftelse innan något raderas. Signerade utlägg, utfärdade fakturor och omröstningar som fått röster låses automatiskt för att skydda bokföring och röstresultat.",
      fi: "Poista-painike pyytää aina toisen vahvistuksen ennen tietojen poistamista. Allekirjoitetut kulukorvaukset, luodut laskut ja ääniä saaneet äänestykset lukittuvat automaattisesti.",
    },
  },
];

/**
 * Quick starter search chips shown under the directory search bar when empty.
 */
export const ADMIN_HELP_SEARCH_CHIPS: readonly AdminHelpSearchChip[] = [
  {
    id: "chip-waitlist",
    label: { en: "Waitlist", sv: "Kölista", fi: "Jonotuslista" },
    query: { en: "waitlist", sv: "kölista", fi: "jonotuslista" },
  },
  {
    id: "chip-expense",
    label: { en: "Expenses", sv: "Utlägg", fi: "Kulukorvaukset" },
    query: { en: "expense receipt", sv: "utlägg kvitto", fi: "kulukorvaus kuitti" },
  },
  {
    id: "chip-menu",
    label: { en: "Header menu", sv: "Huvudmeny", fi: "Ylävalikko" },
    query: { en: "menu dropdown", sv: "meny", fi: "valikko" },
  },
  {
    id: "chip-handover",
    label: { en: "Board handover", sv: "Styrelsebyte", fi: "Hallitusvaihdos" },
    query: { en: "board handover", sv: "styrelsebyte", fi: "hallitusvaihdos" },
  },
  {
    id: "chip-2fa",
    label: { en: "2FA & GDPR", sv: "2FA & GDPR", fi: "2FA & GDPR" },
    query: { en: "2fa gdpr", sv: "2fa gdpr", fi: "2fa gdpr" },
  },
  {
    id: "chip-invoice",
    label: { en: "Invoices & CSV", sv: "Fakturor & CSV", fi: "Laskut & CSV" },
    query: { en: "invoice csv", sv: "faktura csv", fi: "lasku csv" },
  },
];

export function getAccessibleStarterPaths(
  accessibleEntries: readonly AdminHelpEntry[],
): AdminHelpStarterPath[] {
  const accessiblePrefixes = new Set(accessibleEntries.map((entry) => entry.prefix));
  return ADMIN_HELP_STARTER_PATHS.filter((path) =>
    path.prefixes.some((prefix) => accessiblePrefixes.has(prefix)),
  ).map((path) => ({
    ...path,
    prefixes: path.prefixes.filter((prefix) => accessiblePrefixes.has(prefix)),
  }));
}
