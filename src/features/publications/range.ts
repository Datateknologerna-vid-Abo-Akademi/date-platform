/**
 * RFC 9110 single byte-range parser and resolver for publication PDF streaming.
 * Multi-range headers and malformed syntax return `invalid` so callers can fall
 * back to serving the full representation with `Accept-Ranges: bytes`.
 */

export type ParsedByteRange =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "range"; start: number; end: number | null; header: string }
  | { kind: "suffix"; suffixLength: number; header: string };

export type ResolvedByteRange =
  | {
      satisfiable: true;
      start: number;
      end: number;
      contentLength: number;
      contentRange: string;
    }
  | {
      satisfiable: false;
      contentRange: string;
    };

const BYTES_PREFIX_RE = /^bytes=(.+)$/i;
const RANGE_SPEC_RE = /^(\d+)-(\d*)$/;
const SUFFIX_SPEC_RE = /^-(\d+)$/;

export function parseSingleByteRange(rawHeader: string | null | undefined): ParsedByteRange {
  const trimmed = rawHeader?.trim() ?? "";
  if (!trimmed) {
    return { kind: "none" };
  }

  const unitMatch = BYTES_PREFIX_RE.exec(trimmed);
  if (!unitMatch?.[1]) {
    return { kind: "invalid" };
  }

  const spec = unitMatch[1].trim();
  if (!spec || spec.includes(",")) {
    return { kind: "invalid" };
  }

  const rangeMatch = RANGE_SPEC_RE.exec(spec);
  if (rangeMatch?.[1] !== undefined) {
    const start = Number(rangeMatch[1]);
    const endRaw = rangeMatch[2] ?? "";
    const end = endRaw.length > 0 ? Number(endRaw) : null;
    if (!Number.isSafeInteger(start) || start < 0) {
      return { kind: "invalid" };
    }
    if (end !== null && (!Number.isSafeInteger(end) || end < start)) {
      return { kind: "invalid" };
    }
    return {
      kind: "range",
      start,
      end,
      header: end === null ? `bytes=${start}-` : `bytes=${start}-${end}`,
    };
  }

  const suffixMatch = SUFFIX_SPEC_RE.exec(spec);
  if (suffixMatch?.[1] !== undefined) {
    const suffixLength = Number(suffixMatch[1]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "invalid" };
    }
    return {
      kind: "suffix",
      suffixLength,
      header: `bytes=-${suffixLength}`,
    };
  }

  return { kind: "invalid" };
}

export function resolveByteRange(
  parsed: Extract<ParsedByteRange, { kind: "range" | "suffix" }>,
  totalLength: number,
): ResolvedByteRange {
  if (!Number.isSafeInteger(totalLength) || totalLength <= 0) {
    return { satisfiable: false, contentRange: "bytes */0" };
  }

  if (parsed.kind === "suffix") {
    const length = Math.min(parsed.suffixLength, totalLength);
    const start = totalLength - length;
    const end = totalLength - 1;
    return {
      satisfiable: true,
      start,
      end,
      contentLength: end - start + 1,
      contentRange: `bytes ${start}-${end}/${totalLength}`,
    };
  }

  if (parsed.start >= totalLength) {
    return { satisfiable: false, contentRange: `bytes */${totalLength}` };
  }

  const end = parsed.end === null ? totalLength - 1 : Math.min(parsed.end, totalLength - 1);
  if (end < parsed.start) {
    return { satisfiable: false, contentRange: `bytes */${totalLength}` };
  }

  return {
    satisfiable: true,
    start: parsed.start,
    end,
    contentLength: end - parsed.start + 1,
    contentRange: `bytes ${parsed.start}-${end}/${totalLength}`,
  };
}
