import { describe, expect, it } from "vitest";
import { ADMIN_COPY_BY_LOCALE, ADMIN_PHRASES, translateAdminPhrase } from "@/features/admin/copy";
import { ADMIN_NAV_GROUPS } from "@/features/admin/nav";

function placeholders(value: string): string[] {
  return Array.from(value.matchAll(/\{[a-zA-Z0-9_]+\}/g), (match) => match[0]).sort();
}

describe("admin copy", () => {
  it("translates shared labels and statuses in Swedish and Finnish and falls back to English for untranslated phrases", () => {
    expect(translateAdminPhrase("Status", "sv")).toBe("Status");
    expect(translateAdminPhrase("Title", "sv")).toBe("Titel");
    expect(translateAdminPhrase("Freshmen", "sv")).toBe("Gulisar");
    expect(translateAdminPhrase("Hide from freshmen", "sv")).toBe("Dölj för gulisar");
    expect(translateAdminPhrase("Delete", "fi")).toBe("Poista");
    expect(translateAdminPhrase("Active", "fi")).toBe("Käytössä");
    expect(translateAdminPhrase("Save details", "sv")).toBe("Spara detaljer");
    expect(translateAdminPhrase("Unregistered phrase", "sv")).toBe("Unregistered phrase");
    expect(translateAdminPhrase("Unregistered phrase", "fi")).toBe("Unregistered phrase");
  });

  it("keeps the English source strings unchanged", () => {
    expect(translateAdminPhrase("Published", "en")).toBe("Published");
    expect(translateAdminPhrase("All events", "en")).toBe("All events");
  });

  it("keeps shell, group, nav, and segment keys aligned across en, sv, and fi", () => {
    const { en, sv, fi } = ADMIN_COPY_BY_LOCALE;
    for (const section of ["shell", "shared", "groups", "nav", "segments"] as const) {
      const enKeys = Object.keys(en[section]).sort();
      expect(Object.keys(sv[section]).sort(), `${section} sv`).toEqual(enKeys);
      expect(Object.keys(fi[section]).sort(), `${section} fi`).toEqual(enKeys);
    }
  });

  it("covers every ADMIN_NAV_GROUPS group and nav item", () => {
    const { en, sv, fi } = ADMIN_COPY_BY_LOCALE;
    for (const group of ADMIN_NAV_GROUPS) {
      expect(group.label in en.groups, `group ${group.label}`).toBe(true);
      for (const item of group.items) {
        expect(item.label in en.nav, `nav ${item.label}`).toBe(true);
        expect(item.label in sv.nav, `nav sv ${item.label}`).toBe(true);
        expect(item.label in fi.nav, `nav fi ${item.label}`).toBe(true);
      }
    }
  });

  it("keeps ADMIN_PHRASES dictionary aligned with non-empty values, matching placeholders, and no em/en dashes", () => {
    // Completeness of admin UI phrase coverage is audited via `pnpm i18n:audit` rather than
    // blocking feature PRs, since untranslated strings fall back cleanly to English at runtime.
    const entries = Object.entries(ADMIN_PHRASES);
    expect(entries.length).toBeGreaterThan(0);
    for (const [key, pair] of entries) {
      expect(pair.length, `tuple length: ${key}`).toBe(2);
      const [svValue, fiValue] = pair;
      expect(svValue.trim().length, `empty sv: ${key}`).toBeGreaterThan(0);
      expect(fiValue.trim().length, `empty fi: ${key}`).toBeGreaterThan(0);
      expect(placeholders(fiValue), `placeholders fi vs sv: ${key}`).toEqual(placeholders(svValue));
      expect(placeholders(svValue), `placeholders sv vs key: ${key}`).toEqual(placeholders(key));
      expect(svValue.includes("\u2014") || svValue.includes("\u2013"), `sv dash: ${key}`).toBe(
        false,
      );
      expect(fiValue.includes("\u2014") || fiValue.includes("\u2013"), `fi dash: ${key}`).toBe(
        false,
      );
    }
  });
});
