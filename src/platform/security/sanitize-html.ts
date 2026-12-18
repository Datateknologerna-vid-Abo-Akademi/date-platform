/**
 * Isomorphic HTML sanitizer for CKEditor and imported Django rich-text fields.
 *
 * Works identically in Cloudflare Workers SSR and browser hydration without
 * DOM/Node dependencies. Strips active content (`script`, `style`, `iframe`,
 * `svg`, `object`, `embed`, `form`, inline event handlers, and unsafe URLs)
 * while preserving safe formatting tags, links, tables, lists, and images.
 */

const ALLOWED_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "blockquote",
  "br",
  "caption",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "iframe",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "li",
  "mark",
  "ol",
  "p",
  "picture",
  "pre",
  "q",
  "s",
  "small",
  "source",
  "span",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
]);

const VOID_TAGS = new Set(["br", "col", "hr", "img", "input", "source"]);

const STRIP_WITH_CONTENT_TAGS = new Set([
  "script",
  "style",
  "object",
  "embed",
  "noscript",
  "template",
  "svg",
  "math",
]);

const STRIP_WITH_CONTENT_REGEXES = Array.from(STRIP_WITH_CONTENT_TAGS, (tag) => ({
  paired: new RegExp(`<${tag}(?=[\\s/>])[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi"),
  selfClosed: new RegExp(`<${tag}(?=[\\s/>])[^>]*\\/?>`, "gi"),
}));

const ATTR_REGEX =
  /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  colon: ":",
  tab: "\t",
  newline: "\n",
  sol: "/",
  bsol: "\\",
  nbsp: "\u00a0",
  lpar: "(",
  rpar: ")",
  semi: ";",
};

const ALLOWED_ATTRS_BY_TAG: Record<string, ReadonlySet<string>> = {
  a: new Set(["href", "title", "target", "rel"]),
  iframe: new Set(["src", "title", "loading", "referrerpolicy", "allowfullscreen", "class"]),
  img: new Set(["src", "alt", "title", "width", "height", "loading", "class", "style"]),
  input: new Set(["type", "disabled", "checked"]),
  label: new Set(["class"]),
  source: new Set(["srcset", "media", "type"]),
  figure: new Set(["class", "style"]),
  figcaption: new Set(["class", "style"]),
  table: new Set(["class", "style"]),
  col: new Set(["span", "style"]),
  colgroup: new Set(["span", "style"]),
  th: new Set(["colspan", "rowspan", "scope", "style"]),
  td: new Set(["colspan", "rowspan", "style"]),
  p: new Set(["class", "style"]),
  div: new Set(["class", "style"]),
  span: new Set(["class", "style"]),
  h1: new Set(["class", "style"]),
  h2: new Set(["class", "style"]),
  h3: new Set(["class", "style"]),
  h4: new Set(["class", "style"]),
  h5: new Set(["class", "style"]),
  h6: new Set(["class", "style"]),
  ul: new Set(["class", "style"]),
  ol: new Set(["start", "type", "class", "style"]),
  li: new Set(["class", "style"]),
  blockquote: new Set(["class", "style"]),
  mark: new Set(["class", "style"]),
  time: new Set(["datetime"]),
  abbr: new Set(["title"]),
};

const ALLOWED_CKEDITOR_CLASSES = new Set([
  "image",
  "image-inline",
  "image_resized",
  "image-style-align-left",
  "image-style-align-right",
  "image-style-align-center",
  "image-style-block-align-left",
  "image-style-block-align-right",
  "image-style-side",
  "table",
  "ck-table-resized",
  "text-tiny",
  "text-small",
  "text-big",
  "text-huge",
  "marker-yellow",
  "marker-green",
  "marker-pink",
  "marker-blue",
  "pen-red",
  "pen-green",
  "media",
  "editor-img-no-hover",
  "todo-list",
  "todo-list__label",
  "todo-list__label__description",
  "ck-media-embed-iframe",
]);

const SAFE_FONT_FAMILY_RE = /^[a-zA-Z0-9\s,'"-]{1,120}$/;
const TRUSTED_VIDEO_EMBED_SRC_RE =
  /^https:\/\/(?:www\.youtube-nocookie\.com\/embed\/[a-zA-Z0-9_-]{11}|player\.vimeo\.com\/video\/\d{1,12})$/;

function parseTrustedVideoEmbedUrl(raw: string): string | null {
  const decoded = decodeMinimalEntities(raw).trim();
  if (!decoded) return null;
  let parsed: URL;
  try {
    parsed = new URL(decoded);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "youtu.be") {
    const id = parsed.pathname.replace(/^\/+/, "").split("/")[0] ?? "";
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    return null;
  }
  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    let id = "";
    if (parsed.pathname === "/watch") {
      id = parsed.searchParams.get("v") ?? "";
    } else if (parsed.pathname.startsWith("/embed/")) {
      id = parsed.pathname.slice("/embed/".length).split("/")[0] ?? "";
    } else if (parsed.pathname.startsWith("/shorts/")) {
      id = parsed.pathname.slice("/shorts/".length).split("/")[0] ?? "";
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    return null;
  }
  if (host === "vimeo.com" || host === "www.vimeo.com" || host === "player.vimeo.com") {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const candidate =
      host === "player.vimeo.com" && segments[0] === "video" ? segments[1] : segments[0];
    if (candidate && /^\d{1,12}$/.test(candidate)) {
      return `https://player.vimeo.com/video/${candidate}`;
    }
    return null;
  }
  return null;
}

const SAFE_COLOR_RE = /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\(\s*[\d.%\s,/]+\)|[a-z]{3,20})$/i;
const SAFE_LENGTH_RE = /^(?:0|auto|\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh|pt|ch))$/i;
const SAFE_LENGTH_LIST_RE =
  /^(?:(?:0|auto|\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh|pt|ch))(?:\s+|$)){1,4}$/i;
const SAFE_ASPECT_RATIO_RE = /^\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?$/;
const SAFE_TEXT_ALIGN_RE = /^(?:left|right|center|justify|start|end)$/i;
const SAFE_VERTICAL_ALIGN_RE = /^(?:top|middle|bottom|baseline)$/i;
const SAFE_FLOAT_RE = /^(?:left|right|none)$/i;
const SAFE_LIST_STYLE_RE =
  /^(?:disc|circle|square|decimal|lower-alpha|upper-alpha|lower-roman|upper-roman|none)$/i;
const SAFE_BORDER_STYLE_RE = /^(?:none|solid|dashed|dotted|double|groove|ridge|inset|outset)$/i;

function sanitizeClassList(raw: string): string | null {
  const safe = raw
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => ALLOWED_CKEDITOR_CLASSES.has(token));
  return safe.length > 0 ? Array.from(new Set(safe)).join(" ") : null;
}

function sanitizeInlineStyle(raw: string): string | null {
  const decoded = decodeMinimalEntities(raw);
  if (/[@{}`]/.test(decoded)) {
    return null;
  }
  const declarations: string[] = [];
  for (const part of decoded.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (!prop || !val) continue;
    if (/url\s*\(|expression\s*\(|javascript:|behavior:/i.test(val)) {
      continue;
    }

    let ok = false;
    switch (prop) {
      case "text-align":
        ok = SAFE_TEXT_ALIGN_RE.test(val);
        break;
      case "vertical-align":
        ok = SAFE_VERTICAL_ALIGN_RE.test(val);
        break;
      case "float":
        ok = SAFE_FLOAT_RE.test(val);
        break;
      case "list-style-type":
        ok = SAFE_LIST_STYLE_RE.test(val);
        break;
      case "width":
      case "max-width":
      case "min-width":
      case "height":
      case "max-height":
      case "font-size":
      case "border-width":
        ok = SAFE_LENGTH_RE.test(val);
        break;
      case "margin":
      case "margin-left":
      case "margin-right":
      case "margin-top":
      case "margin-bottom":
      case "padding":
        ok = SAFE_LENGTH_LIST_RE.test(val);
        break;
      case "aspect-ratio":
        ok = SAFE_ASPECT_RATIO_RE.test(val);
        break;
      case "color":
      case "background-color":
      case "border-color":
        ok = SAFE_COLOR_RE.test(val);
        break;
      case "border-style":
        ok = SAFE_BORDER_STYLE_RE.test(val);
        break;
      case "font-family":
        ok = SAFE_FONT_FAMILY_RE.test(val);
        break;
      case "border": {
        const tokens = val.split(/\s+/);
        ok =
          tokens.length >= 1 &&
          tokens.length <= 3 &&
          tokens.every(
            (t) => SAFE_LENGTH_RE.test(t) || SAFE_BORDER_STYLE_RE.test(t) || SAFE_COLOR_RE.test(t),
          );
        break;
      }
      default:
        ok = false;
    }
    if (ok) {
      declarations.push(`${prop}: ${val}`);
    }
  }
  return declarations.length > 0 ? `${declarations.join("; ")};` : null;
}

const SAFE_HREF_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
const SAFE_SRC_PROTOCOLS = new Set(["http:", "https:"]);
const HTML_TAG_PATTERN =
  /<\/?(p|div|br|hr|h[1-6]|ul|ol|li|a|strong|b|em|i|u|blockquote|pre|code|table|figure|img|span)\b/i;

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function safeFromCodePoint(cp: number): string {
  if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
    return "";
  }
  return String.fromCodePoint(cp);
}

function decodeMinimalEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+);?|#x([0-9a-f]+);?|([a-z]+);)/gi,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec !== undefined) {
        return safeFromCodePoint(Number.parseInt(dec, 10));
      }
      if (hex !== undefined) {
        return safeFromCodePoint(Number.parseInt(hex, 16));
      }
      if (named !== undefined) {
        const replacement = NAMED_ENTITIES[named.toLowerCase()];
        if (replacement !== undefined) {
          return replacement;
        }
      }
      return match;
    },
  );
}

function sanitizeUrl(raw: string, allowedProtocols: ReadonlySet<string>): string | null {
  // Strip ASCII control chars, whitespace, and NBSP used to smuggle `java\tscript:`.
  const decoded = Array.from(decodeMinimalEntities(raw))
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code > 0x20 && code !== 0x7f && code !== 0xa0;
    })
    .join("")
    .trim();
  if (!decoded) return null;
  if (decoded.startsWith("//") || decoded.includes("\\")) {
    return null;
  }
  if (decoded.startsWith("#") || decoded.startsWith("/")) {
    return raw.trim();
  }
  const colonIdx = decoded.indexOf(":");
  if (colonIdx === -1) {
    // Relative path without protocol
    return raw.trim();
  }
  const protocol = decoded.slice(0, colonIdx + 1).toLowerCase();
  if (!allowedProtocols.has(protocol)) {
    return null;
  }
  return raw.trim();
}

function sanitizeAttributes(tag: string, rawAttrs: string): string {
  const allowed = ALLOWED_ATTRS_BY_TAG[tag];
  if (!allowed || !rawAttrs.trim()) {
    return "";
  }

  const attrs = new Map<string, string>();

  for (const match of rawAttrs.matchAll(ATTR_REGEX)) {
    const attrName = (match[1] ?? "").toLowerCase();
    if (!allowed.has(attrName) || attrName.startsWith("on")) {
      continue;
    }
    // Decode HTML entities once so already-escaped attributes converge on a fixed point.
    const rawVal = decodeMinimalEntities(match[2] ?? match[3] ?? match[4] ?? "");

    if (attrName === "href") {
      const safe = sanitizeUrl(rawVal, SAFE_HREF_PROTOCOLS);
      if (safe) attrs.set("href", safe);
      continue;
    }

    if (attrName === "src") {
      if (tag === "iframe") {
        const canonical = parseTrustedVideoEmbedUrl(rawVal);
        if (canonical && TRUSTED_VIDEO_EMBED_SRC_RE.test(canonical)) {
          attrs.set("src", canonical);
        }
        continue;
      }
      const safe = sanitizeUrl(rawVal, SAFE_SRC_PROTOCOLS);
      if (safe) attrs.set("src", safe);
      continue;
    }

    if (tag === "input") {
      if (attrName === "type") {
        if (rawVal.trim().toLowerCase() === "checkbox") {
          attrs.set("type", "checkbox");
        }
        continue;
      }
      if (attrName === "checked") {
        attrs.set("checked", "checked");
        continue;
      }
      if (attrName === "disabled") {
        attrs.set("disabled", "disabled");
        continue;
      }
      continue;
    }

    if (tag === "iframe") {
      if (attrName === "referrerpolicy") {
        attrs.set("referrerpolicy", "strict-origin-when-cross-origin");
        continue;
      }
      if (attrName === "allowfullscreen") {
        attrs.set("allowfullscreen", "true");
        continue;
      }
    }

    if (attrName === "target") {
      if (rawVal === "_blank") {
        attrs.set("target", "_blank");
      }
      continue;
    }

    if (attrName === "class") {
      const safe = sanitizeClassList(rawVal);
      if (safe) attrs.set("class", safe);
      continue;
    }

    if (attrName === "style") {
      const safe = sanitizeInlineStyle(rawVal);
      if (safe) attrs.set("style", safe);
      continue;
    }

    if (attrName === "srcset") {
      const safeEntries = rawVal
        .split(",")
        .map((entry) => entry.trim())
        .map((entry) => {
          const [urlPart, descriptor] = entry.split(/\s+/, 2);
          if (!urlPart) return null;
          const safeUrl = sanitizeUrl(urlPart, SAFE_SRC_PROTOCOLS);
          if (!safeUrl) return null;
          if (descriptor && !/^\d+(?:\.\d+)?[wx]$/i.test(descriptor)) return null;
          return descriptor ? `${safeUrl} ${descriptor}` : safeUrl;
        })
        .filter((entry): entry is string => entry !== null);
      if (safeEntries.length > 0) {
        attrs.set("srcset", safeEntries.join(", "));
      }
      continue;
    }

    if (
      attrName === "width" ||
      attrName === "height" ||
      attrName === "colspan" ||
      attrName === "rowspan" ||
      attrName === "span" ||
      attrName === "start"
    ) {
      if (/^\d{1,4}$/.test(rawVal.trim())) {
        attrs.set(attrName, rawVal.trim());
      }
      continue;
    }

    if (attrName === "loading") {
      if (rawVal === "lazy" || rawVal === "eager") {
        attrs.set("loading", rawVal);
      }
      continue;
    }

    attrs.set(attrName, rawVal);
  }

  if (tag === "a" && attrs.get("target") === "_blank") {
    attrs.set("rel", "noopener noreferrer");
  }
  if (tag === "img" && !attrs.has("loading")) {
    attrs.set("loading", "lazy");
  }
  if (tag === "input") {
    if (attrs.get("type") !== "checkbox") return "";
    attrs.set("disabled", "disabled");
  }
  if (tag === "iframe") {
    const src = attrs.get("src");
    if (!src || !TRUSTED_VIDEO_EMBED_SRC_RE.test(src)) return "";
    attrs.set("title", attrs.get("title") || "Embedded video");
    attrs.set("loading", "lazy");
    attrs.set("referrerpolicy", "strict-origin-when-cross-origin");
    attrs.set("allowfullscreen", "true");
    attrs.set("class", "ck-media-embed-iframe");
  }

  if (attrs.size === 0) return "";
  return Array.from(attrs.entries())
    .map(([k, v]) => ` ${k}="${escapeAttrValue(v)}"`)
    .join("");
}

function sanitizeHtmlPass(input: string): string {
  // 1. Strip HTML comments.
  let html = input.replace(/<!--[\s\S]*?-->/g, "");

  // 2. Strip dangerous container tags together with their contents (handles whitespace or `/` after tag name).
  for (const { paired, selfClosed } of STRIP_WITH_CONTENT_REGEXES) {
    html = html.replace(paired, "").replace(selfClosed, "");
  }

  // 2b. Convert CKEditor `<oembed url="...">` for trusted YouTube/Vimeo video URLs into
  // canonical sandboxed iframes, and strip any untrusted `<oembed>` or `<iframe>` with contents.
  // Match linearly (`[^>]`) to avoid polynomial backtracking on malformed `<oembed   ...` input.
  html = html.replace(
    /<oembed(?=[\s/>])([^>]*?)(?:\/>|>(?:\s*<\/oembed\s*>)?)/gi,
    (_full, rawAttrs: string) => {
      let urlVal = "";
      for (const attrMatch of rawAttrs.matchAll(ATTR_REGEX)) {
        if ((attrMatch[1] ?? "").toLowerCase() === "url") {
          urlVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "";
          break;
        }
      }
      const canonical = parseTrustedVideoEmbedUrl(urlVal);
      if (!canonical) return "";
      return `<iframe src="${escapeAttrValue(canonical)}" title="Embedded video" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen="true" class="ck-media-embed-iframe"></iframe>`;
    },
  );
  html = html.replace(
    /<iframe(?=[\s/>])([^>]*?)(?:\/>|>(?:[\s\S]*?<\/iframe\s*>)?)/gi,
    (_full, rawAttrs: string) => {
      const sanitized = sanitizeAttributes("iframe", rawAttrs);
      return sanitized ? `<iframe${sanitized}></iframe>` : "";
    },
  );

  // 3. Rewrite remaining tags against the allowlist (accepting both whitespace and `/` attribute separators).
  return html.replace(
    /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[\s/][^>]*)?)>/g,
    (_full, closingSlash: string, rawTag: string, rawRest = "") => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        return "";
      }
      if (closingSlash) {
        return VOID_TAGS.has(tag) ? "" : `</${tag}>`;
      }
      const trimmedRest = rawRest.trim();
      const selfSlash = trimmedRest === "/";
      const rawAttrs = selfSlash ? "" : rawRest.replace(/^\//, " ").replace(/\/\s*$/, "");
      const attrs = sanitizeAttributes(tag, rawAttrs);
      if (tag === "input" && !attrs) {
        return "";
      }
      if (tag === "iframe" && !attrs) {
        return "";
      }
      if (VOID_TAGS.has(tag)) {
        return `<${tag}${attrs} />`;
      }
      return `<${tag}${attrs}${selfSlash ? " /" : ""}>`;
    },
  );
}

/**
 * Converts plain text (no HTML markup) into paragraph-structured HTML, or
 * sanitizes HTML markup from CKEditor / Django rich text fields.
 */
export function sanitizeRichHtml(raw: string | null | undefined): string {
  if (!raw?.trim()) return "";

  if (!HTML_TAG_PATTERN.test(raw)) {
    return raw
      .trim()
      .split(/\r?\n\s*\r?\n/)
      .map((para) => `<p>${escapeHtmlText(para).replace(/\r?\n/g, "<br />")}</p>`)
      .join("\n");
  }

  // Run to fixed point so nested tag-stripping reassembly (e.g. `<<x>script>`) cannot survive.
  let current = raw;
  for (let pass = 0; pass < 10; pass++) {
    const next = sanitizeHtmlPass(current);
    if (next === current) {
      return next;
    }
    current = next;
  }
  return escapeHtmlText(current);
}
