const EXACT_REDIRECTS: Record<string, string> = {
  "/members/login": "/login",
  "/members/signup": "/signup",
  "/members/logout": "/login",
  "/members/password_reset": "/forgot-password",
  "/members/password_reset/done": "/forgot-password",
  "/members/password_change": "/members/security",
  "/members/password_change/done": "/members/security",
  "/members/info": "/members/profile",
  "/members/functionary": "/members/funktionar",
  "/members/funktionarer": "/members/functionaries",
  "/members/funktionärer": "/members/functionaries",
  "/members/functionarer": "/members/functionaries",
  "/members/alumn": "/alumni/signup",
  "/members/alumn/signup": "/alumni/signup",
  "/members/alumn/update": "/alumni/update",
  "/news/feed": "/api/v1/news/feed.xml",
  "/events/feed": "/api/v1/events/feed.ics",
  "/archive/pictures": "/gallery",
  "/archive/exam-archive-upload": "/archive/exams/archive-upload",
  "/lunch": "/",
  "/ads": "/",
  "/social": "/social/harassment",
  "/pages/registration-terms": "/registration-terms",
  "/pages/equality-plan": "/equality-plan",
};

const TRAILING_SLASH_CANONICAL_PATHS = new Set([
  "/members/agent-access",
  "/members/agent-access/handles",
  "/members/cert",
  "/members/funktionar",
  "/archive/documents",
  "/archive/exams",
  "/attendance",
  "/booking",
  "/booking/mine",
  "/booking/cancel",
  "/ctf",
  "/alumni/signup",
  "/alumni/update",
  "/expenses",
  "/forms",
  "/lucia",
  "/klotterplanket",
  "/admin",
]);

export function safeDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function safeDecodePathname(pathname: string): string | null {
  let changed = false;
  const decodedSegments = pathname.split("/").map((segment) => {
    if (!segment.includes("%")) return segment;
    const decoded = safeDecodeUriComponent(segment);
    if (
      decoded === null ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return segment;
    }
    if (decoded !== segment) changed = true;
    return decoded;
  });
  return changed ? decodedSegments.join("/") : null;
}

const LEGACY_REDIRECT_RULES: Array<[RegExp, (match: RegExpMatchArray) => string]> = [
  [/^\/members\/two-factor(?:\/.*)?$/, () => "/members/security"],
  [/^\/archive\/pictures\/\d+\/(?:[^/]+\/)?$/, () => "/gallery"],
  [/^\/archive\/exams\/\d+\/$/, () => "/archive/exams"],
  [/^\/archive\/exam-upload\/\d+\/$/, () => "/archive/exams"],
  [/^\/archive\/exams\/upload\/\d+\/$/, () => "/archive/exams"],
  [/^\/archive\/documents\/([^/]+)\/$/, (match) => `/archive/documents/${match[1]}`],
  [
    /^\/events\/([^/\\]+)\/change\/([^/\\]+)\/$/,
    (match) => `/events/${match[1]}/change/${match[2]}`,
  ],
  [/^\/events\/([^/]+)\/change\/?$/, (match) => `/events/${match[1]}/change`],
  [/^\/events\/([^/]+)\/?$/, (match) => `/events/${match[1]}`],
  [/^\/news\/author\/([^/]+)\/$/, (match) => `/news/author/${match[1]}`],
  [/^\/news\/articles\/([^/]+)\/?$/, (match) => `/news/${match[1]}`],
  [/^\/news\/(?!author\/)([^/]+)\/([^/]+)\/?$/, (match) => `/news/${match[2]}`],
  [/^\/news\/([^/]+)\/$/, (match) => `/news/${match[1]}`],
  [/^\/pages\/([^/]+)\/?$/, (match) => `/pages/${match[1]}`],
  [
    /^\/publications\/([^/]+)\/([^/]+)\/?$/,
    (match) => {
      const rawIssue = match[2] ?? "";
      const decodedIssue = safeDecodeUriComponent(rawIssue) ?? rawIssue;
      return `/publications/${match[1]}?issue=${encodeURIComponent(decodedIssue)}`;
    },
  ],
  [/^\/publications\/([^/]+)\/?$/, (match) => `/publications/${match[1]}`],
  [/^\/lucia\/([^/]+)\/$/, (match) => `/lucia/${match[1]}`],
  [/^\/ctf\/post-mortem\/([^/]+)\/?$/, (match) => `/ctf/post-mortem/${match[1]}`],
  [/^\/ctf\/([^/]+)\/([^/]+)\/?$/, (match) => `/ctf/${match[1]}/${match[2]}`],
  [/^\/ctf\/([^/]+)\/?$/, (match) => `/ctf/${match[1]}`],
  [/^\/attendance\/([^/]+)\/?$/, (match) => `/attendance/${match[1]}`],
  [/^\/booking\/mine\/([^/\\]+)\/edit\/?$/, () => "/booking/mine"],
  [/^\/booking\/([^/]+)\/$/, (match) => `/booking/${match[1]}`],
  [/^\/expenses\/([^/]+)\/$/, (match) => `/expenses/${match[1]}`],
  [/^\/polls\/([^/]+)\/results\/?$/, (match) => `/polls/${match[1]}`],
  [/^\/polls\/([^/]+)\/$/, (match) => `/polls/${match[1]}`],
];

/**
 * Maps legacy Django paths to the equivalent platform path.
 *
 * Only GET/HEAD requests are redirected. A path that has no equivalent stops
 * here and lets the router answer normally.
 */
export function getLegacyRedirect(pathname: string): string | null {
  const normalized =
    pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const exact = EXACT_REDIRECTS[normalized];
  if (exact && exact !== pathname) return exact;
  if (normalized !== pathname && TRAILING_SLASH_CANONICAL_PATHS.has(normalized)) {
    return normalized;
  }

  const decodedNormalized = safeDecodePathname(normalized);
  if (decodedNormalized) {
    const decodedExact = EXACT_REDIRECTS[decodedNormalized];
    if (decodedExact && decodedExact !== pathname) return decodedExact;
  }

  for (const [pattern, build] of LEGACY_REDIRECT_RULES) {
    const match = pathname.match(pattern);
    const target = match ? build(match) : null;
    if (target && target !== pathname) return target;
  }
  return null;
}

/**
 * Builds an HTTP 301 redirect Response for GET/HEAD requests matching a legacy
 * Django path, preserving existing query parameters without duplicating keys
 * already set by the redirect target.
 */
export function buildLegacyRedirectResponse(request: Request, url: URL): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const legacyTarget = getLegacyRedirect(url.pathname);
  if (!legacyTarget) return null;
  const target = new URL(legacyTarget, url.origin);
  for (const [key, value] of url.searchParams.entries()) {
    if (!target.searchParams.has(key)) {
      target.searchParams.append(key, value);
    }
  }
  return Response.redirect(target.toString(), 301);
}

/**
 * Resolves an internal navigation href against legacy Django redirects so
 * client-side TanStack Router `<Link>` clicks land on canonical routes instead
 * of triggering a client-side 404.
 */
export function resolveInternalNavHref(href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const hashIndex = href.indexOf("#");
  const withoutHash = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const hash = hashIndex >= 0 ? href.slice(hashIndex) : "";
  const queryIndex = withoutHash.indexOf("?");
  const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const query = queryIndex >= 0 ? withoutHash.slice(queryIndex) : "";
  const redirect = getLegacyRedirect(pathname);
  if (!redirect) return href;
  if (redirect.includes("?") && query) {
    return `${redirect}&${query.slice(1)}${hash}`;
  }
  return `${redirect}${query}${hash}`;
}
