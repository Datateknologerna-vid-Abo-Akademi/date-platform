import type {
  AdminHelpConcept,
  AdminHelpEntry,
  AdminHelpSearchChip,
  AdminHelpStarterPath,
} from "./types";

/**
 * Role-based onboarding paths shown in the "Start here" panel.
 * Automatically filtered to paths, section links, and individual steps that
 * match apps enabled for this association and permitted for the current admin.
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
      en: "Publish an event, set up signup questions, and manage attendees.",
      sv: "Publicera ett evenemang, lägg till anmälningsfrågor och hantera deltagare.",
      fi: "Julkaise tapahtuma, lisää ilmoittautumiskysymykset ja hallitse osallistujia.",
    },
    prefixes: ["/admin/events", "/admin/billing", "/admin/gallery"],
    steps: [
      {
        requiresAnyPrefix: ["/admin/events"],
        text: {
          en: "Create the event in Events (leave publish date blank while drafting).",
          sv: "Skapa evenemanget under Evenemang (lämna publiceringsdatum tomt medan du skriver utkast).",
          fi: "Luo tapahtuma Tapahtumat-osiossa (jätä julkaisuaika tyhjäksi luonnosvaiheessa).",
        },
      },
      {
        requiresAnyPrefix: ["/admin/events"],
        text: {
          en: "Open the Registration fields tab to add diet, avec, or custom signup questions.",
          sv: "Lägg till diet-, avec- eller andra frågor på fliken Anmälningsfält.",
          fi: "Lisää ruokavalio-, avec- tai muut kysymykset Ilmoittautumiskentät-välilehdellä.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/billing"],
        text: {
          en: "If the event has a fee, attach a Billing configuration before opening signup.",
          sv: "Om evenemanget har en avgift kopplar du fakturering under Fakturering innan anmälan öppnar.",
          fi: "Jos tapahtuma on maksullinen, liitä laskutusasetus Laskutus-osiossa ennen ilmoittautumisen alkua.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/gallery"],
        text: {
          en: "After the event, upload photos into a new album in Gallery.",
          sv: "Efter evenemanget kan du ladda upp bilder i ett nytt album under Galleri.",
          fi: "Tapahtuman jälkeen voit ladata kuvat uuteen albumiin Galleria-osiossa.",
        },
      },
    ],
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
    steps: [
      {
        requiresAnyPrefix: ["/admin/expenses"],
        text: {
          en: "Upload and activate a treasurer signature under Expenses > Signatures before signing.",
          sv: "Ladda upp och aktivera en kassörssignatur under Utlägg > Signaturer innan du signerar.",
          fi: "Lataa ja aktivoi rahastonhoitajan allekirjoitus kohdassa Kulukorvaukset > Allekirjoitukset.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/expenses"],
        text: {
          en: "Open an unpaid claim to check receipts, then Approve (or Reject with a reason).",
          sv: "Öppna ett obetalt utlägg, kontrollera kvitton och klicka Godkänn (eller Avslå med orsak).",
          fi: "Avaa maksamaton kulukorvaus, tarkista kuitit ja merkitse se hyväksytyksi (tai hylätyksi).",
        },
      },
      {
        requiresAnyPrefix: ["/admin/expenses"],
        text: {
          en: "Sign the approved claim to lock the PDF, then Mark paid once the bank transfer is sent.",
          sv: "Signera utlägget så att PDF-blanketten låses och markera det som Betalt efter banköverföringen.",
          fi: "Allekirjoita hyväksytty korvaus PDF:n lukitsemiseksi ja merkitse maksetuksi tilisiirron jälkeen.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/billing"],
        text: {
          en: "Export issued event invoices as CSV under Billing for bookkeeping reconciliation.",
          sv: "Exportera utfärdade evenemangsfakturor som CSV under Fakturering för bokföringen.",
          fi: "Vie luodut tapahtumalaskut CSV-tiedostona Laskutus-osiosta kirjanpitoa varten.",
        },
      },
    ],
  },
  {
    id: "starter-website",
    title: {
      en: "Update website content",
      sv: "Uppdatera webbplatsens innehåll",
      fi: "Päivitä sivuston sisältöä",
    },
    description: {
      en: "Maintain static pages, navigation links, news posts, and sponsor banners.",
      sv: "Hantera sidor, menylänkar, nyhetsinlägg och sponsorer.",
      fi: "Ylläpidä sivuja, valikkolinkkejä, uutisia ja sponsoreita.",
    },
    prefixes: ["/admin/pages", "/admin/navigation", "/admin/news", "/admin/ads"],
    steps: [
      {
        requiresAnyPrefix: ["/admin/pages"],
        text: {
          en: "Create or edit static pages in Pages (new pages stay standalone unless linked in the menu).",
          sv: "Skapa eller redigera sidor under Sidor (nya sidor visas inte i menyn förrän de läggs till).",
          fi: "Luo tai muokkaa staattisia sivuja Sivut-osiossa (uudet sivut eivät tule valikkoon automaattisesti).",
        },
      },
      {
        requiresAnyPrefix: ["/admin/navigation"],
        text: {
          en: "Open Header menu to drag links into place or group them into dropdowns.",
          sv: "Öppna Huvudmeny för att dra länkar i rätt ordning eller bygga rullgardinsmenyer.",
          fi: "Avaa Ylävalikko järjestääksesi linkkejä vetämällä ja luodaksesi alavalikoita.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/news"],
        text: {
          en: "Publish dated announcements in News (leave publish date blank while drafting).",
          sv: "Publicera aktuella inlägg under Nyheter (lämna publiceringsdatum tomt för utkast).",
          fi: "Julkaise ajankohtaiset tiedotteet Uutiset-osiossa (jätä julkaisuaika tyhjäksi luonnokselle).",
        },
      },
      {
        requiresAnyPrefix: ["/admin/ads"],
        text: {
          en: "Keep partner logos and target links current in Sponsors.",
          sv: "Håll samarbetslogon och länkar uppdaterade under Sponsorer.",
          fi: "Pidä yhteistyökumppaneiden logot ja linkit ajan tasalla Sponsorit-osiossa.",
        },
      },
    ],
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
    steps: [
      {
        requiresAnyPrefix: ["/admin/members"],
        text: {
          en: "In Members, filter Status: Pending to review and activate new member applications.",
          sv: "I Medlemmar filtrerar du på Status: Väntande för att granska och aktivera nya ansökningar.",
          fi: "Suodata Jäsenet-osiossa Tila: Odottava tarkistaaksesi ja aktivoidaksesi uudet hakemukset.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/settings/groups"],
        text: {
          en: "In Settings > Groups, add incoming board members and remove outgoing ones from each role group.",
          sv: "Under Inställningar > Grupper lägger du till nya styrelsemedlemmar och tar bort avgående i varje grupp.",
          fi: "Lisää uudet hallitusjäsenet ja poista väistyvät kohdassa Asetukset > Ryhmät.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/settings/permissions", "/admin/settings/audit"],
        text: {
          en: "Verify access in Permissions and review recent access changes in the Audit log.",
          sv: "Kontrollera åtkomsten under Behörigheter och granska ändringar i Ändringsloggen.",
          fi: "Tarkista oikeudet Oikeudet-luettelosta ja viimeisimmät muutokset Tarkastuslokista.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/feedback", "/admin/harassment"],
        text: {
          en: "Update notification recipients in your enabled contact/reporting apps so emails reach the new board.",
          sv: "Uppdatera e-postmottagare i föreningens aktiverade kontakt- och anmälningsappar så mejlen når nya styrelsen.",
          fi: "Päivitä sähköpostivastaanottajat käytössä olevissa palaute- ja ilmoitusosioissa uudelle hallitukselle.",
        },
      },
    ],
  },
  {
    id: "starter-meeting",
    title: {
      en: "Run a general meeting",
      sv: "Håll ett föreningsmöte",
      fi: "Järjestä yhdistyksen kokous",
    },
    description: {
      en: "Check in voting members, run live polls, and archive meeting minutes.",
      sv: "Pricka av röstberättigade medlemmar, kör omröstningar och arkivera protokoll.",
      fi: "Kirjaa äänioikeutetut läsnäolijat, järjestä äänestykset ja arkistoi pöytäkirjat.",
    },
    prefixes: ["/admin/attendance", "/admin/polls", "/admin/archive"],
    steps: [
      {
        requiresAnyPrefix: ["/admin/attendance"],
        text: {
          en: "Create a meeting in Attendance and open it to handle live or manual member check-ins.",
          sv: "Skapa mötet under Närvaro och öppna det för incheckning i realtid eller manuell avprickning.",
          fi: "Luo kokous Läsnäolo-osiossa ja avaa se osallistujien sisäänkirjausta varten.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/polls"],
        text: {
          en: "Create Polls for meeting votes and close them as soon as voting finishes.",
          sv: "Skapa omröstningar under Omröstningar och stäng dem så snart röstningen är avslutad.",
          fi: "Luo äänestykset Äänestykset-osiossa ja sulje ne heti äänestyksen päätyttyä.",
        },
      },
      {
        requiresAnyPrefix: ["/admin/archive"],
        text: {
          en: "Upload the finalized meeting minutes PDF into Archive once approved.",
          sv: "Ladda upp det justerade protokollet som PDF i Arkiv när mötet är klart.",
          fi: "Lataa hyväksytty kokouspöytäkirja PDF-tiedostona Arkisto-osioon.",
        },
      },
    ],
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
      en: "Clicking Delete always asks for a second confirmation before erasing anything. Records such as signed expense claims, issued invoices, and polls with cast votes lock automatically to protect accounting and voting integrity.",
      sv: "Ta bort kräver alltid en andra bekräftelse innan något raderas. Poster som signerade utlägg, utfärdade fakturor och omröstningar som fått röster låses automatiskt för att skydda bokföring och röstresultat.",
      fi: "Poista-painike pyytää aina toisen vahvistuksen ennen tietojen poistamista. Esimerkiksi allekirjoitetut kulukorvaukset, luodut laskut ja ääniä saaneet äänestykset lukittuvat automaattisesti.",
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
  return ADMIN_HELP_STARTER_PATHS.map((path) => {
    const visiblePrefixes = path.prefixes.filter((prefix) => accessiblePrefixes.has(prefix));
    const visibleSteps = path.steps.filter(
      (step) =>
        !step.requiresAnyPrefix ||
        step.requiresAnyPrefix.some((prefix) => accessiblePrefixes.has(prefix)),
    );
    return {
      ...path,
      prefixes: visiblePrefixes,
      steps: visibleSteps,
    };
  }).filter((path) => path.prefixes.length > 0 && path.steps.length > 0);
}
