import phrasesJson from "../copy/phrases.json";

const phrases = phrasesJson as unknown as Record<string, readonly [string, string]>;

export const APP_SV: Record<string, string> = Object.fromEntries(
  Object.entries(phrases).map(([key, [sv]]) => [key, sv]),
);

export const APP_FI: Record<string, string> = Object.fromEntries(
  Object.entries(phrases).map(([key, [, fi]]) => [key, fi]),
);
