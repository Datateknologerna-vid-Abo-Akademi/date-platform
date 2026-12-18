# Security Policy

## Reporting a vulnerability

Please do not report security vulnerabilities, exposed credentials, or privacy issues in public GitHub issues or pull requests.

Instead, report them through one of these private channels:

- GitHub Security Advisories (private vulnerability reporting on this repository, when enabled).
- Email [date@abo.fi](mailto:date@abo.fi) with a clear description of the issue, affected routes or components, and reproduction steps.

Do not include real member PII, active session tokens, or live production secrets in public reports or test fixtures.

## Scope notes

- Each association deploys as an isolated Cloudflare Worker with its own D1 database, KV namespace, Queue, and Backblaze B2 credentials.
- For an overview of the platform's authentication, authorization, CSP, rate-limiting, and upload security controls, see [`specs/permissions-and-security-map.md`](./specs/permissions-and-security-map.md).
