# Content, Navigation, Functionaries, Feedback & Harassment Spec

## Static Pages & Navigation (`src/features/pages`)

- `members_only` static pages redirect unauthenticated visitors to `/login?redirect=/pages/<slug>`.
- Static page background images (`background_image_key` under `pages/...`) upload via the public `staticpages` scope, render as fixed cover backgrounds (and on `document.body` when `staticPageBodyBackground` is enabled), and populate OG/Twitter image metadata.
- `isValidNavTarget` accepts root-relative paths (`/pages/...`), `http(s)://`, `mailto:`, `tel:`, and `#fragment`, rejecting bare relative paths and `javascript:` URLs.
- Primary header navigation (`/admin/navigation`) supports nested groups and links; siblings sort by ascending order with ID tie-breaker and fall back to Swedish when the active locale is empty. Empty groups and audience-hidden branches are omitted.

## News & Sponsors (`src/features/pages`, `/api/v1/news/*`)

- Publication visibility: `published_at IS NULL` = draft, future = scheduled, `<= now` = public.
- Main `/news/` index shows uncategorized published posts ordered by `(published_at DESC, id DESC)`, 10 posts per page, with 50-word sanitized HTML previews.
- Active ad banners render in the configured partner slot; the partner CTA links to the `foretagssamarbete` static page.
- `/api/v1/news/feed.xml` serves an edge-cached RFC 4287 Atom feed.
- Login redirects preserve the current path and query and reject protocol-relative `//` targets.

## Functionaries (`src/features/functionaries`)

- Sections are mutually exclusive: `board` wins over `tutor`; `other` excludes both.
- `/members/functionaries` is publicly viewable; year/role filters apply to anonymous visitors only when `functionariesAnonymousFilters` is enabled (`pulterit`). Default year uses Europe/Helsinki time.
- Members manage their own assignments at `/members/funktionar` (owner always derived from session).

## Feedback (`/forms`) & Harassment (`/social/harassment`)

- Strictly separate tables, recipient lists, and admin inboxes.
- Both cap messages at 1500 characters, link consent checkboxes to `/pages/registerbeskrivning/`, return localized validation errors, and verify Turnstile only after field validation passes.
- Feedback requires consent if and only if an email address is provided (consent itself is not persisted).
- Audit labels (`Inskickad feedback #<id>`, `Trakasserianmälan #<id>`) and notification emails never contain raw message content; recipients receive only the admin review URL.
