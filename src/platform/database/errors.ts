function matchesConstraintMessage(error: unknown, patterns: readonly string[]): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (message && patterns.some((pattern) => message.includes(pattern))) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Returns true when a D1 error was caused by a UNIQUE constraint violation.
 * D1 surfaces the underlying SQLite error message, while Drizzle can wrap it in
 * a `DrizzleQueryError` whose `cause` carries the constraint failure, so the
 * cause chain is inspected as well.
 */
export function isUniqueConstraintError(error: unknown): boolean {
  return matchesConstraintMessage(error, ["unique constraint", "constraint failed: unique"]);
}

/**
 * Returns true when a D1 error was caused by a FOREIGN KEY constraint violation.
 */
export function isForeignKeyConstraintError(error: unknown): boolean {
  return matchesConstraintMessage(error, [
    "foreign key constraint",
    "constraint failed: foreign key",
    "foreign key",
  ]);
}
