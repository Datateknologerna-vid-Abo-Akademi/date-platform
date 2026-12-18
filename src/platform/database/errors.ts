/**
 * Returns true when a D1 error was caused by a UNIQUE constraint violation.
 * D1 surfaces the underlying SQLite error message, while Drizzle can wrap it in
 * a `DrizzleQueryError` whose `cause` carries the constraint failure, so the
 * cause chain is inspected as well.
 */
export function isUniqueConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      const message = current.message.toLowerCase();
      if (message.includes("unique constraint") || message.includes("constraint failed: unique")) {
        return true;
      }
    } else if (typeof current === "string") {
      const message = current.toLowerCase();
      if (message.includes("unique constraint") || message.includes("constraint failed: unique")) {
        return true;
      }
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
