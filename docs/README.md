# Documentation

Cross-cutting developer guides, security and performance references, and operational runbooks. Feature-specific invariants live next to the code in `src/features/<name>/` and in `tests/`.

| Document | Covers |
| --- | --- |
| [adding-a-feature.md](./adding-a-feature.md) | End-to-end checklist for adding a vertical feature slice and wiring it into admin, permissions, and flags |
| [security.md](./security.md) | Authentication, database-backed permissions, staff groups, member profiles, and security controls |
| [performance.md](./performance.md) | Latency budgets, D1 query discipline, Workers edge caching, and EU D1 baseline |
| [data-migration.md](./data-migration.md) | Repeatable Django-to-D1 import pipeline, preserved auth/2FA/passkeys, and known limits |
| [cutover-runbook.md](./cutover-runbook.md) | Per-association Cloudflare provisioning, rehearsal, live DNS cutover, and rollback |
