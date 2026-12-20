import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_COPY_BY_LOCALE,
  COMMON_FI,
  COMMON_SV,
  getAdminPageGuide,
  PAGE_GUIDES,
  TITLE_FI,
  TITLE_SV,
  translateAdminPhrase,
} from "@/features/admin/copy";
import { APP_FI, APP_SV } from "@/features/admin/lexicon";
import { ADMIN_NAV_GROUPS } from "@/features/admin/nav";

const SRC_DIR = path.resolve(import.meta.dirname, "../../src");

const ADMIN_UI_TAG_PATTERN =
  /<(AdminPageHeader|AdminSection|AdminEmptyState|AdminDangerZone|AdminDeleteAction)\b/g;
const ADMIN_UI_TRANSLATED_PROPS = new Set([
  "title",
  "description",
  "label",
  "confirmLabel",
  "prompt",
]);

function placeholders(value: string): string[] {
  return Array.from(value.matchAll(/\{[a-zA-Z0-9_]+\}/g), (match) => match[0]).sort();
}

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

function extractAdminUiStaticProps(src: string): string[] {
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

describe("admin copy", () => {
  it("translates shared labels and statuses in Swedish and Finnish", () => {
    expect(translateAdminPhrase("Status", "sv")).toBe("Status");
    expect(translateAdminPhrase("Title", "sv")).toBe("Titel");
    expect(translateAdminPhrase("Freshmen", "sv")).toBe("Gulisar");
    expect(translateAdminPhrase("Hide from freshmen", "sv")).toBe("Dölj för gulisar");
    expect(translateAdminPhrase("Delete", "fi")).toBe("Poista");
    expect(translateAdminPhrase("Active", "fi")).toBe("Käytössä");
    expect(translateAdminPhrase("Save details", "sv")).toBe("Spara detaljer");
    expect(translateAdminPhrase("UnkOnown phrase", "sv")).toBe("UnkOnown phrase");
  });

  it("keeps the English source strings unchanged", () => {
    expect(translateAdminPhrase("Published", "en")).toBe("Published");
    expect(translateAdminPhrase("All events", "en")).toBe("All events");
  });

  it("returns route-specific guidance for nested admin routes", () => {
    const guide = getAdminPageGuide("/admin/ctf/abc", "sv");
    expect(guide?.label).toBe("CTF");
    expect(guide?.sections.join(" ")).toContain("Skapa utmaningar");
    expect(getAdminPageGuide("/admin/settings/groups/123", "en")?.label).toBe("Groups");
  });

  it("keeps shell, group, nav, and segment keys aligned across en, sv, and fi", () => {
    const { en, sv, fi } = ADMIN_COPY_BY_LOCALE;
    for (const section of ["shell", "shared", "groups", "nav", "segments"] as const) {
      const enKeys = Object.keys(en[section]).sort();
      expect(Object.keys(sv[section]).sort(), `${section} sv`).toEqual(enKeys);
      expect(Object.keys(fi[section]).sort(), `${section} fi`).toEqual(enKeys);
    }
  });

  it("covers every ADMIN_NAV_GROUPS group, nav item, and app guide", () => {
    const { en, sv, fi } = ADMIN_COPY_BY_LOCALE;
    for (const group of ADMIN_NAV_GROUPS) {
      expect(group.label in en.groups, `group ${group.label}`).toBe(true);
      for (const item of group.items) {
        expect(item.label in en.nav, `nav ${item.label}`).toBe(true);
        expect(item.label in sv.nav, `nav sv ${item.label}`).toBe(true);
        expect(item.label in fi.nav, `nav fi ${item.label}`).toBe(true);
        expect(getAdminPageGuide(item.to, "en"), `guide en ${item.to}`).not.toBeNull();
        expect(getAdminPageGuide(item.to, "sv"), `guide sv ${item.to}`).not.toBeNull();
        expect(getAdminPageGuide(item.to, "fi"), `guide fi ${item.to}`).not.toBeNull();
      }
    }
  });

  it("keeps COMMON and TITLE translation dictionaries aligned with matching placeholders and no em/en dashes", () => {
    for (const [name, svDict, fiDict] of [
      ["COMMON", COMMON_SV, COMMON_FI],
      ["TITLE", TITLE_SV, TITLE_FI],
    ] as const) {
      expect(Object.keys(svDict).sort(), `${name} key parity`).toEqual(Object.keys(fiDict).sort());
      for (const [key, svValue] of Object.entries(svDict)) {
        const fiValue = fiDict[key] ?? "";
        expect(placeholders(fiValue), `${name} placeholders: ${key}`).toEqual(
          placeholders(svValue),
        );
        expect(placeholders(svValue), `${name} sv vs key placeholders: ${key}`).toEqual(
          placeholders(key),
        );
        expect(
          svValue.includes("\u2014") || svValue.includes("\u2013"),
          `${name} sv dash: ${key}`,
        ).toBe(false);
        expect(
          fiValue.includes("\u2014") || fiValue.includes("\u2013"),
          `${name} fi dash: ${key}`,
        ).toBe(false);
      }
    }

    for (const guide of PAGE_GUIDES) {
      for (const locale of ["en", "sv", "fi"] as const) {
        expect(guide.sections[locale].length, `guide ${guide.prefix} ${locale}`).toBeGreaterThan(0);
        for (const text of guide.sections[locale]) {
          expect(
            text.includes("\u2014") || text.includes("\u2013"),
            `guide dash: ${guide.prefix}`,
          ).toBe(false);
        }
      }
    }
  });

  it("registers every static translateAdminPhrase and translateAdminTitle literal in sv and fi dictionaries", () => {
    const svKeys = new Set([
      ...Object.keys(COMMON_SV),
      ...Object.keys(TITLE_SV),
      ...Object.keys(APP_SV),
    ]);
    const fiKeys = new Set([
      ...Object.keys(COMMON_FI),
      ...Object.keys(TITLE_FI),
      ...Object.keys(APP_FI),
    ]);

    const missingSv = new Set<string>();
    const missingFi = new Set<string>();
    for (const file of walkTsFiles(SRC_DIR)) {
      const content = fs.readFileSync(file, "utf8");
      for (const match of content.matchAll(/translateAdmin(?:Phrase|Title)\(\s*"([^"]+)"/g)) {
        const phrase = match[1];
        if (!phrase) continue;
        if (!svKeys.has(phrase)) missingSv.add(phrase);
        if (!fiKeys.has(phrase)) missingFi.add(phrase);
      }
    }

    expect([...missingSv].sort()).toEqual([]);
    expect([...missingFi].sort()).toEqual([]);
  });

  it("registers every static Admin UI prop literal in sv and fi dictionaries", () => {
    const svKeys = new Set([
      ...Object.keys(COMMON_SV),
      ...Object.keys(TITLE_SV),
      ...Object.keys(APP_SV),
    ]);
    const fiKeys = new Set([
      ...Object.keys(COMMON_FI),
      ...Object.keys(TITLE_FI),
      ...Object.keys(APP_FI),
    ]);

    const missingSv = new Set<string>();
    const missingFi = new Set<string>();
    let checkedProps = 0;

    for (const file of walkTsFiles(SRC_DIR)) {
      if (!file.endsWith(".tsx")) continue;
      const content = fs.readFileSync(file, "utf8");
      for (const phrase of extractAdminUiStaticProps(content)) {
        checkedProps++;
        if (!svKeys.has(phrase)) missingSv.add(phrase);
        if (!fiKeys.has(phrase)) missingFi.add(phrase);
      }
    }

    expect(checkedProps).toBeGreaterThan(0);
    expect([...missingSv].sort()).toEqual([]);
    expect([...missingFi].sort()).toEqual([]);
  });
});
