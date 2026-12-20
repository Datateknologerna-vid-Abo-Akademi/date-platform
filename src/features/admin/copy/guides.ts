import type { SupportedLocale } from "@associations/schema";
import { ADMIN_HELP_CATALOG, getAdminHelpEntry } from "../help/catalog";
import { getAdminCopy } from "./shell";

export type AdminPageGuide = {
  prefix: string;
  label: string;
  sections: Record<SupportedLocale, readonly string[]>;
};

export const PAGE_GUIDES: readonly AdminPageGuide[] = ADMIN_HELP_CATALOG.map((entry) => ({
  prefix: entry.prefix,
  label: entry.label,
  sections: entry.sections,
}));

export function getAdminPageGuide(
  pathname: string,
  locale: SupportedLocale,
): { label: string; sections: readonly string[] } | null {
  const entry = getAdminHelpEntry(pathname);
  if (!entry) return null;
  const copy = getAdminCopy(locale);
  return { label: copy.nav[entry.label] ?? entry.label, sections: entry.sections[locale] };
}
