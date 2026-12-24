import type { SupportedLocale } from "@associations/schema";
import { getActiveLocale } from "@/platform/i18n";
import phrasesJson from "./copy/phrases.json";

export {
  type AdminPhrasePair,
  type AdminPhraseTable,
  defineAdminPhrases,
  splitAdminPhrases,
} from "./copy/phrases";
export {
  ADMIN_COPY_BY_LOCALE,
  type AdminCopy,
  adminCancelLabel,
  getAdminCopy,
} from "./copy/shell";

export const ADMIN_PHRASES: Readonly<Record<string, readonly [sv: string, fi: string]>> =
  phrasesJson as unknown as Record<string, readonly [string, string]>;

export function translateAdminPhrase(
  text: string,
  locale: SupportedLocale = getActiveLocale(),
): string {
  if (locale === "sv") return ADMIN_PHRASES[text]?.[0] ?? text;
  if (locale === "fi") return ADMIN_PHRASES[text]?.[1] ?? text;
  return text;
}

export function translateAdminTitle(text: string): string {
  return translateAdminPhrase(text);
}
