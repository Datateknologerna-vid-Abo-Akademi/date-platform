export function parsePayloadEntries(payloadJson: string): Array<[string, string]> | null {
  try {
    const parsed: unknown = JSON.parse(payloadJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return Object.entries(parsed as Record<string, unknown>)
      .filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== "")
      .map(([key, value]) => [
        key.replace(/_/g, " "),
        typeof value === "boolean" ? (value ? "Yes" : "No") : String(value),
      ]);
  } catch {
    return null;
  }
}
