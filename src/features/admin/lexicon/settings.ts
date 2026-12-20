import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  Scopes: {
    sv: "Behörighetsomfång",
    fi: "Oikeusalueet",
  },
  Permission: {
    sv: "Behörighet",
    fi: "Käyttöoikeus",
  },
  Permissions: {
    sv: "Behörigheter",
    fi: "Käyttöoikeudet",
  },
  Group: {
    sv: "Grupp",
    fi: "Ryhmä",
  },
  Groups: {
    sv: "Grupper",
    fi: "Ryhmät",
  },
  "Staff group": {
    sv: "Admingrupp",
    fi: "Henkilöstöryhmä",
  },
  "Audit log": {
    sv: "Ändringslogg",
    fi: "Tarkastusloki",
  },
  "Agent access": {
    sv: "Agentåtkomst",
    fi: "Agentin käyttöoikeus",
  },
  "Continue to client": {
    sv: "Fortsätt till klienten",
    fi: "Jatka asiakkaaseen",
  },
  "Sanitized log of MCP tool invocations and administrative token actions.": {
    sv: "Sanerad logg över MCP-verktygsanrop och administrativa tokenåtgärder.",
    fi: "Suodatettu loki MCP-työkalukutsuista ja hallinnollisista tunnustoiminnoista.",
  },
  "Name, redirect URIs, scopes, and client type.": {
    sv: "Namn, omdirigerings-URI:er, behörighetsomfång och klienttyp.",
    fi: "Nimi, uudelleenohjaus-URI:t, oikeusalueet ja asiakastyyppi.",
  },
  "You have view access to this client.": {
    sv: "Du har läsbehörighet till den här klienten.",
    fi: "Sinulla on lukuoikeus tähän asiakkaaseen.",
  },
  "Deleting an OAuth client revokes its active tokens and cannot be undone.": {
    sv: "När en OAuth-klient tas bort återkallas dess aktiva token och det går inte att ångra.",
    fi: "OAuth-asiakkaan poistaminen mitätöi sen aktiiviset tunnukset, eikä sitä voi perua.",
  },
  "Delete client": {
    sv: "Ta bort klient",
    fi: "Poista asiakas",
  },
  "Permanently delete this OAuth client and revoke its active tokens?": {
    sv: "Ta bort den här OAuth-klienten permanent och återkalla dess aktiva token?",
    fi: "Poistetaanko tämä OAuth-asiakas pysyvästi ja mitätöidäänkö sen aktiiviset tunnukset?",
  },
  "Manage OAuth 2.1 PKCE clients, redirect URIs, and allowed scopes.": {
    sv: "Hantera OAuth 2.1 PKCE-klienter, omdirigerings-URI:er och tillåtna behörighetsomfång.",
    fi: "Hallitse OAuth 2.1 PKCE -asiakkaita, uudelleenohjaus-URI:ja ja sallittuja oikeusalueita.",
  },
  "Register an OAuth 2.1 PKCE client and choose its redirect URIs and scopes.": {
    sv: "Registrera en OAuth 2.1 PKCE-klient och välj dess omdirigerings-URI:er och behörighetsomfång.",
    fi: "Rekisteröi OAuth 2.1 PKCE -asiakas ja valitse sen uudelleenohjaus-URI:t ja oikeusalueet.",
  },
  "OAuth client created": {
    sv: "OAuth-klient skapad",
    fi: "OAuth-asiakas luotu",
  },
  "Copy the generated client secret now. It will not be shown again.": {
    sv: "Kopiera den skapade klienthemligheten nu. Den visas inte igen.",
    fi: "Kopioi luotu asiakassalaisuus nyt. Sitä ei näytetä uudelleen.",
  },
  "Control dynamic client registration (RFC 7591) for public PKCE clients.": {
    sv: "Styr dynamisk klientregistrering (RFC 7591) för publika PKCE-klienter.",
    fi: "Hallitse dynaamista asiakasrekisteröintiä (RFC 7591) julkisille PKCE-asiakkaille.",
  },
  "When enabled, MCP clients can register themselves and receive a client ID and registration access token.":
    {
      sv: "När detta är aktiverat kan MCP-klienter registrera sig själva och få ett klient-ID och en registreringstoken.",
      fi: "Kun käytössä, MCP-asiakkaat voivat rekisteröityä itse ja saada asiakastunnisteen sekä rekisteröintitunnuksen.",
    },
  "Personal access tokens and OAuth bearer tokens issued across members.": {
    sv: "Personliga åtkomsttoken och OAuth-bärartoken som utfärdats för medlemmar.",
    fi: "Jäsenille myönnetyt henkilökohtaiset käyttötunnukset ja OAuth-tunnukset.",
  },
  "Immutable log of group, permission, and privilege changes.": {
    sv: "Oföränderlig ändringslogg över grupp-, behörighets- och rättighetsändringar.",
    fi: "Muuttumaton loki ryhmä-, käyttöoikeus- ja valtuusmuutoksista.",
  },
  "Bundle permissions into editable groups. Changes take effect on the next request.": {
    sv: "Samla behörigheter i redigerbara grupper. Ändringar träder i kraft vid nästa begäran.",
    fi: "Kokoa käyttöoikeudet muokattaviin ryhmiin. Muutokset tulevat voimaan seuraavalla pyynnöllä.",
  },
  "Create a group, then choose its permissions and members on the change page.": {
    sv: "Skapa en grupp och välj sedan dess behörigheter och medlemmar på redigeringssidan.",
    fi: "Luo ryhmä ja valitse sitten sen käyttöoikeudet ja jäsenet muokkaussivulla.",
  },
  "Name and description. Granting any action permission on the next screen gives members access to the control panel.":
    {
      sv: "Namn och beskrivning. Om någon åtgärdsbehörighet ges på nästa sida får medlemmarna åtkomst till kontrollpanelen.",
      fi: "Nimi ja kuvaus. Minkä tahansa toiminto-oikeuden myöntäminen seuraavassa näkymässä antaa jäsenille pääsyn hallintapaneeliin.",
    },
  "Read-only registry of all implemented permissions and which groups currently grant them.": {
    sv: "Skrivskyddat register över alla implementerade behörigheter och vilka grupper som ger dem.",
    fi: "Vain luettava luettelo kaikista toteutetuista käyttöoikeuksista ja niitä myöntävistä ryhmistä.",
  },
  "No permissions match these filters": {
    sv: "Inga behörigheter matchar dessa filter",
    fi: "Yksikään käyttöoikeus ei vastaa näitä suodattimia",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
