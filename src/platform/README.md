# Platform (`src/platform/`)

Shared infrastructure used across feature slices. Platform code stays feature-agnostic except for reviewed composition roots (`database/schema.ts`, `auth/session.ts`, `permissions/services/`, `seo/crawl.ts`, `jobs/scheduled.ts`).

| Module                                | Responsibility                                                                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth/`                               | Better Auth setup, session actor resolution (`getCurrentActor`, `requirePermission`), legacy password upgrade, passkeys, D1 auth rate limits |
| `database/`                           | Request-scoped Drizzle client (`createDb(env.DB)`), schema barrel (`schema.ts`), D1 error helpers                                            |
| `permissions/`                        | Typed `PERMISSION_CATALOGUE`, staff groups, effective-permission resolution, seeding (`pnpm permissions:sync`)                               |
| `feature-registry.ts` / `features.ts` | Maps every `AssociationFeatures` flag to owned public routes, admin routes, and permission prefixes                                          |
| `storage/`                            | Backblaze B2 SigV4 signing (`aws4fetch`), upload scope policies, safe prefixed storage-key checks                                            |
| `cache/`                              | Workers edge caching policy (`Cloudflare-CDN-Cache-Control`) and instant `Cache-Tag` purge helpers                                           |
| `jobs/`                               | Cloudflare Queue job schemas, transactional `job_outbox`, idempotency claims, thin consumer dispatcher                                       |
| `email/`                              | Shared email adapter (Cloudflare Email Sending with Resend fallback) and branded HTML templates                                              |
| `security/`                           | CSP / HTTP security headers, Turnstile verification, rich HTML sanitizer, log redaction                                                      |
| `i18n/` / `seo/` / `routing/`         | Locale helpers (`sv`, `en`, `fi`), sitemap/OG metadata, legacy URL redirects                                                                 |

## Key Workers rules

- Never hold request-scoped bindings (`DB`, `KV`, `JOBS`, `EMAIL`) in module-level singletons.
- Regenerate `.cloudflare/types/index.d.ts` with `pnpm cf-typegen` after editing `cloudflare.config.ts`.
- See [`docs/security.md`](../../docs/security.md) and [`docs/performance.md`](../../docs/performance.md).
