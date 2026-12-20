import type { SupportedLocale } from "@associations/schema";
import { getActiveLocale } from "@/platform/i18n";
import { COMMON_FI, COMMON_SV } from "./copy/common";
import { TITLE_FI, TITLE_SV } from "./copy/titles";
import { APP_FI, APP_SV } from "./lexicon";

export { COMMON_FI, COMMON_SV } from "./copy/common";
export { type AdminPageGuide, getAdminPageGuide, PAGE_GUIDES } from "./copy/guides";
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
export { TITLE_FI, TITLE_SV } from "./copy/titles";

export function translateAdminPhrase(
  text: string,
  locale: SupportedLocale = getActiveLocale(),
): string {
  if (locale === "sv") return TITLE_SV[text] ?? COMMON_SV[text] ?? APP_SV[text] ?? text;
  if (locale === "fi") return TITLE_FI[text] ?? COMMON_FI[text] ?? APP_FI[text] ?? text;
  return text;
}

export function translateAdminTitle(text: string): string {
  return translateAdminPhrase(text);
}
