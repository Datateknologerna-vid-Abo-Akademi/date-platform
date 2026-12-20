import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MESSAGES_DIR = path.resolve(import.meta.dirname, "../../messages");
const LOCALES = ["en", "sv", "fi"] as const;

type LocaleMessages = Record<string, string>;

function loadMessages(locale: (typeof LOCALES)[number]): LocaleMessages {
  const filePath = path.join(MESSAGES_DIR, `${locale}.json`);
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
  const messages: LocaleMessages = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key === "$schema") continue;
    expect(typeof value, `${locale}.${key} must be a string`).toBe("string");
    messages[key] = value as string;
  }
  return messages;
}

function placeholders(value: string): string[] {
  return Array.from(value.matchAll(/\{[a-zA-Z0-9_]+\}/g), (match) => match[0]).sort();
}

describe("Paraglide messages parity", () => {
  const byLocale = {
    en: loadMessages("en"),
    sv: loadMessages("sv"),
    fi: loadMessages("fi"),
  };

  it("keeps identical key sets across en, sv, and fi", () => {
    const enKeys = Object.keys(byLocale.en).sort();
    expect(enKeys.length).toBeGreaterThan(0);
    expect(Object.keys(byLocale.sv).sort()).toEqual(enKeys);
    expect(Object.keys(byLocale.fi).sort()).toEqual(enKeys);
  });

  it("has non-empty string values for every key in all locales", () => {
    for (const locale of LOCALES) {
      const emptyKeys = Object.entries(byLocale[locale])
        .filter(([, value]) => value.trim().length === 0)
        .map(([key]) => key);
      expect(emptyKeys, `${locale} empty values`).toEqual([]);
    }
  });

  it("keeps identical {placeholder} variables across en, sv, and fi", () => {
    const mismatches: string[] = [];
    for (const key of Object.keys(byLocale.en)) {
      const enVars = placeholders(byLocale.en[key] ?? "");
      const svVars = placeholders(byLocale.sv[key] ?? "");
      const fiVars = placeholders(byLocale.fi[key] ?? "");
      if (
        JSON.stringify(svVars) !== JSON.stringify(enVars) ||
        JSON.stringify(fiVars) !== JSON.stringify(enVars)
      ) {
        mismatches.push(
          `${key} (en=${JSON.stringify(enVars)}, sv=${JSON.stringify(svVars)}, fi=${JSON.stringify(fiVars)})`,
        );
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("contains no em dashes or en dashes in any translation value", () => {
    const dashed: string[] = [];
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(byLocale[locale])) {
        if (value.includes("\u2014") || value.includes("\u2013")) {
          dashed.push(`${locale}.${key}`);
        }
      }
    }
    expect(dashed).toEqual([]);
  });
});
