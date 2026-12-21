# Agent Access Spec (`src/features/agentaccess`)

## OAuth 2.1

- Discovery metadata advertises `/oauth/authorize`, `/api/v1/oauth/token`, PKCE `S256`, and the association's exposed scopes.
- `/oauth/authorize` requires a signed-in active staff member (with verified 2FA when enabled), validates the registered client and redirect URI, requires `response_type=code` and `code_challenge_method=S256`, and shows the requested scopes before approval.
- Approval stores a single-use 5-minute authorization code in KV and redirects with `code` and `state`; denial redirects with `error=access_denied`. Token exchange verifies the PKCE verifier and issues a hashed bearer token for `/mcp`.
- Staff manage OAuth clients, issued tokens, audit logs, and the RFC 7591 Dynamic Client Registration toggle at `/admin/settings/agent-access` (`agentaccess.client.*`, `agentaccess.token.*`, `agentaccess.audit.view`). When DCR is enabled, `/.well-known/oauth-authorization-server` advertises `/api/v1/oauth/register` for public PKCE clients, with RFC 7592 management authenticated via hashed `registration_access_token`.

## Personal Tokens

- `/members/agent-access` lets active staff create and revoke scoped personal tokens. Plaintext tokens are displayed once; only SHA-256 hashes are persisted.
- Exposed apps are filtered by association feature flags. Sensitive apps (`harassment`, `feedback`, `alumni`, `admin`, `auth`, `sessions`, `oauth2_provider`, `agentaccess`) are permanently excluded in `FORBIDDEN_MCP_APPS`.

## Handle Mapping

- Opaque per-token handles emitted by MCP tools (bookings, expense claims, members, billing invoices) are recorded in `agent_handle_mappings`.
- `/members/agent-access/handles` lets staff inspect handles emitted by their tokens; member identities resolve only for viewers with `members.member.view` (respecting `members.member.manage_lifetime`).

## MCP (`/mcp`)

- Accepts JSON-RPC 2.0 `POST` requests with a bearer token (256 KiB body limit).
- Every request reloads the token owner's live D1 permissions and rejects inactive or non-staff owners.
- Scope permission requirements (`SCOPE_REQUIRED_PERMISSIONS`) are derived directly from `MCP_TOOL_CATALOG` (67 tools across 18 exposed apps) and fail closed.
- Personal-data models (`members`, `expenses`, `booking`, `billing`) expose pseudonymous serializers with opaque handles and zero raw PII. Editorial mutations delegate to owning feature services and enforce distinct permissions (such as `news.post.publish`).
- Audit rows record tool name, action, outcome, and sanitized arguments only.
