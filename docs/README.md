# Documentation

## Guides and Operations

| Document | Covers |
| --- | --- |
| [adding-a-feature.md](./adding-a-feature.md) | End-to-end checklist for adding a vertical feature slice and wiring it into admin, permissions, and flags |
| [security.md](./security.md) | Authentication, database-backed permissions, staff groups, member profiles, and security controls |
| [performance.md](./performance.md) | Latency budgets, D1 query discipline, Workers edge caching, and EU D1 baseline |
| [data-migration.md](./data-migration.md) | Repeatable Django-to-D1 import pipeline, preserved auth/2FA/passkeys, and known limits |
| [cutover-runbook.md](./cutover-runbook.md) | Per-association Cloudflare provisioning, rehearsal, live DNS cutover, and rollback |

## Behavioral Specs (`docs/specs/`)

| Spec | Domain |
| --- | --- |
| [agentaccess.md](./specs/agentaccess.md) | OAuth 2.1, personal tokens, opaque handle mapping, and MCP tools |
| [association-modules.md](./specs/association-modules.md) | Booking, expenses, alumni, attendance, CTF, Klotterplanket, and Lucia |
| [billing.md](./specs/billing.md) | Finnish 7-3-1 references, selection pricing, and outbox invoicing |
| [content-and-community.md](./specs/content-and-community.md) | Static pages, navigation, news, functionaries, feedback, and harassment |
| [email.md](./specs/email.md) | Transactional email adapter (Cloudflare Email Sending / Resend) and outbox queue |
| [events.md](./specs/events.md) | Event visibility, capacity/reserve overflow, Durable Object registration, and live WebSockets |
| [feature-flags.md](./specs/feature-flags.md) | Per-association feature flags, route/permission gating, and homepage composition |
| [media-archives-polls.md](./specs/media-archives-polls.md) | Direct B2 uploads, gallery, archive, exam bank, publications, and polls |
| [members.md](./specs/members.md) | Account lifecycle, legacy password migration, 2FA/passkeys, and GDPR |
| [routing-and-feeds.md](./specs/routing-and-feeds.md) | Legacy Django URL redirects, Atom news feed, and iCalendar event feed |
| [turnstile.md](./specs/turnstile.md) | Cloudflare Turnstile bot verification on public write endpoints |
