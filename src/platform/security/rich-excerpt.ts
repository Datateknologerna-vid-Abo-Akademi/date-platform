import { sanitizeRichHtml } from "./sanitize-html";

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const TAG_TOKEN = /<[^>]*>|[^<]+/g;
const OPEN_TAG = /^<\s*([a-zA-Z][\w-]*)/;
const CLOSE_TAG = /^<\s*\/\s*([a-zA-Z][\w-]*)/;
const SPACE_ENTITY = /&nbsp;|&#0*160;?|&#x0*a0;?/gi;

/**
 * Builds a word-limited HTML preview without flattening links or leaving
 * entities such as `&nbsp;` visible. The input is sanitized first, and every
 * tag left open at the cut is closed so the result is safe to render as HTML.
 */
export function buildRichHtmlExcerpt(raw: string | null | undefined, maxWords = 50): string {
  const sanitized = sanitizeRichHtml(raw);
  if (!sanitized || maxWords <= 0) return "";

  const openTags: string[] = [];
  const tokens = sanitized.match(TAG_TOKEN) ?? [];
  let output = "";
  let words = 0;
  let truncated = false;

  for (const token of tokens) {
    if (token.startsWith("<")) {
      const closing = token.match(CLOSE_TAG);
      if (closing) {
        const tag = closing[1]?.toLowerCase() ?? "";
        const index = openTags.lastIndexOf(tag);
        if (index !== -1) openTags.splice(index, 1);
        output += token;
        continue;
      }

      const opening = token.match(OPEN_TAG);
      if (opening) {
        const tag = opening[1]?.toLowerCase() ?? "";
        if (tag === "img" || tag === "hr") continue;
        if (!VOID_TAGS.has(tag) && !token.endsWith("/>")) openTags.push(tag);
      }
      output += token;
      continue;
    }

    if (truncated) continue;
    const text = token.replace(SPACE_ENTITY, " ");
    const segments = text.match(/\S+|\s+/g) ?? [];
    for (const segment of segments) {
      if (/^\s+$/.test(segment)) {
        output += segment;
        continue;
      }
      if (words >= maxWords) {
        truncated = true;
        break;
      }
      output += segment;
      words += 1;
    }
    if (truncated) break;
  }

  if (truncated) {
    output = `${output.trimEnd()}...`;
  }
  for (let index = openTags.length - 1; index >= 0; index -= 1) {
    output += `</${openTags[index]}>`;
  }
  return output.trim();
}

export function countRichHtmlWords(raw: string | null | undefined): number {
  const sanitized = sanitizeRichHtml(raw);
  if (!sanitized) return 0;
  let words = 0;
  for (const token of sanitized.match(TAG_TOKEN) ?? []) {
    if (token.startsWith("<")) continue;
    const text = token.replace(SPACE_ENTITY, " ");
    words += text.match(/\S+/g)?.length ?? 0;
  }
  return words;
}
