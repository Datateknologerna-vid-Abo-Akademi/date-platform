import { z } from "zod";
import {
  isValidBackgroundImageKey,
  resolveBackgroundImageUrlFromConfig,
  toSafeCssBackgroundUrl,
} from "@/platform/security/css-url";
import { type B2StorageConfig, buildPublicMediaUrl, isSafeStorageKey } from "@/platform/storage";

export { toSafeCssBackgroundUrl };

const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates optional URL fields that accept an empty string, an absolute `http(s)://` URL,
 * or a safe root-relative path starting with `/`. Rejects `//`, backslashes, and control chars.
 */
export function isSafeOptionalHttpOrRelativeUrl(val: string): boolean {
  if (hasControlChar(val)) return false;
  const trimmed = val.trim();
  if (trimmed === "") return true;
  if (trimmed.includes("\\")) return false;
  if (trimmed.startsWith("/")) {
    return !trimmed.startsWith("//");
  }
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Strictly validates `static_pages.background_image_key`.
 */
export function isValidStaticPageBackgroundImageKey(val: string): boolean {
  return isValidBackgroundImageKey(val);
}

/**
 * Resolves a stored static-page `backgroundImageKey` to a safe CSS-ready URL without throwing.
 */
export function resolveStaticPageBackgroundImageUrlFromConfig(
  env: B2StorageConfig,
  key: string | null | undefined,
): string | null {
  return resolveBackgroundImageUrlFromConfig(env, key);
}

/**
 * Extracts a safe relative B2 object key from either a stored logical key (e.g. `pages/...`)
 * or a public media URL belonging to this association's B2 bucket/custom domain.
 */
export function extractPublicMediaStorageKey(
  env: B2StorageConfig,
  value: string | null | undefined,
  requiredPrefix?: string,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("/")) {
    return isSafeStorageKey(trimmed, requiredPrefix) ? trimmed : null;
  }
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const publicPrefix = env.B2_PUBLIC_PREFIX.replace(/^\/+|\/+$/g, "");
    const customDomain = (env.B2_PUBLIC_CUSTOM_DOMAIN ?? "").replace(/^\/+|\/+$/g, "");
    let candidatePath: string | null = null;
    if (customDomain && parsed.protocol === "https:" && parsed.host === customDomain) {
      candidatePath = parsed.pathname.replace(/^\/+/, "");
    } else if (env.B2_ENDPOINT_URL && env.B2_PUBLIC_BUCKET) {
      const endpoint = new URL(env.B2_ENDPOINT_URL);
      const bucketPrefix = `/${encodeURIComponent(env.B2_PUBLIC_BUCKET)}/`;
      if (parsed.origin === endpoint.origin && parsed.pathname.startsWith(bucketPrefix)) {
        candidatePath = parsed.pathname.slice(bucketPrefix.length);
      }
    }
    if (!candidatePath) return null;
    const decoded = candidatePath
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    const stripped =
      publicPrefix && decoded.startsWith(`${publicPrefix}/`)
        ? decoded.slice(publicPrefix.length + 1)
        : decoded;
    return isSafeStorageKey(stripped, requiredPrefix) ? stripped : null;
  } catch {
    return null;
  }
}

/**
 * Validates navigation link targets (parity with `staticpages/models.py::validate_nav_target`):
 * accepts absolute `http://` / `https://` URLs, `mailto:`, `tel:`, fragment `#...`,
 * or root-relative internal paths starting with `/`. Rejects bare relative paths
 * like `pages/om-oss/` and unsafe schemes like `javascript:`.
 */
export function isValidNavTarget(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || /[\t\n\r\\]/.test(trimmed)) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) {
    return !trimmed.startsWith("//");
  }
  if (/^(mailto|tel):.+$/i.test(trimmed)) return true;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    return Boolean(new URL(trimmed).hostname);
  } catch {
    return false;
  }
}

export const StaticPageInputSchema = z.object({
  id: z.string().min(1).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, digits, and hyphens."),
  titleSv: z.string().trim().min(1).max(200),
  titleEn: z.string().trim().max(200).optional(),
  titleFi: z.string().trim().max(200).optional(),
  bodySv: z.string().default(""),
  bodyEn: z.string().optional(),
  bodyFi: z.string().optional(),
  membersOnly: z.boolean().default(false),
  published: z.boolean().default(true),
  backgroundImageKey: z
    .string()
    .trim()
    .max(500)
    .refine((val) => isValidStaticPageBackgroundImageKey(val), {
      message: "Background image must be a safe storage key, root-relative path, or http(s) URL.",
    })
    .nullable()
    .optional(),
});

export const NewsPostInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, digits, and hyphens."),
  categoryId: z.string().nullable().optional(),
  titleSv: z.string().trim().min(1).max(255),
  titleEn: z.string().trim().max(255).optional(),
  titleFi: z.string().trim().max(255).optional(),
  bodySv: z.string().default(""),
  bodyEn: z.string().optional(),
  bodyFi: z.string().optional(),
  titleShine: z.boolean().default(false),
  publishImmediately: z.boolean().default(true),
  publishedAt: z.union([z.string().datetime(), z.date()]).nullable().optional(),
});

export function isNewsPostPublished(post: { publishedAt: Date | null }, now = new Date()): boolean {
  return post.publishedAt !== null && post.publishedAt.getTime() <= now.getTime();
}

export interface NavItemLike {
  id: string;
  parentKey: string | null;
  labelSv: string;
  labelEn: string | null;
  labelFi: string | null;
  href: string;
  sortOrder: number;
  membersOnly: boolean;
}

export const NavigationInputSchema = z.object({
  id: z.string().min(1).optional(),
  parentKey: z.string().min(1).nullable(),
  labelSv: z.string().trim().min(1).max(255),
  labelEn: z.string().trim().max(255).optional(),
  labelFi: z.string().trim().max(255).optional(),
  href: z
    .string()
    .trim()
    .max(2048)
    .refine((href) => !href || isValidNavTarget(href), {
      message:
        "Enter a root-relative path, a full HTTP(S) URL, a mail or telephone link, or a fragment.",
    }),
  sortOrder: z.number().int().min(-2147483648).max(2147483647),
  membersOnly: z.boolean(),
});

export interface NavigationNode<T extends NavItemLike = NavItemLike> {
  item: T;
  children: NavigationNode<T>[];
}

export function buildNavigationTree<T extends NavItemLike>(
  items: readonly T[],
): NavigationNode<T>[] {
  const byParent = new Map<string | null, T[]>();
  for (const item of items) {
    const siblings = byParent.get(item.parentKey);
    if (siblings) siblings.push(item);
    else byParent.set(item.parentKey, [item]);
  }

  const visited = new Set<string>();
  function build(parentKey: string | null): NavigationNode<T>[] {
    return (byParent.get(parentKey) ?? [])
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : Number(a.id > b.id)))
      .flatMap((item) => {
        if (visited.has(item.id)) return [];
        visited.add(item.id);
        const children = build(item.id);
        return item.href || children.length ? [{ item, children }] : [];
      });
  }

  return build(null);
}

export function filterNavigationForActor<T extends NavItemLike>(
  items: T[],
  options: {
    isAuthenticated: boolean;
    archiveEnabled: boolean;
    exambankEnabled?: boolean;
    isPathEnabled?: (href: string) => boolean;
  },
): T[] {
  const visible = items.filter((item) => {
    if (item.membersOnly && !options.isAuthenticated) return false;
    if (item.href && !isValidNavTarget(item.href)) return false;
    if (!options.archiveEnabled && /^\/archive(?:[/?#]|$)/.test(item.href)) {
      const isExamBankHref = /^\/archive\/exams(?:[/?#]|$)/.test(item.href);
      if (!(options.exambankEnabled && isExamBankHref)) {
        return false;
      }
    }
    if (item.href && options.isPathEnabled && !options.isPathEnabled(item.href)) return false;
    return true;
  });

  function flatten(nodes: NavigationNode<T>[]): T[] {
    return nodes.flatMap(({ item, children }) => [item, ...flatten(children)]);
  }

  // A hidden group must not leak its descendants in the root loader payload.
  return flatten(buildNavigationTree(visible));
}

const ATOM_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  aring: "å",
  Aring: "Å",
  ndash: "-",
  mdash: "-",
  hellip: "...",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
};

function decodeAtomHtmlEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+);|#x([0-9a-f]+);|([a-zA-Z]+);)/gi,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec !== undefined || hex !== undefined) {
        const code =
          dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex as string, 16);
        if (
          Number.isFinite(code) &&
          code > 0 &&
          code <= 0x10ffff &&
          (code < 0xd800 || code > 0xdfff)
        ) {
          return String.fromCodePoint(code);
        }
        return "";
      }
      if (named !== undefined) {
        const replacement = ATOM_HTML_ENTITIES[named] ?? ATOM_HTML_ENTITIES[named.toLowerCase()];
        if (replacement !== undefined) return replacement;
      }
      return match;
    },
  );
}

/**
 * Strips HTML markup and decodes common HTML entities to plain text before
 * truncating an Atom feed summary, avoiding mid-tag truncation in feed readers.
 */
export function stripHtmlForAtomSummary(raw: string, maxLen = 300): string {
  const withoutScripts = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const withoutTags = withoutScripts
    .replace(/<\/?(?:p|div|br|li|h[1-6]|tr|blockquote|section|article)\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/<[^>]*$/, "");
  const plain = decodeAtomHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
  return plain.slice(0, maxLen);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Generates an RFC 4287 Atom XML feed for published association news posts.
 */
export function buildNewsAtomFeedXml(params: {
  siteUrl: string;
  associationName: string;
  posts: Array<{
    id: string;
    slug: string;
    title: string;
    summary: string;
    publishedAt: Date;
    updatedAt: Date;
  }>;
}): string {
  const base = params.siteUrl.replace(/\/+$/, "");
  const updated = params.posts[0]?.updatedAt.toISOString() ?? new Date().toISOString();

  const entries = params.posts
    .map((post) => {
      const link = `${base}/news/${encodeURIComponent(post.slug)}`;
      const summary = stripHtmlForAtomSummary(post.summary, 300);
      return [
        "  <entry>",
        `    <id>${escapeXml(link)}</id>`,
        `    <title>${escapeXml(post.title)}</title>`,
        `    <link href="${escapeXml(link)}" />`,
        `    <published>${post.publishedAt.toISOString()}</published>`,
        `    <updated>${post.updatedAt.toISOString()}</updated>`,
        `    <summary>${escapeXml(summary)}</summary>`,
        "  </entry>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${escapeXml(`${base}/api/v1/news/feed.xml`)}</id>`,
    `  <title>${escapeXml(params.associationName)} News</title>`,
    `  <link href="${escapeXml(`${base}/news`)}" />`,
    `  <link rel="self" href="${escapeXml(`${base}/api/v1/news/feed.xml`)}" />`,
    `  <updated>${updated}</updated>`,
    entries,
    "</feed>",
    "",
  ].join("\n");
}

const INSTAGRAM_SHORTCODE_RE = /^[A-Za-z0-9_-]{4,64}$/;
const INSTAGRAM_POST_URL_RE =
  /^https?:\/\/(?:www\.)?instagram\.com\/(?:[^/?#]+\/)?(?:p|reel|tv)\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/i;

/**
 * Normalizes an Instagram post reference: accepts either an Instagram post/reel/TV URL
 * (`https://www.instagram.com/(<user>/)?(p|reel|tv)/<code>/`) or a bare Instagram shortcode,
 * canonicalizing both to `https://www.instagram.com/p/<code>/` and rejecting non-Instagram URLs.
 */
export function normalizeInstagramEmbedUrl(raw: string): string | null {
  if (hasControlChar(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || trimmed.includes("\\")) return null;
  if (INSTAGRAM_SHORTCODE_RE.test(trimmed)) {
    return `https://www.instagram.com/p/${trimmed}/`;
  }
  const match = INSTAGRAM_POST_URL_RE.exec(trimmed);
  const shortcode = match?.[1];
  if (!shortcode) return null;
  return `https://www.instagram.com/p/${shortcode}/`;
}

/**
 * Validates `instagram_embeds.image_url`: allows empty string, a safe `http(s)://` URL,
 * a safe root-relative `/...` path, or a safe B2 storage key (`instagram/...` or `editor/...`).
 */
export function isValidInstagramImageUrl(val: string): boolean {
  if (hasControlChar(val)) return false;
  const trimmed = val.trim();
  if (trimmed === "") return true;
  if (trimmed.length > 500 || trimmed.includes("\\")) return false;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    return isSafeOptionalHttpOrRelativeUrl(trimmed);
  }
  if (SCHEME_PREFIX_RE.test(trimmed)) return false;
  return isSafeStorageKey(trimmed, "instagram/") || isSafeStorageKey(trimmed, "editor/");
}

/**
 * Resolves a stored Instagram `imageUrl` (B2 key or absolute/root-relative URL)
 * into a browser-ready public URL, returning `""` when empty or unsafe.
 */
export function resolveInstagramImageUrl(
  env: B2StorageConfig,
  imageUrl: string | null | undefined,
): string {
  if (!imageUrl) return "";
  const trimmed = imageUrl.trim();
  if (!trimmed || !isValidInstagramImageUrl(trimmed)) return "";
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    return trimmed;
  }
  try {
    return buildPublicMediaUrl(env, trimmed);
  } catch {
    return "";
  }
}
