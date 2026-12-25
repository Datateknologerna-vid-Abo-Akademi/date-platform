export function getAttendanceEventStatus(
  event: { startAt: Date; endAt: Date | null },
  now = new Date(),
): "not_started" | "ongoing" | "ended" {
  if (event.endAt !== null && event.endAt.getTime() < now.getTime()) {
    return "ended";
  }
  if (event.startAt.getTime() <= now.getTime()) {
    return "ongoing";
  }
  return "not_started";
}

export function safeAttendanceReturn(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    Array.from(value).some((char) => char.charCodeAt(0) < 32)
  )
    return undefined;
  const url = new URL(value, "https://attendance.invalid");
  if (url.pathname.startsWith("//")) return undefined;
  return url.pathname + url.search + url.hash;
}

export function attendanceCode(value: unknown) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 999999)
    return String(value).padStart(6, "0");
  return typeof value === "string" && /^\d{6}$/.test(value) ? value : undefined;
}

export function scannedAttendanceCode(value: string, origin: string, slug: string) {
  if (/^\d{6}$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (
      url.origin !== origin ||
      url.pathname.replace(/\/$/, "") !== `/attendance/${encodeURIComponent(slug)}`
    )
      return undefined;
    return attendanceCode(url.searchParams.get("code"));
  } catch {
    return undefined;
  }
}
