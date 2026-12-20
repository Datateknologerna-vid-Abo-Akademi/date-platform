import type { SupportedLocale } from "@associations/schema";
import { getAdminCopy } from "./shell";

export type AdminPageGuide = {
  prefix: string;
  label: string;
  sections: Record<SupportedLocale, string[]>;
};

export const PAGE_GUIDES: AdminPageGuide[] = [
  {
    prefix: "/admin",
    label: "Overview",
    sections: {
      en: ["Use the overview cards and menu to reach the apps your permissions allow."],
      sv: ["Använd översiktskorten och menyn för att nå de appar som dina behörigheter tillåter."],
      fi: [
        "Siirry yleiskuvan korteista ja valikosta sovelluksiin, joihin käyttöoikeutesi riittävät.",
      ],
    },
  },
  {
    prefix: "/admin/events",
    label: "Events",
    sections: {
      en: [
        "Create and edit events, manage registration fields, and open attendees from the change page tabs.",
      ],
      sv: [
        "Skapa och redigera evenemang, hantera anmälningsfält och öppna anmälda från flikarna på ändringssidan.",
      ],
      fi: [
        "Luo ja muokkaa tapahtumia, hallitse ilmoittautumiskenttiä ja avaa ilmoittautuneet muokkaussivun välilehdistä.",
      ],
    },
  },
  {
    prefix: "/admin/booking",
    label: "Booking",
    sections: {
      en: [
        "Rooms, bookings, and booking instructions have separate pages. Closures live in the room change tabs.",
      ],
      sv: [
        "Rum, bokningar och bokningsinstruktioner har egna sidor. Stängningar finns i flikarna på rumsändringssidan.",
      ],
      fi: [
        "Tiloilla, tilauksilla ja tilausohjeilla on omat sivut. Sulkuajat ovat tilan muokkaussivun välilehdissä.",
      ],
    },
  },
  {
    prefix: "/admin/attendance",
    label: "Attendance",
    sections: {
      en: [
        "Create attendance events, link polls, and manage non-member guests from the section tabs.",
      ],
      sv: [
        "Skapa närvarohändelser, koppla omröstningar och hantera icke-medlemsgäster från avsnittsflikarna.",
      ],
      fi: [
        "Luo läsnäolotapahtumia, liitä äänestyksiä ja hallitse ei-jäsenvieraita osiovälilehdistä.",
      ],
    },
  },
  {
    prefix: "/admin/news",
    label: "News",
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
  },
  {
    prefix: "/admin/pages",
    label: "Pages",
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
  },
  {
    prefix: "/admin/navigation",
    label: "Navigation",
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
  },
  {
    prefix: "/admin/ads",
    label: "Sponsors",
    sections: {
      en: ["Upload banner images, set target links, and choose visibility and sort order."],
      sv: ["Ladda upp bannerbilder, ange mållänkar och välj synlighet och sorteringsordning."],
      fi: ["Lataa bannerikuvat, aseta kohdelinkit ja valitse näkyvyys ja järjestys."],
    },
  },
  {
    prefix: "/admin/instagram",
    label: "Instagram",
    sections: {
      en: ["This app appears only when the association enables Instagram."],
      sv: ["Den här appen visas bara när föreningen aktiverar Instagram."],
      fi: ["Tämä sovellus näkyy vain, kun yhdistys ottaa Instagramin käyttöön."],
    },
  },
  {
    prefix: "/admin/gallery",
    label: "Gallery",
    sections: {
      en: ["Albums hold photos. Open an album to manage its photos and cover."],
      sv: ["Album innehåller foton. Öppna ett album för att hantera foton och omslag."],
      fi: ["Albumit sisältävät kuvia. Avaa albumi hallitaksesi kuvia ja kansikuvaa."],
    },
  },
  {
    prefix: "/admin/archive",
    label: "Archive",
    sections: {
      en: ["Collections hold documents. Upload files on the change page."],
      sv: ["Samlingar innehåller dokument. Ladda upp filer på ändringssidan."],
      fi: ["Kokoelmat sisältävät dokumentteja. Lataa tiedostoja muokkaussivulla."],
    },
  },
  {
    prefix: "/admin/exams",
    label: "Exam bank",
    sections: {
      en: ["Create archives and manage files and access settings from the change page."],
      sv: ["Skapa arkiv och hantera filer och åtkomstinställningar från ändringssidan."],
      fi: ["Luo arkistoja ja hallitse tiedostoja ja käyttöoikeusasetuksia muokkaussivulla."],
    },
  },
  {
    prefix: "/admin/publications",
    label: "Publications",
    sections: {
      en: ["Collections hold issues. Issues and uploads live on the collection change page."],
      sv: [
        "Samlingar innehåller utgåvor. Utgåvor och uppladdningar finns på samlingens ändringssida.",
      ],
      fi: ["Kokoelmat sisältävät numeroita. Numerot ja lataukset ovat kokoelman muokkaussivulla."],
    },
  },
  {
    prefix: "/admin/ctf",
    label: "CTF",
    sections: {
      en: [
        "Create challenges, flags, clues, and post-mortems. Flags and edit forms load lazily on the change page.",
      ],
      sv: [
        "Skapa utmaningar, flaggor, ledtrådar och efteranalyser. Flaggor och redigeringsformulär laddas vid behov på ändringssidan.",
      ],
      fi: [
        "Luo haasteita, lippuja, vihjeitä ja jälkianalyyseja. Liput ja muokkauslomakkeet latautuvat tarvittaessa muokkaussivulla.",
      ],
    },
  },
  {
    prefix: "/admin/polls",
    label: "Polls",
    sections: {
      en: [
        "Edit questions and choices with one language switch. Choice editing locks after votes.",
      ],
      sv: ["Redigera frågor och val med en språkväxling. Valredigering låses efter röster."],
      fi: [
        "Muokkaa kysymyksiä ja vaihtoehtoja yhdellä kielivalinnalla. Vaihtoehtojen muokkaus lukittuu äänten jälkeen.",
      ],
    },
  },
  {
    prefix: "/admin/members",
    label: "Members",
    sections: {
      en: [
        "Search and filter members, then open one member to edit details, groups, permissions, and security actions.",
      ],
      sv: [
        "Sök och filtrera medlemmar, öppna sedan en medlem för att redigera uppgifter, grupper, behörigheter och säkerhetsåtgärder.",
      ],
      fi: [
        "Hae ja suodata jäseniä ja avaa jäsen muokataksesi tietoja, ryhmiä, oikeuksia ja turvatoimia.",
      ],
    },
  },
  {
    prefix: "/admin/membership-types",
    label: "Membership types",
    sections: {
      en: [
        "Each type maps to a permission profile. Delete is only offered when no members use it.",
      ],
      sv: [
        "Varje typ kopplas till en behörighetsprofil. Borttagning erbjuds bara när inga medlemmar använder typen.",
      ],
      fi: [
        "Jokainen tyyppi liittyy käyttöoikeusprofiiliin. Poistoa tarjotaan vain, kun kukaan jäsen ei käytä tyyppiä.",
      ],
    },
  },
  {
    prefix: "/admin/subscriptions",
    label: "Subscriptions",
    sections: {
      en: ["Plans define price and renewal. Delete is only offered for unused plans."],
      sv: ["Planer anger pris och förnyelse. Borttagning erbjuds bara för oanvända planer."],
      fi: [
        "Tilaukset määrittävät hinnan ja uusiutumisen. Poistoa tarjotaan vain käyttämättömille tilauksille.",
      ],
    },
  },
  {
    prefix: "/admin/payments",
    label: "Payments",
    sections: {
      en: ["Record a payment for a member and plan, then edit dates, amount, or lifetime status."],
      sv: [
        "Registrera en betalning för en medlem och plan och redigera sedan datum, belopp eller livstidsstatus.",
      ],
      fi: [
        "Kirjaa maksu jäsenelle ja tilaukselle ja muokkaa sitten päiviä, summaa tai elinikäisyyttä.",
      ],
    },
  },
  {
    prefix: "/admin/functionaries",
    label: "Functionaries",
    sections: {
      en: ["Manage roles, assignments, and member history in separate sections."],
      sv: ["Hantera roller, uppdrag och medlemshistorik i separata avsnitt."],
      fi: ["Hallitse rooleja, tehtäviä ja jäsenhistoriaa erillisissä osioissa."],
    },
  },
  {
    prefix: "/admin/alumni",
    label: "Alumni",
    sections: {
      en: [
        "Recipients control the mailing list; submissions can be marked synced or opened for details.",
      ],
      sv: [
        "Mottagare styr sändlistan; inlämningar kan markeras som synkroniserade eller öppnas för detaljer.",
      ],
      fi: [
        "Vastaanottajat hallitsevat postituslistaa; vastaukset voidaan merkitä synkronoiduiksi tai avata tarkempia tietoja varten.",
      ],
    },
  },
  {
    prefix: "/admin/feedback",
    label: "Feedback",
    sections: {
      en: ["Review submissions, then adjust intro copy and notification recipients in settings."],
      sv: [
        "Granska inlämningar och justera sedan inledningstext och aviseringsmottagare i inställningarna.",
      ],
      fi: [
        "Tarkista vastaukset ja säädä sitten johdantotekstiä ja ilmoitusten vastaanottajia asetuksissa.",
      ],
    },
  },
  {
    prefix: "/admin/harassment",
    label: "Harassment",
    sections: {
      en: ["Review reports, and manage contact recipients in the recipients section."],
      sv: ["Granska rapporter och hantera kontaktmottagare i avsnittet för mottagare."],
      fi: ["Tarkista ilmoitukset ja hallitse yhteyshenkilöitä vastaanottajat-osiossa."],
    },
  },
  {
    prefix: "/admin/klotterplanket",
    label: "Klotterplanket",
    sections: {
      en: ["This app appears only when the association enables Klotterplanket."],
      sv: ["Den här appen visas bara när föreningen aktiverar Klotterplanket."],
      fi: ["Tämä sovellus näkyy vain, kun yhdistys ottaa Klotterplanketin käyttöön."],
    },
  },
  {
    prefix: "/admin/lucia",
    label: "Lucia",
    sections: {
      en: ["This app appears only when the association enables Lucia."],
      sv: ["Den här appen visas bara när föreningen aktiverar Lucia."],
      fi: ["Tämä sovellus näkyy vain, kun yhdistys ottaa Lucian käyttöön."],
    },
  },
  {
    prefix: "/admin/expenses",
    label: "Expenses",
    sections: {
      en: ["Review claims, edit unsigned values, sign or unsign, and lock signed claims."],
      sv: [
        "Granska utlägg, redigera osignerade uppgifter, signera eller avsignera och lås signerade utlägg.",
      ],
      fi: [
        "Tarkista kulukorvaukset, muokkaa allekirjoittamattomia tietoja, allekirjoita tai poista allekirjoitus ja lukitse allekirjoitetut.",
      ],
    },
  },
  {
    prefix: "/admin/billing",
    label: "Billing",
    sections: {
      en: [
        "Configurations hold event pricing. Issued invoices are read-only and can be exported as CSV.",
      ],
      sv: [
        "Konfigurationer innehåller evenemangspriser. Utfärdade fakturor är skrivskyddade och kan exporteras som CSV.",
      ],
      fi: [
        "Asetukset sisältävät tapahtumien hinnat. Laskutetut laskut ovat vain luettavia ja ne voidaan viedä CSV-tiedostoon.",
      ],
    },
  },
  {
    prefix: "/admin/settings/groups",
    label: "Groups",
    sections: {
      en: [
        "Add or remove permissions and members. Deleting a group can move its members to another group.",
      ],
      sv: [
        "Lägg till eller ta bort behörigheter och medlemmar. När en grupp tas bort kan medlemmarna flyttas till en annan grupp.",
      ],
      fi: [
        "Lisää tai poista oikeuksia ja jäseniä. Ryhmän poiston yhteydessä jäsenet voidaan siirtää toiseen ryhmään.",
      ],
    },
  },
  {
    prefix: "/admin/settings/permissions",
    label: "Permissions",
    sections: {
      en: [
        "This catalogue is read-only. Open a group from a listing to grant or remove a permission.",
      ],
      sv: [
        "Katalogen är skrivskyddad. Öppna en grupp från en post för att bevilja eller ta bort en behörighet.",
      ],
      fi: [
        "Luettelo on vain luettava. Avaa ryhmä kohdasta antaaksesi tai poistaaksesi käyttöoikeuden.",
      ],
    },
  },
  {
    prefix: "/admin/settings/audit",
    label: "Audit log",
    sections: {
      en: ["Search or filter privilege changes. Entries are read-only."],
      sv: ["Sök eller filtrera behörighetsändringar. Posterna är skrivskyddade."],
      fi: ["Hae tai suodata käyttöoikeusmuutoksia. Kohdat ovat vain luettavia."],
    },
  },
  {
    prefix: "/admin/settings/agent-access",
    label: "Agent access",
    sections: {
      en: ["Manage OAuth clients, issued tokens, the agent audit log, and registration settings."],
      sv: [
        "Hantera OAuth-klienter, utfärdade token, agentrevisionsloggen och registreringsinställningar.",
      ],
      fi: [
        "Hallitse OAuth-asiakkaita, myönnettyjä tunnuksia, agentin tarkastuslokia ja rekisteröintiasetuksia.",
      ],
    },
  },
];

export function getAdminPageGuide(
  pathname: string,
  locale: SupportedLocale,
): { label: string; sections: string[] } | null {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  const copy = getAdminCopy(locale);
  const entry = PAGE_GUIDES.filter((candidate) =>
    candidate.prefix === "/admin"
      ? normalized === "/admin"
      : normalized === candidate.prefix || normalized.startsWith(`${candidate.prefix}/`),
  ).sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (!entry) return null;
  return { label: copy.nav[entry.label] ?? entry.label, sections: entry.sections[locale] };
}
