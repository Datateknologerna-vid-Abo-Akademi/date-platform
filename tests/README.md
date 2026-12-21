# Tests (`tests/`)

Automated verification suites protecting domain behavior, Workers runtime correctness, and architectural invariants.

| Directory  | What it runs                                                                                                                                                     | Command             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `unit/`    | Pure unit tests and mechanical guardrails (feature registry, permission guards, import boundaries, FK indexes, GDPR coverage, translation parity, bundle limits) | `pnpm test`         |
| `parity/`  | Domain invariant and legacy compatibility tests (auth, events, billing, polls, agentaccess, Django migration mappers)                                            | `pnpm test`         |
| `workers/` | Real Cloudflare Workers runtime tests against D1, Durable Objects, Queues, and Hono (`@cloudflare/vitest-plugin`)                                                | `pnpm test:workers` |
| `e2e/`     | Playwright browser workflows (public site and `/admin`)                                                                                                          | `pnpm test:e2e`     |

## Rules

- Never put real member PII, active tokens, or production dumps in fixtures.
- Run `pnpm verify` before opening a PR to run the full CI-equivalent suite (i18n compile, Worker types, TypeScript, Biome, unit/parity tests, Workers tests, and production build).
- Workers tests reuse up to two local runtimes; pass `pnpm test:workers --isolate` when debugging shared state.
