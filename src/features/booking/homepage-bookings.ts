export const HOMEPAGE_BOOKINGS_LIMIT = 5;
export const HOMEPAGE_BOOKINGS_WINDOW_DAYS = 7;

export interface PublicBookingSummary {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  roomId: string;
  roomSlug: string;
  roomNameSv: string;
  roomNameEn: string | null;
  roomNameFi: string | null;
}

/**
 * Pure projection helper that enforces the public homepage booking contract:
 * active non-cancelled bookings starting in `[now, now + windowDays]`, sorted by
 * `startsAt ASC`, capped to `limit`, and stripped of all booker PII.
 */
export function selectHomepagePublicBookings<
  T extends PublicBookingSummary & { status?: string; roomIsActive?: boolean },
>(
  rows: readonly T[],
  options?: { limit?: number; windowDays?: number; now?: Date },
): PublicBookingSummary[] {
  const now = options?.now ?? new Date();
  const limit = options?.limit ?? HOMEPAGE_BOOKINGS_LIMIT;
  const windowDays = options?.windowDays ?? HOMEPAGE_BOOKINGS_WINDOW_DAYS;
  const nowMs = now.getTime();
  const windowEndMs = nowMs + windowDays * 24 * 60 * 60 * 1000;

  return rows
    .filter((row) => {
      if (row.roomIsActive === false) return false;
      if (row.status === "cancelled") return false;
      const startMs = row.startsAt.getTime();
      return startMs >= nowMs && startMs <= windowEndMs;
    })
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .slice(0, limit)
    .map((row) => ({
      id: row.id,
      title: row.title,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      roomId: row.roomId,
      roomSlug: row.roomSlug,
      roomNameSv: row.roomNameSv,
      roomNameEn: row.roomNameEn,
      roomNameFi: row.roomNameFi,
    }));
}
