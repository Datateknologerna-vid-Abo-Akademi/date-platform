# Stage 4 Contract: Gallery, Exam Bank, Archive, Publications & Polls

Derived from DaTe 2.0 `docs/dev/{gallery,exambank,archive,publications,polls,uploads}.md`.

## Invariants

1. **Direct Backblaze B2 Uploads (`/api/v1/uploads/presign`)**:
   - Browser uploads go directly to Backblaze B2 via SigV4 presigned PUT URLs so file bodies never buffer in Workers memory.
   - Path traversal (`..`) is rejected; non-expense and non-exam-bank scopes require staff permissions (`gallery`, `archive`, `editor`, `staticpages`, or `publications`). The `exambank` scope uses the exam bank access gate so members and password-granted visitors can upload exams alongside staff.
2. **Gallery (`src/features/gallery`)**:
   - Honours `hide_for_gulis` (hides albums from `freshman` members) and SF's `archiveRequiresEligibility` gate.
   - Existing B2 storage keys (`<year>/<album>/<filename>`) work zero-copy.
   - Staff with the `gallery` scope create albums and upload photos at `/admin/gallery`; uploads use the direct B2 presign and finalize handshake. Members-only and hide-from-freshmen flags are editable, any photo can be chosen as the album cover, and photos can be removed.
   - Albums imported from Django preserve `redirect_url` (migration `0018`); on `/gallery` a redirected album opens the external URL in a new tab. Album detail pages load 12 photos per page and load further pages on demand, signing only the photos in the requested page. Users with `gallery.album.add` and `gallery.photo.add` see "Create new album" on `/gallery` and can upload a new album and its photos at `/gallery/upload` through the public `gallery` B2 scope.
3. **Exam Bank (`src/features/exambank`) & Archive (`src/features/archive`)**:
   - `ExamBankAccessSettings` supports member sign-in, shared password hash (rotating invalidates existing grants), or public mode.
   - For SF (`archiveRequiresEligibility === true`), the individual `archive_access_eligible` flag is authoritative and cannot be bypassed by shared-password or public settings.
   - Shared password failures are rate-limited atomically in D1: 5 failed attempts trigger a 15-minute lockout.
   - Exam Bank remains reachable on `pulterit` even when `archive` is disabled.
   - Public surfaces are `/archive`, `/archive/documents`, `/archive/documents/<collection>`, `/archive/exams`, and `/archive/exams/<archive>`.
   - Archive lists show a sign-in or eligibility message instead of silently rendering an empty page when the actor cannot access them.
   - Document search, collection filters, ordering and counts use the same visibility rules in D1. Exclude public files and hidden freshman collections before pagination. Sign at most 15 downloads per result page for five minutes and keep results private to the request.
   - Shared exam-bank passwords are verified against the stored hash and exchanged for a random KV grant stored in an HTTP-only cookie scoped to `/`. Grants last one hour and stop matching after the stored password hash rotates.
   - Five failed password attempts lock that client key for 15 minutes.
   - Staff with the `archive` scope create collections and upload documents at `/admin/archive`, and create exam archives and upload exam files at `/admin/exams`. Both upload through the direct B2 presign and finalize handshake and can delete individual files.
   - Any visitor allowed by the exam bank access gate can create an exam archive at `/archive/exams/archive-upload` and upload exam files at `/archive/exams/upload/<archive>`. New archives derive a unique slug from the submitted title; uploaded exam files use the same private `exambank/` storage prefix and access checks as the detail page.
   - Archive collections of type `public_files` upload through the public archive scope and serve public B2 URLs; document collections stay private.
   - `/admin/exams` also edits the exam bank access policy: require sign-in and an optional shared password. Saving a new password hashes it; leaving the field blank keeps the current hash.
   - Public exam bank and upload surfaces localize their copy for Swedish, English, and Finnish.
4. **Publications (`src/features/publications`)**:
   - Collection access modes: `public`, `login`, `membership_types`, `password`, `hidden`.
   - Hidden collections and membership mismatches return 404 (never leaking existence).
   - A collection shows 12 issues per page. Resolve legacy issue slugs through the collection gates. External HTTP(S) issues redirect at the top level. PDF.js loads on demand for internal files and derives navigation and progress from the protected document.
   - Collection and issue descriptions are plain text. Show 22 words on collection cards and 18 on issue cards. The password page can show the collection description but must withhold issue descriptions until access is granted.
   - Allowlist widening parity: a `membership_types` allowlist containing any `ordinary` profile type automatically admits `non_voting` members (e.g. SF `Extra medlem`).
5. **Polls (`src/features/polls`)**:
   - Strict 7-step `validatePollVote` order matching `polls/vote.py` (ended -> empty -> duplicate choice IDs -> single/required multiple count -> choice ownership -> `canVoteInPoll` -> already voted -> room presence last).
   - Atomic D1 batch inserts `poll_votes` uniqueness guard and increments `poll_choices.votes` scoped by `(question_id, id)`.
   - Staff with the `polls` scope manage questions and choices at `/admin/polls`, end or reopen voting, toggle result visibility, and see per-choice totals.
