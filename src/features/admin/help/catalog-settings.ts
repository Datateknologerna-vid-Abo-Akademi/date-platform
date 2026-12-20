import type { AdminHelpEntry } from "./types";

export const SETTINGS_HELP_ENTRIES: readonly AdminHelpEntry[] = [
  {
    prefix: "/admin/settings/groups",
    label: "Groups",
    group: "Settings",
    summary: {
      en: "Bundle admin permissions into reusable Staff groups (such as Board, Treasurer, Event Committee, Webmaster) and assign members to them.",
      sv: "Samla adminbehörigheter i återanvändbara admingrupper (t.ex. Styrelse, Kassör, Festkommitté, Webmaster) och lägg till medlemmar i dem.",
      fi: "Kokoa hallintaoikeudet uudelleenkäytettäviin ryhmiin (esim. Hallitus, Rahastonhoitaja, Tapahtumatiimi) ja liitä jäseniä niihin.",
    },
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
    tasks: [
      {
        id: "groups-board-handover",
        title: {
          en: "Handle an annual board handover cleanly",
          sv: "Gör ett smidigt styrelsebyte",
          fi: "Hoida vuosittainen hallitusvaihdos siististi",
        },
        steps: {
          en: [
            "Open each role group (for example Board or Treasurer).",
            "Add the incoming members and remove outgoing members, then save. Access updates on their very next request.",
          ],
          sv: [
            "Öppna respektive rollgrupp (t.ex. Styrelse eller Kassör).",
            "Lägg till de nya medlemmarna och ta bort de avgående, spara sedan. Åtkomsten uppdateras direkt vid nästa sidladdning.",
          ],
          fi: [
            "Avaa kukin rooliryhmä (esim. Hallitus tai Rahastonhoitaja).",
            "Lisää uudet jäsenet ja poista väistyvät, ja tallenna. Oikeudet päivittyvät heti seuraavalla pyynnöllä.",
          ],
        },
      },
      {
        id: "groups-create-custom",
        title: {
          en: "Create a scoped committee group",
          sv: "Skapa en begränsad kommittégrupp",
          fi: "Luo rajattu toimikuntaryhmä",
        },
        steps: {
          en: [
            "Click New group, give it a clear name and description, and save.",
            "Open the new group to tick only the exact app permissions that committee needs (for example Events and Gallery).",
          ],
          sv: [
            "Klicka på Ny grupp, ange ett tydligt namn och en beskrivning och spara.",
            "Öppna gruppen och kryssa bara i de exakta behörigheter kommittén behöver (t.ex. Evenemang och Galleri).",
          ],
          fi: [
            "Napsauta Uusi ryhmä, anna selkeä nimi ja kuvaus ja tallenna.",
            "Avaa ryhmä ja valitse vain ne oikeudet, joita toimikunta tarvitsee (esim. Tapahtumat ja Galleria).",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Deleting a custom group offers to migrate its members into another group so nobody loses access unexpectedly.",
        "Every permission or membership change in a group is automatically recorded in the Audit log.",
      ],
      sv: [
        "När en egen grupp tas bort kan du flytta medlemmarna till en annan grupp så att ingen tappar åtkomst av misstag.",
        "Varje ändring av behörigheter eller medlemmar i en grupp loggas automatiskt i ändringsloggen.",
      ],
      fi: [
        "Oman ryhmän poistamisen yhteydessä jäsenet voidaan siirtää toiseen ryhmään.",
        "Kaikki ryhmien oikeus- ja jäsenmuutokset tallentuvat automaattisesti tarkastuslokiin.",
      ],
    },
    permissionsNote: {
      en: "Requires system group view/manage permissions. Only superusers can grant superuser-level privileges.",
      sv: "Kräver behörighet för admingrupper. Endast superanvändare kan tilldela superanvändarrättigheter.",
      fi: "Vaatii järjestelmäryhmien katselu- tai hallintaoikeudet.",
    },
    keywords: [
      "roles",
      "staff",
      "handover",
      "board",
      "admingrupp",
      "styrelsebyte",
      "ryhmät",
      "hallitusvaihdos",
    ],
  },
  {
    prefix: "/admin/settings/permissions",
    label: "Permissions",
    group: "Settings",
    summary: {
      en: "Read-only reference catalogue of every permission key in the platform and which staff groups currently hold each permission.",
      sv: "Skrivskyddad översikt över alla behörighetsnycklar i plattformen och vilka admingrupper som har respektive behörighet.",
      fi: "Vain luettava luettelo kaikista alustan käyttöoikeuksista ja siitä, millä ryhmillä mikäkin oikeus on.",
    },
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
    tasks: [
      {
        id: "permissions-audit-who",
        title: {
          en: "Find out who can perform a sensitive action",
          sv: "Ta reda på vem som har en viss behörighet",
          fi: "Selvitä, kenellä on tietty käyttöoikeus",
        },
        steps: {
          en: [
            "Search for the action (for example publish, delete, sign, or harassment).",
            "Click any listed group badge to jump directly into that group's edit page and adjust it.",
          ],
          sv: [
            "Sök på åtgärden (t.ex. publish, delete, sign eller harassment).",
            "Klicka på en gruppbricka för att hoppa direkt till gruppens redigeringssida och ändra behörigheten.",
          ],
          fi: [
            "Hae toimintoa (esim. publish, delete, sign tai harassment).",
            "Klikkaa ryhmätunnistetta siirtyäksesi suoraan ryhmän muokkaussivulle.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Permissions are always granted through Groups or Member detail pages, never edited directly in this catalogue.",
      ],
      sv: [
        "Behörigheter ändras alltid via Grupper eller medlemmens detaljsida, aldrig direkt i katalogen.",
      ],
      fi: ["Oikeuksia muokataan aina Ryhmät- tai jäsensivun kautta, ei suoraan tästä luettelosta."],
    },
    permissionsNote: {
      en: "Requires system permission view access.",
      sv: "Kräver läsbehörighet för behörighetskatalogen.",
      fi: "Vaatii oikeusluettelon lukuoikeuden.",
    },
    keywords: ["access", "rbac", "security", "behörighet", "rättigheter", "oikeudet"],
  },
  {
    prefix: "/admin/settings/audit",
    label: "Audit log",
    group: "Settings",
    summary: {
      en: "Inspect an immutable chronological trail of privilege, group, role, and sensitive security changes across the association.",
      sv: "Granska en oföränderlig historik över behörighets-, grupp- och säkerhetsändringar i föreningen.",
      fi: "Tarkastele muuttumatonta lokia käyttöoikeus-, ryhmä- ja turvallisuusmuutoksista.",
    },
    sections: {
      en: ["Search or filter privilege changes. Entries are read-only."],
      sv: ["Sök eller filtrera behörighetsändringar. Posterna är skrivskyddade."],
      fi: ["Hae tai suodata käyttöoikeusmuutoksia. Kohdat ovat vain luettavia."],
    },
    tasks: [
      {
        id: "audit-investigate",
        title: {
          en: "Trace when and by whom a permission changed",
          sv: "Spåra när och av vem en behörighet ändrades",
          fi: "Selvitä milloin ja kuka muutti käyttöoikeuksia",
        },
        steps: {
          en: [
            "Use the search box and Filters bar to filter by actor, target user, or action type.",
            "Review timestamps and metadata in the read-only log table.",
          ],
          sv: [
            "Använd sökfältet och Filter för att filtrera på utförare, målperson eller typ av ändring.",
            "Granska tidpunkter och detaljer i den skrivskyddade tabellen.",
          ],
          fi: [
            "Suodata hakukentällä ja Suodattimilla tekijän, kohteen tai tapahtumatyypin mukaan.",
            "Tarkista aikaleimat ja tiedot vain luettavasta taulukosta.",
          ],
        },
      },
    ],
    rules: {
      en: ["Audit log rows cannot be edited or deleted from the admin UI."],
      sv: ["Poster i ändringsloggen kan aldrig redigeras eller raderas från kontrollpanelen."],
      fi: ["Tarkastuslokin rivejä ei voi muokata eikä poistaa hallintapaneelista."],
    },
    permissionsNote: {
      en: "Requires system audit log view permission.",
      sv: "Kräver läsbehörighet för ändringsloggen.",
      fi: "Vaatii tarkastuslokin lukuoikeuden.",
    },
    keywords: ["log", "history", "security", "ändringslogg", "logg", "tarkastusloki"],
  },
  {
    prefix: "/admin/settings/agent-access",
    label: "Agent access",
    group: "Settings",
    summary: {
      en: "Manage OAuth clients, issued access tokens, agent audit logs, and registration policies for external integrations and AI agents.",
      sv: "Hantera OAuth-klienter, utfärdade åtkomsttoken, agentens ändringslogg och registreringsregler för externa verktyg och AI-agenter.",
      fi: "Hallitse OAuth-asiakkaita, myönnettyjä tunnuksia, agenttilokia ja rekisteröintiasetuksia.",
    },
    sections: {
      en: ["Manage OAuth clients, issued tokens, the agent audit log, and registration settings."],
      sv: ["Hantera OAuth-klienter, utfärdade token, agentloggen och registreringsinställningar."],
      fi: [
        "Hallitse OAuth-asiakkaita, myönnettyjä tunnuksia, agentin tarkastuslokia ja rekisteröintiasetuksia.",
      ],
    },
    tasks: [
      {
        id: "agent-access-revoke",
        title: {
          en: "Review or revoke an active agent token",
          sv: "Granska eller återkalla en aktiv agent-token",
          fi: "Tarkista tai peru aktiivinen agenttitunnus",
        },
        steps: {
          en: [
            "Open the Tokens section to see all issued tokens, their scopes, and last-used timestamps.",
            "Revoke any unused or suspicious token immediately; check the Agent audit section to inspect recent tool calls.",
          ],
          sv: [
            "Öppna avsnittet Token för att se alla utfärdade token, deras behörigheter och när de senast användes.",
            "Återkalla oanvända eller misstänkta token direkt, och kontrollera Agentloggen för att se vad de gjort.",
          ],
          fi: [
            "Avaa Tunnukset-osio nähdäksesi myönnetyt tunnukset, niiden laajuudet ja viimeisimmän käytön.",
            "Peru käyttämättömät tai epäilyttävät tunnukset heti ja tarkista Agenttiloki.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "OAuth client secrets are shown only once on creation; store them securely.",
        "Tokens can never exceed the permissions of the authorizing user and the client's allowed scopes.",
      ],
      sv: [
        "OAuth-hemligheter visas bara en gång när klienten skapas; spara dem säkert.",
        "En token kan aldrig få fler behörigheter än användaren som godkände den och klientens tillåtna behörighetsomfång.",
      ],
      fi: [
        "OAuth-salaisuudet näytetään vain kerran luonnin yhteydessä.",
        "Tunnukset eivät koskaan ylitä valtuuttavan käyttäjän tai asiakkaan sallittuja oikeuksia.",
      ],
    },
    permissionsNote: {
      en: "Separate permissions govern OAuth clients, tokens, audit logs, and registration settings.",
      sv: "OAuth-klienter, token, loggar och inställningar styrs av egna behörigheter.",
      fi: "OAuth-asiakkailla, tunnuksilla, lokeilla ja asetuksilla on erilliset oikeudet.",
    },
    keywords: ["oauth", "mcp", "api", "token", "ai", "agent", "agentåtkomst", "agenttipääsy"],
  },
];
