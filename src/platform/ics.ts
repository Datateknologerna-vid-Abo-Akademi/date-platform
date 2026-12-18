export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

export function formatIcsUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

const UTF8_ENCODER = new TextEncoder();

function utf8CodePointLength(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

export function foldIcsLine(line: string): string {
  if (UTF8_ENCODER.encode(line).length <= 75) return line;
  const chunks: string[] = [];
  let start = 0;
  let currentOctets = 0;
  let maxOctets = 75;
  let index = 0;
  while (index < line.length) {
    const codePoint = line.codePointAt(index) ?? 0;
    const width = codePoint > 0xffff ? 2 : 1;
    const charOctets = utf8CodePointLength(codePoint);
    if (currentOctets + charOctets > maxOctets && index > start) {
      chunks.push(line.slice(start, index));
      start = index;
      currentOctets = charOctets;
      maxOctets = 74;
    } else {
      currentOctets += charOctets;
    }
    index += width;
  }
  if (start < line.length) {
    chunks.push(line.slice(start));
  }
  return chunks.join("\r\n ");
}
