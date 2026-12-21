# Media, Archives, Publications & Polls Spec

## Direct Backblaze B2 Uploads (`/api/v1/uploads/presign`)

- Browser uploads go directly to B2 via SigV4 presigned PUT URLs (never buffering file bodies in Workers memory) and complete through `/api/v1/uploads/finalize` with single-use owner-bound tokens.
- Path traversal (`..`) is rejected. Non-expense and non-exam-bank scopes require matching staff permissions; `exambank` uses the exam bank access gate so members and password-granted visitors can upload alongside staff.

## Gallery (`src/features/gallery`)

- Honours `hide_for_gulis` (hides from `freshman`) and `archiveRequiresEligibility`.
- Supports zero-copy legacy B2 keys (`<year>/<album>/<filename>`) and external `redirect_url` albums.
- Album pages load 12 photos per page and sign only the requested page. Staff with `gallery.album.add` + `gallery.photo.add` can also upload albums from `/gallery/upload`.

## Archive & Exam Bank (`src/features/archive`, `src/features/exambank`)

- Public routes: `/archive`, `/archive/documents`, `/archive/documents/<collection>`, `/archive/exams`, `/archive/exams/<archive>`, plus `/archive/exams/archive-upload` and `/archive/exams/upload/<archive>`.
- `ExamBankAccessSettings` supports member sign-in, shared password hash (rotating invalidates grants), or public mode. When `archiveRequiresEligibility` is enabled (`sf`), `archive_access_eligible` is authoritative and cannot be bypassed.
- Shared password grants live in KV behind an HttpOnly `/` cookie (1-hour TTL); 5 failed attempts trigger an atomic 15-minute D1 lockout.
- Exam Bank stays reachable even when `archive` is disabled (`pulterit`). Document search filters visibility before pagination and signs at most 15 private downloads per page (5-minute TTL). `public_files` collections use the public B2 scope.

## Publications (`src/features/publications`)

- Collection access modes: `public`, `login`, `membership_types`, `password`, `hidden`. Hidden collections and membership mismatches return 404 without leaking existence.
- Allowlist widening: a `membership_types` list containing any `ordinary` profile type automatically admits `non_voting` members.
- Paginates 12 issues per page, redirects external HTTP(S) issues, loads PDF.js lazily for internal PDFs, and withholds issue descriptions on password-gated pages until unlocked.

## Polls (`src/features/polls`)

- Strict `validatePollVote` order: ended -> empty -> duplicate choice IDs -> single/multiple count -> choice ownership -> `canVoteInPoll` -> already voted -> room presence last.
- Atomic D1 batch inserts the `poll_votes` uniqueness guard and increments `poll_choices.votes` scoped by `(question_id, id)`. Choice editing locks after votes are cast.
