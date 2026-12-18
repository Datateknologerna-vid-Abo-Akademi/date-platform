/**
 * Escapes a CSV cell and neutralizes spreadsheet formula prefixes before quoting
 * fields containing quotes, commas, or line breaks.
 */
export function escapeCsvCell(value: string): string {
  const trimmedLeading = value.replace(/^[ \t\r\n]+/, "");
  const safe =
    /^[=+\-@\t\r\n]/.test(value) || /^[=+\-@]/.test(trimmedLeading) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
