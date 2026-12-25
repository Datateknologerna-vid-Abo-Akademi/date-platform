export { isSafeLuciaUrl, toSafeRenderedLuciaUrl } from "./display";

export const RESERVED_LUCIA_SLUGS = new Set(["candidates"]);

export function isReservedLuciaSlug(slug: string): boolean {
  return RESERVED_LUCIA_SLUGS.has(slug.trim().toLowerCase());
}
