export type AgentAccessLocale = "sv" | "en" | "fi";

export interface AgentAccessCopy {
  title: string;
  intro: string;
  mcpEndpoint: string;
  handlesLink: string;
  securityLink: string;
  privacyNotice: string;
  newToken: string;
  copyNowTitle: string;
  copyNowDesc: string;
  createTitle: string;
  nameLabel: string;
  ttlLabel: string;
  scopesLegend: string;
  scopesHint: string;
  createButton: string;
  creating: string;
  noTokens: string;
  noScopes: string;
  statusRevoked: string;
  statusExpired: string;
  statusActive: string;
  created: string;
  expires: string;
  lastUsed: string;
  neverUsed: string;
  revoke: string;
  scopeError: string;
  createError: string;
  revokeError: string;
  handlesTitle: string;
  handlesIntro: string;
  backToAgentAccess: string;
  searchLabel: string;
  tokenFilterLabel: string;
  allTokens: string;
  searchButton: string;
  colHandle: string;
  colTarget: string;
  colToken: string;
  colLastSeen: string;
  handlesEmpty: string;
  handlesError: string;
  authorizeTitle: string;
  authorizeSignIn: string;
  authorizeLoadError: string;
  forbiddenMessage: string;
  unknownClient: string;
  invalidRedirect: string;
  invalidScope: string;
  invalidRequest: string;
  authorizePrefix: string;
  authorizePrompt: string;
  scopesFieldset: string;
  approve: string;
  deny: string;
  selectScopeError: string;
  authorizeError: string;
  redirectError: string;
}

const COPY: Record<AgentAccessLocale, AgentAccessCopy> = {
  sv: {
    title: "Agentåtkomst (MCP)",
    intro:
      "Här kan du skapa personliga åtkomstnycklar för AI-agenter som ansluter till webbplatsens MCP-slutpunkt. En agent kan aldrig göra mer än ditt eget konto har behörighet till i admin.",
    mcpEndpoint: "MCP-slutpunkt:",
    handlesLink: "Handle-mappning",
    securityLink: "Tillbaka till kontosäkerhet",
    privacyNotice:
      "Observera: Medlemsuppgifter pseudonymiseras med nyckelspecifika handles, men pseudonymiserade poster skickas ändå vidare till den modellleverantör som din agent använder.",
    newToken: "Ny nyckel",
    copyNowTitle: "Kopiera din nya nyckel nu",
    copyNowDesc:
      "Denna nyckel visas bara en gång och kan inte hämtas igen efter att du laddat om sidan.",
    createTitle: "Skapa ny personlig nyckel",
    nameLabel: "Namn",
    ttlLabel: "Giltig i (dagar, 1-90)",
    scopesLegend: "Behörighetsområden",
    scopesHint: "Inga behörighetsområden är förvalda. Skrivåtkomst ger aldrig raderingsåtkomst.",
    createButton: "Skapa nyckel",
    creating: "Skapar...",
    noTokens: "Du har inga personliga agentnycklar ännu.",
    noScopes: "Ditt konto har inga behörighetsområden som du kan ge en agent.",
    statusRevoked: "Återkallad",
    statusExpired: "Utgången",
    statusActive: "Aktiv",
    created: "Skapad",
    expires: "Upphör",
    lastUsed: "Senast använd",
    neverUsed: "Aldrig använd",
    revoke: "Återkalla",
    scopeError: "Välj minst ett giltigt behörighetsområde som du har rätt att bevilja.",
    createError: "Kunde inte skapa nyckeln.",
    revokeError: "Kunde inte återkalla nyckeln.",
    handlesTitle: "Handle-mappning",
    handlesIntro:
      "Här kan du slå upp vilka pseudonymiserade handles som dina nycklar har sett och vilken medlem eller post de motsvarar.",
    backToAgentAccess: "Tillbaka till agentåtkomst",
    searchLabel: "Sök handle",
    tokenFilterLabel: "Nyckel",
    allTokens: "Alla nycklar",
    searchButton: "Sök",
    colHandle: "Handle",
    colTarget: "Medlem / Mål",
    colToken: "Nyckel",
    colLastSeen: "Senast sedd",
    handlesEmpty: "Inga handles matchade din sökning.",
    handlesError: "Kunde inte ladda handle-mappningarna.",
    authorizeTitle: "Auktorisera en agent",
    authorizeSignIn: "Logga in för att fortsätta",
    authorizeLoadError: "Kunde inte läsa auktoriseringsförfrågan.",
    forbiddenMessage: "Personalåtkomst krävs för att auktorisera MCP-agenter.",
    unknownClient: "Okänd klient.",
    invalidRedirect: "Omdirigeringsadressen är inte registrerad för denna klient.",
    invalidScope: "De begärda behörighetsområdena är inte tillåtna för ditt konto.",
    invalidRequest: "Auktoriseringsförfrågan är ogiltig.",
    authorizePrefix: "Auktorisera",
    authorizePrompt: "ber om åtkomst till",
    scopesFieldset: "Behörighetsområden",
    approve: "Godkänn",
    deny: "Avvisa",
    selectScopeError: "Välj minst ett behörighetsområde att godkänna.",
    authorizeError: "Auktoriseringsförfrågan är ogiltig eller otillåten.",
    redirectError: "Omdirigeringsadressen är ogiltig.",
  },
  en: {
    title: "Agent access (MCP)",
    intro:
      "Create personal access tokens for AI agents that connect to the site's MCP endpoint. An agent can never do more than your own account is permitted to do in the admin.",
    mcpEndpoint: "MCP endpoint:",
    handlesLink: "Handle mapping",
    securityLink: "Back to account security",
    privacyNotice:
      "Note: Member details are pseudonymized with token-specific handles, but pseudonymized records are still sent to the model provider your agent uses.",
    newToken: "New token",
    copyNowTitle: "Copy your new token now",
    copyNowDesc: "It is shown only once and cannot be recovered after you reload the page.",
    createTitle: "Create a personal token",
    nameLabel: "Name",
    ttlLabel: "Valid for (days, 1-90)",
    scopesLegend: "Scopes",
    scopesHint: "No scopes are selected by default. Write access never grants delete access.",
    createButton: "Create token",
    creating: "Creating...",
    noTokens: "You have no personal agent tokens yet.",
    noScopes: "Your account has no scopes you can grant to an agent.",
    statusRevoked: "Revoked",
    statusExpired: "Expired",
    statusActive: "Active",
    created: "Created",
    expires: "Expires",
    lastUsed: "Last used",
    neverUsed: "Never used",
    revoke: "Revoke",
    scopeError: "Select at least one valid scope you have permission to grant.",
    createError: "Could not create the token.",
    revokeError: "Could not revoke the token.",
    handlesTitle: "Handle mapping",
    handlesIntro:
      "Look up the pseudonymized handles emitted by your tokens and which member or object they refer to.",
    backToAgentAccess: "Back to agent access",
    searchLabel: "Search handle",
    tokenFilterLabel: "Token",
    allTokens: "All tokens",
    searchButton: "Search",
    colHandle: "Handle",
    colTarget: "Member / Target",
    colToken: "Token",
    colLastSeen: "Last seen",
    handlesEmpty: "No handles matched your search.",
    handlesError: "Could not load handle mappings.",
    authorizeTitle: "Authorize an agent",
    authorizeSignIn: "Sign in to continue",
    authorizeLoadError: "Could not load the authorization request.",
    forbiddenMessage: "Staff access is required to authorize MCP agents.",
    unknownClient: "Unknown client.",
    invalidRedirect: "The redirect URI is not registered for this client.",
    invalidScope: "The requested scopes are not allowed for your account.",
    invalidRequest: "The authorization request is invalid.",
    authorizePrefix: "Authorize",
    authorizePrompt: "is asking for access to",
    scopesFieldset: "Scopes",
    approve: "Approve",
    deny: "Deny",
    selectScopeError: "Select at least one scope to approve.",
    authorizeError: "The authorization request is invalid or forbidden.",
    redirectError: "The redirect URI is invalid.",
  },
  fi: {
    title: "Agenttipääsy (MCP)",
    intro:
      "Luo henkilökohtaisia käyttöavaimia tekoälyagenteille, jotka yhdistävät sivuston MCP-päätepisteeseen. Agentti ei voi koskaan tehdä enempää kuin oma tilisi saa hallinnossa tehdä.",
    mcpEndpoint: "MCP-päätepiste:",
    handlesLink: "Handle-kartoitus",
    securityLink: "Takaisin tilin tietoturvaan",
    privacyNotice:
      "Huom: Jäsentiedot pseudonymisoidaan avainkohtaisilla handleilla, mutta pseudonymisoidut tiedot lähetetään silti agenttisi käyttämälle mallipalveluntarjoajalle.",
    newToken: "Uusi avain",
    copyNowTitle: "Kopioi uusi avaimesi nyt",
    copyNowDesc:
      "Avain näytetään vain kerran, eikä sitä voi hakea uudelleen sivun lataamisen jälkeen.",
    createTitle: "Luo henkilökohtainen avain",
    nameLabel: "Nimi",
    ttlLabel: "Voimassa (päiviä, 1-90)",
    scopesLegend: "Käyttöoikeudet",
    scopesHint:
      "Käyttöoikeuksia ei ole valittu valmiiksi. Kirjoitusoikeus ei koskaan sisällä poisto-oikeutta.",
    createButton: "Luo avain",
    creating: "Luodaan...",
    noTokens: "Sinulla ei ole vielä henkilökohtaisia agenttiavaimia.",
    noScopes: "Tililläsi ei ole käyttöoikeuksia, joita voisit antaa agentille.",
    statusRevoked: "Peruutettu",
    statusExpired: "Vanhentunut",
    statusActive: "Aktiivinen",
    created: "Luotu",
    expires: "Vanhenee",
    lastUsed: "Viimeksi käytetty",
    neverUsed: "Ei käytetty",
    revoke: "Peruuta",
    scopeError: "Valitse vähintään yksi kelvollinen käyttöoikeus, jonka voit myöntää.",
    createError: "Avaimen luominen epäonnistui.",
    revokeError: "Avaimen peruuttaminen epäonnistui.",
    handlesTitle: "Handle-kartoitus",
    handlesIntro:
      "Täällä voit tarkistaa, mitkä pseudonymisoidut handlet avaimesi ovat nähneet ja mitä jäsentä tai kohdetta ne vastaavat.",
    backToAgentAccess: "Takaisin agenttipääsyyn",
    searchLabel: "Hae handlea",
    tokenFilterLabel: "Avain",
    allTokens: "Kaikki avaimet",
    searchButton: "Hae",
    colHandle: "Handle",
    colTarget: "Jäsen / Kohde",
    colToken: "Avain",
    colLastSeen: "Viimeksi nähty",
    handlesEmpty: "Yksikään handle ei vastannut hakuasi.",
    handlesError: "Handle-kartoituksen lataaminen epäonnistui.",
    authorizeTitle: "Valtuuta agentti",
    authorizeSignIn: "Kirjaudu sisään jatkaaksesi",
    authorizeLoadError: "Valtuutuspyynnön lataaminen epäonnistui.",
    forbiddenMessage: "MCP-agenttien valtuuttaminen vaatii henkilökunnan käyttöoikeuden.",
    unknownClient: "Tuntematon asiakas.",
    invalidRedirect: "Uudelleenohjausosoitetta ei ole rekisteröity tälle asiakkaalle.",
    invalidScope: "Pyydetyt käyttöoikeudet eivät ole sallittuja tilillesi.",
    invalidRequest: "Valtuutuspyyntö on virheellinen.",
    authorizePrefix: "Valtuuta",
    authorizePrompt: "pyytää pääsyä kohteeseen",
    scopesFieldset: "Käyttöoikeudet",
    approve: "Hyväksy",
    deny: "Hylkää",
    selectScopeError: "Valitse vähintään yksi hyväksyttävä käyttöoikeus.",
    authorizeError: "Valtuutuspyyntö on virheellinen tai kielletty.",
    redirectError: "Uudelleenohjausosoite on virheellinen.",
  },
};

export function getAgentAccessCopy(locale: string): AgentAccessCopy {
  if (locale === "en") return COPY.en;
  if (locale === "fi") return COPY.fi;
  return COPY.sv;
}
