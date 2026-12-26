import { m } from "@/paraglide/messages";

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
  dynamicClientBadge: string;
  adminConfiguredBadge: string;
  dynamicClientWarningTitle: string;
  dynamicClientWarningBody: string;
  lookalikeWarningTitle: string;
  lookalikeWarningBody: (association: string) => string;
  redirectDestinationLabel: string;
  clientIdLabel: string;
  scopesFieldset: string;
  approve: string;
  deny: string;
  selectScopeError: string;
  authorizeError: string;
  redirectError: string;
}

export function getAgentAccessCopy(locale: string): AgentAccessCopy {
  const opts: { locale: AgentAccessLocale } = {
    locale: locale === "en" ? "en" : locale === "fi" ? "fi" : "sv",
  };
  return {
    title: m.agent_title({}, opts),
    intro: m.agent_intro({}, opts),
    mcpEndpoint: m.agent_mcp_endpoint({}, opts),
    handlesLink: m.agent_handles_link({}, opts),
    securityLink: m.agent_security_link({}, opts),
    privacyNotice: m.agent_privacy_notice({}, opts),
    newToken: m.agent_new_token({}, opts),
    copyNowTitle: m.agent_copy_now_title({}, opts),
    copyNowDesc: m.agent_copy_now_desc({}, opts),
    createTitle: m.agent_create_title({}, opts),
    nameLabel: m.agent_name_label({}, opts),
    ttlLabel: m.agent_ttl_label({}, opts),
    scopesLegend: m.agent_scopes_legend({}, opts),
    scopesHint: m.agent_scopes_hint({}, opts),
    createButton: m.agent_create_button({}, opts),
    creating: m.agent_creating({}, opts),
    noTokens: m.agent_no_tokens({}, opts),
    noScopes: m.agent_no_scopes({}, opts),
    statusRevoked: m.agent_status_revoked({}, opts),
    statusExpired: m.agent_status_expired({}, opts),
    statusActive: m.agent_status_active({}, opts),
    created: m.agent_created({}, opts),
    expires: m.agent_expires({}, opts),
    lastUsed: m.agent_last_used({}, opts),
    neverUsed: m.agent_never_used({}, opts),
    revoke: m.agent_revoke({}, opts),
    scopeError: m.agent_scope_error({}, opts),
    createError: m.agent_create_error({}, opts),
    revokeError: m.agent_revoke_error({}, opts),
    handlesTitle: m.agent_handles_title({}, opts),
    handlesIntro: m.agent_handles_intro({}, opts),
    backToAgentAccess: m.agent_back_to_agent_access({}, opts),
    searchLabel: m.agent_search_label({}, opts),
    tokenFilterLabel: m.agent_token_filter_label({}, opts),
    allTokens: m.agent_all_tokens({}, opts),
    searchButton: m.agent_search_button({}, opts),
    colHandle: m.agent_col_handle({}, opts),
    colTarget: m.agent_col_target({}, opts),
    colToken: m.agent_col_token({}, opts),
    colLastSeen: m.agent_col_last_seen({}, opts),
    handlesEmpty: m.agent_handles_empty({}, opts),
    handlesError: m.agent_handles_error({}, opts),
    authorizeTitle: m.agent_authorize_title({}, opts),
    authorizeSignIn: m.agent_authorize_sign_in({}, opts),
    authorizeLoadError: m.agent_authorize_load_error({}, opts),
    forbiddenMessage: m.agent_forbidden_message({}, opts),
    unknownClient: m.agent_unknown_client({}, opts),
    invalidRedirect: m.agent_invalid_redirect({}, opts),
    invalidScope: m.agent_invalid_scope({}, opts),
    invalidRequest: m.agent_invalid_request({}, opts),
    authorizePrefix: m.agent_authorize_prefix({}, opts),
    authorizePrompt: m.agent_authorize_prompt({}, opts),
    dynamicClientBadge: m.agent_authorize_dynamic_badge({}, opts),
    adminConfiguredBadge: m.agent_authorize_admin_badge({}, opts),
    dynamicClientWarningTitle: m.agent_authorize_dynamic_warning_title({}, opts),
    dynamicClientWarningBody: m.agent_authorize_dynamic_warning_body({}, opts),
    lookalikeWarningTitle: m.agent_authorize_lookalike_title({}, opts),
    lookalikeWarningBody: (association: string) =>
      m.agent_authorize_lookalike_body({ association }, opts),
    redirectDestinationLabel: m.agent_authorize_redirect_destination({}, opts),
    clientIdLabel: m.agent_authorize_client_id({}, opts),
    scopesFieldset: m.agent_scopes_fieldset({}, opts),
    approve: m.agent_approve({}, opts),
    deny: m.agent_deny({}, opts),
    selectScopeError: m.agent_select_scope_error({}, opts),
    authorizeError: m.agent_authorize_error({}, opts),
    redirectError: m.agent_redirect_error({}, opts),
  };
}
