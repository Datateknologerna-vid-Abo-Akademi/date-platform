# Stage 3 Contract: Public Content, Navigation, Functionaries, Feedback & Harassment

Derived from DaTe 2.0 `docs/dev/{staticpages,news,functionaries,feedback,harassment,ads,instagram}.md`.

## Invariants

1. **Static Pages & Navigation (`src/features/pages`)**:
   - `members_only` pages redirect unauthenticated visitors to `/login?redirect=/pages/<slug>`.
   - Static pages can have a public background image stored as `background_image_key` (`pages/...`). Staff upload it in `/admin/pages` through the public `staticpages` upload scope. The public page renders it as a fixed cover background, includes it in Open Graph and Twitter image metadata, and Pulterit also applies it to the page body. The Django importer reads `s3_image` (preferred) or `image` into the same key.
   - `isValidNavTarget` accepts root-relative paths (`/pages/om-oss`), `http(s)://`, `mailto:`, `tel:`, and `#fragment`, while rejecting bare relative paths (`pages/om-oss`) and `javascript:` URLs.
   - Staff with the `pages` permission edit the primary header menu under `/admin/navigation`. Set a destination for a link, leave it blank for a group, and use the parent field to nest items. A link can also have children; its label remains a link and its disclosure is a separate button.
   - Siblings appear in ascending numeric order, with stable IDs breaking ties. Swedish is the fallback when the active locale has no label. Destination paths, query strings, and fragments are not rewritten by the header.
   - The primary menu contains only configured items. Empty groups and branches hidden by audience or archive capability do not render. An empty visible tree omits the primary navigation landmark and mobile trigger. The logo, session controls, and language picker are independent of this menu.
   - Navigation uses the `navigation_items` parent and order index. The flat snapshot is cached in Cloudflare KV (`nav:v2:all`, five-minute backstop); staff edits invalidate it after the D1 write, and the public loader filters the snapshot before returning it.
   - The Django importer preserves category links and nested links with source-specific IDs. Links under a direct-link category stay detached because that category did not display them.
2. **News & Feeds (`src/features/pages` + `/api/v1/news/*`)**:
   - Staff with the `pages` scope edit news and static pages under `/admin/news` and `/admin/pages`.
   - Feedback and harassment submissions are read under `/admin/feedback` and `/admin/harassment`; harassment reports can be marked reviewed.
   - `published_at IS NULL` = hidden, future = scheduled, past/now = public.
   - Main `/news/` index shows un-categorized published posts ordered stably by `(published_at DESC, id DESC)`.
   - The homepage partner section renders every active ad banner as a linked logo, and its "Vill du samarbeta med DaTe?" link goes to the `foretagssamarbete` static page rather than a mail link.
   - Public `/news`, article, and author pages use the legacy content-block layout: association-appropriate card surface, full publication timestamp in Django locale format, linked author byline on full articles, 50-word sanitized HTML previews with "read more" only when the post is longer, and centered legacy pagination. The directory lists 10 posts per page.
   - DaTe and Pulterit show the Albins Angels badge for posts in that category and when the first listed post belongs to it. The footer Albins Angels badge resolves the category by name (so `aa` and `albins-angels` slugs both work) and links to its archive, falling back to `/news`. News, event and static page metadata use the active association name and localized content.
   - `/api/v1/news/feed.xml` serves an RFC 4287 Atom feed cached at the edge.
   - The public header sign-in action preserves the current path and query in its `redirect` parameter, and login ignores protocol-relative `//` redirect targets.
3. **Functionaries (`src/features/functionaries`)**:
   - Sections are mutually exclusive: `board` wins over `tutor`, and `other` excludes both.
   - Public listing at `/members/functionaries` is viewable anonymously, while year/role filters apply to anonymous visitors only when `association.features.functionariesAnonymousFilters` is true (`pulterit`).
   - The default year follows Europe/Helsinki. Members add or remove their own role assignments at `/members/funktionar`. The session determines the owner on every write.
   - Pulterit displays the legacy mineral image on the public functionary list.
4. **Feedback (`/forms`) & Harassment (`/social/harassment`)**:
   - Strictly separate tables, recipient lists, and admin inboxes.
   - Consent is required if and only if an email address is provided; consent itself is never persisted.
   - Feedback messages are capped at 1500 characters.
   - Both consent checkboxes link to `/pages/registerbeskrivning/`. Harassment messages are capped at 1500 characters, the checkbox is required in the browser, the copy names the association safety contacts, and Impuls uses its legacy safety-contact copy. Validation failures return localized messages instead of raw Zod errors; captcha is checked only after the field validators pass.
5. **Klotterplanket (`/klotterplanket`)**:
   - Submission maps captcha, validation, and generic failures to localized messages and catches network errors. The form has labeled fields, an intro notice, a success confirmation, an empty state, and posts are shown newest-first with Europe/Helsinki `dd.mm.yyyy HH:mm` timestamps (max 100 posts).
   - Audit labels (`Inskickad feedback #<id>`, `Trakasserianmälan #<id>`) and notification emails never contain raw message content; recipients receive only the admin review URL.
