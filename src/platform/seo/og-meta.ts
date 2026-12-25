import { getActiveLocale } from "@/platform/i18n";

const COMMON_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  hellip: "...",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  aring: "å",
  Aring: "Å",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+);|#x([0-9a-f]+);|([a-zA-Z]+);)/g,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec !== undefined || hex !== undefined) {
        const cp =
          dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex as string, 16);
        if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
          return String.fromCodePoint(cp);
        }
        return "";
      }
      if (named !== undefined) {
        const replacement =
          COMMON_HTML_ENTITIES[named] ?? COMMON_HTML_ENTITIES[named.toLowerCase()];
        if (replacement !== undefined) return replacement;
      }
      return match;
    },
  );
}

export function stripHtmlToPlaintext(raw: string, maxLen = 160): string {
  const stripped = raw
    .replace(/<\/?(?:p|div|br|li|h[1-6]|tr|blockquote|section|article)\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "");
  const plain = decodeHtmlEntities(stripped).replace(/\s+/g, " ").trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

export interface OgMetaInput {
  title: string;
  siteName: string;
  url?: string;
  description?: string;
  imageUrl?: string | null;
  imageAlt?: string;
  type?: "website" | "article";
  robots?: string;
}

export type HeadMetaEntry =
  { title: string } | { name: string; content: string } | { property: string; content: string };

/**
 * Generates Open Graph and Twitter Card metadata entries matching Django `core/tests/test_og_meta.py`:
 * - `twitter:card` is `summary_large_image` when `imageUrl` is present, else `summary`.
 * - Descriptions are stripped of HTML and truncated to 160 characters.
 */
export function buildOgMetaTags(input: OgMetaInput): HeadMetaEntry[] {
  const tags: HeadMetaEntry[] = [
    { title: `${input.title} | ${input.siteName}` },
    { property: "og:title", content: input.title },
    { property: "og:type", content: input.type ?? "article" },
    { property: "og:site_name", content: input.siteName },
    { name: "twitter:card", content: input.imageUrl ? "summary_large_image" : "summary" },
    { name: "twitter:title", content: input.title },
  ];

  if (input.url) {
    tags.push({ property: "og:url", content: input.url });
  }

  const desc = input.description ? stripHtmlToPlaintext(input.description, 160) : "";
  if (desc) {
    tags.push(
      { name: "description", content: desc },
      { property: "og:description", content: desc },
      { name: "twitter:description", content: desc },
    );
  }

  if (input.imageUrl) {
    tags.push(
      { property: "og:image", content: input.imageUrl },
      { property: "og:image:alt", content: input.imageAlt || input.title },
      { name: "twitter:image", content: input.imageUrl },
    );
  }

  if (input.robots) {
    tags.push({ name: "robots", content: input.robots });
  }

  return tags;
}

// Route head callbacks type matches as the leaf even when parent loaders are present.
export function siteNameFromMatches(matches: readonly { routeId: string; loaderData?: unknown }[]) {
  const root = matches.find((match) => match.routeId === "__root__")?.loaderData;
  if (root && typeof root === "object" && "association" in root) {
    const association = root.association;
    if (
      association &&
      typeof association === "object" &&
      "name" in association &&
      typeof association.name === "string"
    )
      return association.name;
  }
  return "DaTe Platform";
}

/**
 * Builds localized `<title>` and Open Graph tags for public routes, with optional
 * `noindex, nofollow` for private/auth/transactional screens.
 */
export function buildLocalizedRouteHead(
  titles: { sv: string; en: string; fi: string },
  matches: readonly { routeId: string; loaderData?: unknown }[],
  options?: {
    description?: { sv: string; en: string; fi: string };
    noIndex?: boolean;
  },
): { meta: HeadMetaEntry[] } {
  const locale = getActiveLocale();
  const title = titles[locale] || titles.sv;
  const description = options?.description
    ? options.description[locale] || options.description.sv
    : undefined;
  const meta = buildOgMetaTags({
    title,
    siteName: siteNameFromMatches(matches),
    type: "website",
    description,
    robots: options?.noIndex ? "noindex, nofollow" : undefined,
  });
  return { meta };
}
