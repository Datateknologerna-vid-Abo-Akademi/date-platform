# Agent Access Contract (`src/features/agentaccess`)

## OAuth 2.1

- Discovery metadata advertises `/oauth/authorize`, `/api/v1/oauth/token`, PKCE `S256`, and the association's exposed scopes.
- `/oauth/authorize` is a real consent page. It requires a signed-in member, validates the registered client and redirect URI, requires `response_type=code` and `code_challenge_method=S256`, and renders the requested scopes before approval.
- Approval issues a single-use five-minute authorization code in KV and redirects to the registered URI with `code` and the original `state`. Denial redirects with `error=access_denied`.
- Codes can only be exchanged with the matching PKCE verifier. A successful exchange returns a bearer token for `/mcp`.
- Staff manage OAuth clients, issued tokens, audit logs, and the RFC 7591 Dynamic Client Registration toggle at `/admin/settings/agent-access` (guarded by `agentaccess.client.*`, `agentaccess.token.*`, `agentaccess.audit.view`).
- When DCR is enabled, `/.well-known/oauth-authorization-server` advertises `registration_endpoint: /api/v1/oauth/register` for public PKCE clients, and RFC 7592 management (`GET`/`DELETE /api/v1/oauth/register/:clientId`) is authenticated with a hashed `registration_access_token`.

## Personal tokens

- `/members/agent-access` lists active and revoked personal tokens, creates a token with selected scopes, and revokes a token.
- A new token is displayed once and never stored in plaintext; only its SHA-256 hash is persisted.
- Scopes are limited to the association's exposed apps and feature flags. Harassment, feedback, alumni, admin, auth, sessions, OAuth provider, and agent-access scopes are permanently excluded.
- Profile pages and OAuth authorization require active staff (any action permission or superuser) and, when enabled, a 2FA-verified session. The token list shows the MCP endpoint, a privacy notice, and per-token scopes, TTL status, creation, expiry, and last use. The UI localizes Swedish, English, and Finnish copy.

## Handle mapping

- Opaque per-token handles emitted by MCP tools (bookings, expense claims, and members) are recorded in `agent_handle_mappings` with the owning user, token, target app/model/id, and first/last seen timestamps.
- `/members/agent-access/handles` lists a staff user's token handles with search and token filtering. Member identities are resolved only for viewers holding `members.member.view` (and respecting `members.member.manage_lifetime` object scope); other rows show `-`. Superusers see all mappings.

## MCP

- `/mcp` accepts JSON-RPC 2.0 POST requests with the bearer token, enforces the 256 KiB body limit, and filters tools by association feature flags, granted OAuth/PAT scope, and live D1 permissions.
- Every advertised OAuth/PAT scope across all 12 exposed apps is backed by concrete MCP tools (26 tools total across events, news CRUD, static pages/navigation CRUD, polls, bookings/rooms, expenses, attendance, CTF events/flags, gallery, publications, pseudonymous members, and ads CRUD). Personal-data models (`members`, `expenses`, `booking`) are strictly pseudonymous read-only with opaque handles and zero PII; editorial mutations delegate through their owning feature services and enforce distinct permissions (such as `news.post.publish` for publishing).
- Every MCP request reloads the token owner's current D1 permissions, rejects inactive or non-staff owners, and filters/calls tools using both the token scope and the owner's current permission for that scope.
- Audit rows store the tool name, action, outcome, and sanitized arguments only.

## Tests

`tests/workers/milestone4-runtime.test.ts` covers discovery metadata, PKCE exchange, bearer MCP calls, sensitive-field stripping, personal token listing/revocation, staff OAuth client registry CRUD, admin token revocation, and RFC 7591/7592 dynamic client registration.
