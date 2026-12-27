import fs from "node:fs";
import path from "node:path";
import { ADMIN_PHRASES } from "../src/features/admin/copy";
import { getAdminHelpEntry } from "../src/features/admin/help";
import { ADMIN_NAV_GROUPS } from "../src/features/admin/nav";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC_DIR = path.join(ROOT, "src");

const ADMIN_UI_TAG_PATTERN =
  /<(AdminPageHeader|AdminSection|AdminEmptyState|AdminDangerZone|AdminDeleteAction)\b/g;
const ADMIN_UI_TRANSLATED_PROPS = new Set([
  "title",
  "description",
  "label",
  "confirmLabel",
  "prompt",
]);

function skipQuotedString(src: string, start: number): number {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i++;
  }
  return i;
}

function skipTemplateLiteral(src: string, start: number): number {
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === "$" && src[i + 1] === "{") {
      i = skipBalancedBraces(src, i + 1);
      continue;
    }
    if (src[i] === "`") return i + 1;
    i++;
  }
  return i;
}

function skipBalancedBraces(src: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      i = skipQuotedString(src, i);
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const newline = src.indexOf("\n", i + 2);
      i = newline === -1 ? src.length : newline + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return i;
}

function decodeJsxStringAttr(raw: string): string {
  return raw
    .slice(1, -1)
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function decodeJsStringLiteral(raw: string): string {
  if (raw.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "string") return parsed;
    } catch {
      // Fall back to simple unescape below.
    }
  }
  return raw.slice(1, -1).replace(/\\(.)/g, (_, ch: string) => {
    if (ch === "n") return "\n";
    if (ch === "r") return "\r";
    if (ch === "t") return "\t";
    return ch;
  });
}

export function extractAdminUiStaticProps(src: string): string[] {
  const phrases: string[] = [];
  for (const match of src.matchAll(ADMIN_UI_TAG_PATTERN)) {
    let i = (match.index ?? 0) + match[0].length;
    const attrs: Array<{ name: string; value: string | null; isBooleanTrue: boolean }> = [];

    while (i < src.length) {
      while (i < src.length && /\s/.test(src[i] ?? "")) i++;
      if (src[i] === "/" && src[i + 1] === "/") {
        const newline = src.indexOf("\n", i + 2);
        i = newline === -1 ? src.length : newline + 1;
        continue;
      }
      if (src[i] === "/" && src[i + 1] === "*") {
        const end = src.indexOf("*/", i + 2);
        i = end === -1 ? src.length : end + 2;
        continue;
      }
      if (src[i] === ">" || (src[i] === "/" && src[i + 1] === ">")) break;
      if (src[i] === "{") {
        i = skipBalancedBraces(src, i);
        continue;
      }

      const nameMatch = /^[a-zA-Z_$][a-zA-Z0-9_$-]*/.exec(src.slice(i));
      if (!nameMatch) {
        i++;
        continue;
      }
      const name = nameMatch[0];
      i += name.length;
      while (i < src.length && /\s/.test(src[i] ?? "")) i++;
      if (src[i] !== "=") {
        attrs.push({ name, value: null, isBooleanTrue: true });
        continue;
      }
      i++;
      while (i < src.length && /\s/.test(src[i] ?? "")) i++;

      if (src[i] === '"' || src[i] === "'") {
        const end = skipQuotedString(src, i);
        attrs.push({ name, value: decodeJsxStringAttr(src.slice(i, end)), isBooleanTrue: false });
        i = end;
      } else if (src[i] === "{") {
        const end = skipBalancedBraces(src, i);
        const inner = src.slice(i + 1, end - 1).trim();
        let value: string | null = null;
        if (
          (inner.startsWith('"') &&
            inner.endsWith('"') &&
            skipQuotedString(inner, 0) === inner.length) ||
          (inner.startsWith("'") &&
            inner.endsWith("'") &&
            skipQuotedString(inner, 0) === inner.length)
        ) {
          value = decodeJsStringLiteral(inner);
        } else if (
          inner.startsWith("`") &&
          inner.endsWith("`") &&
          !inner.includes("${") &&
          skipTemplateLiteral(inner, 0) === inner.length
        ) {
          value = inner.slice(1, -1);
        }
        attrs.push({ name, value, isBooleanTrue: inner === "true" });
        i = end;
      }
    }

    const hasLiteralTitle = attrs.some(
      (attr) => attr.name === "literalTitle" && attr.isBooleanTrue,
    );
    for (const attr of attrs) {
      if (!ADMIN_UI_TRANSLATED_PROPS.has(attr.name)) continue;
      if (attr.name === "title" && hasLiteralTitle) continue;
      if (attr.value !== null) phrases.push(attr.value);
    }
  }
  return phrases;
}

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "paraglide") continue;
      results.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

export interface PolishAuditReport {
  missingAdminPhrases: string[];
  missingAdminHelpApps: string[];
}

export function runPolishAudit(srcDir = SRC_DIR): PolishAuditReport {
  const missingAdminPhrases = new Set<string>();

  for (const file of walkTsFiles(srcDir)) {
    const content = fs.readFileSync(file, "utf8");
    for (const match of content.matchAll(/translateAdmin(?:Phrase|Title)\(\s*"([^"]+)"/g)) {
      const phrase = match[1];
      if (phrase && !Object.hasOwn(ADMIN_PHRASES, phrase)) {
        missingAdminPhrases.add(phrase);
      }
    }
    if (file.endsWith(".tsx")) {
      for (const phrase of extractAdminUiStaticProps(content)) {
        if (!Object.hasOwn(ADMIN_PHRASES, phrase)) {
          missingAdminPhrases.add(phrase);
        }
      }
    }
  }

  const missingAdminHelpApps: string[] = [];
  for (const group of ADMIN_NAV_GROUPS) {
    for (const item of group.items) {
      const entry = getAdminHelpEntry(item.to);
      if (!entry || entry.prefix !== item.to) {
        missingAdminHelpApps.push(item.to);
      }
    }
  }

  return {
    missingAdminPhrases: [...missingAdminPhrases].sort(),
    missingAdminHelpApps: missingAdminHelpApps.sort(),
  };
}

function main() {
  const strict = process.argv.includes("--strict");
  const report = runPolishAudit();

  if (report.missingAdminPhrases.length === 0 && report.missingAdminHelpApps.length === 0) {
    console.log(
      "i18n & help audit: 100% coverage (0 untranslated admin phrases, 0 apps without custom help).",
    );
    return;
  }

  if (report.missingAdminPhrases.length > 0) {
    console.log(
      `Untranslated admin phrases (${report.missingAdminPhrases.length}, falling back to English):`,
    );
    for (const phrase of report.missingAdminPhrases) {
      console.log(`  - ${JSON.stringify(phrase)}`);
    }
  }

  if (report.missingAdminHelpApps.length > 0) {
    console.log(
      `Admin apps without custom help entries (${report.missingAdminHelpApps.length}, using generic fallback tours):`,
    );
    for (const prefix of report.missingAdminHelpApps) {
      console.log(`  - ${prefix}`);
    }
  }

  if (strict) {
    process.exitCode = 1;
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  main();
}
