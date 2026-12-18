export const REDACTED = "[REDACTED]";

const SENSITIVE_KEY_PATTERN =
  /(secret|password|passwd|token|api[_-]?key|private[_-]?key|client[_-]?email|client[_-]?id|authorization|cookie|iban|bank[_-]?account|alumni[_-]?settings|google[_-]?settings|harassment[_-]?message|feedback[_-]?message|reporter[_-]?email)/i;

const INLINE_SECRET_PATTERNS: RegExp[] = [
  /(BEGIN [A-Z ]*PRIVATE KEY)[\s\S]*?(END [A-Z ]*PRIVATE KEY)/gi,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /("?(?:private_key|client_email|client_id|secret|password|token|authorization|bank_account|iban)"?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,&;}\]]+)/gi,
];

function redactJsonEnvAssignments(input: string): string {
  const re = /(ALUMNI_SETTINGS|GOOGLE_SETTINGS)\s*=\s*\{/gi;
  let result = "";
  let cursor = 0;
  for (const match of input.matchAll(re)) {
    const start = match.index ?? 0;
    if (start < cursor) continue;
    const key = match[1] ?? "SETTINGS";
    const braceStart = start + match[0].length - 1;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = input.length;
    for (let i = braceStart; i < input.length; i++) {
      const ch = input[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
    }
    result += `${input.slice(cursor, start)}${key}=${REDACTED}`;
    cursor = end;
  }
  result += input.slice(cursor);
  return result;
}

/**
 * Redacts sensitive settings, bearer tokens, private keys, and PII from log text
 * (parity with Django `core/redaction.py::redact_text`).
 */
export function redactText(input: string): string {
  let out = redactJsonEnvAssignments(input);
  for (const pattern of INLINE_SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) => {
      if (match.toUpperCase().includes("PRIVATE KEY")) {
        return REDACTED;
      }
      if (prefix && (prefix.startsWith("Bearer") || prefix.includes(":") || prefix.includes("="))) {
        return `${prefix}${REDACTED}`;
      }
      return REDACTED;
    });
  }
  return out;
}

/**
 * Recursively masks sensitive keys in structured objects before logging or error reporting
 * (parity with Django `core/redaction.py::DateExceptionReporterFilter`).
 */
export function redactStructuredObject<T>(value: T, depth = 0): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (depth > 8) {
    return REDACTED as T;
  }
  if (typeof value === "string") {
    return redactText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactStructuredObject(item, depth + 1)) as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = redactStructuredObject(val, depth + 1);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Safe audit-log helper for feedback and harassment submissions: never records
 * free-text message bodies or reporter contact emails in operational logs.
 */
export function buildRedactedSubmissionAuditEntry(
  kind: "harassment" | "feedback",
  submissionId: string,
  action: "created" | "viewed" | "deleted",
): { kind: string; label: string; action: string } {
  const prefix = kind === "harassment" ? "Harassment report" : "Feedback submission";
  return {
    kind,
    label: `${prefix} #${submissionId}`,
    action,
  };
}
