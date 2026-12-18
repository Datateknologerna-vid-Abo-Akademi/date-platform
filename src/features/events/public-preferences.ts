export type PublicAttendeePreferences = Record<string, string | boolean>;

export interface PublicAttendeeField {
  id: string;
  name: string;
  labelSv: string;
  labelEn: string | null;
  labelFi: string | null;
  publicInfo: boolean;
}

export function extractPublicPreferences(
  record: Record<string, unknown>,
  publicNames: ReadonlySet<string>,
): PublicAttendeePreferences {
  if (publicNames.size === 0) return {};
  const result: PublicAttendeePreferences = {};
  for (const name of publicNames) {
    const value = record[name];
    if (typeof value === "boolean") result[name] = value;
    else if (typeof value === "string" && value.trim()) result[name] = value;
    else if (typeof value === "number") result[name] = String(value);
  }
  return result;
}

/**
 * Keeps only the answers to registration fields marked public. The raw
 * `preferences_json` may contain private answers, so it is never returned as-is.
 */
export function parsePublicPreferences(
  raw: string,
  publicNames: ReadonlySet<string>,
): PublicAttendeePreferences {
  if (publicNames.size === 0) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return extractPublicPreferences(parsed as Record<string, unknown>, publicNames);
  } catch {
    return {};
  }
}

/**
 * Legacy Django rendered the public field columns in reverse of the
 * `choice_number` ordering used by the registration form.
 */
export function selectPublicAttendeeFields<T extends PublicAttendeeField>(
  fields: readonly T[],
): T[] {
  return fields.filter((field) => field.publicInfo).reverse();
}

/**
 * Matches Django template rendering of stored preference values: booleans are
 * capitalized (`True`/`False`) and missing answers render as an empty cell.
 */
export function formatPublicPreference(value: string | boolean | number | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "boolean") return value ? "True" : "False";
  return String(value);
}
