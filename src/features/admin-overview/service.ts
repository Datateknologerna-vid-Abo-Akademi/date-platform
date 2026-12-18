import type { PlatformEnv } from "@/platform/env";

export interface AdminOverviewVisibility {
  events: boolean;
  news: boolean;
  pages: boolean;
  gallery: boolean;
  archive: boolean;
  exambank: boolean;
  polls: boolean;
  booking: boolean;
  ctf: boolean;
  alumni: boolean;
  members: boolean;
  expenses: boolean;
}

export interface AdminOverviewEventItem {
  id: string;
  slug: string;
  titleSv: string;
  eventDateStart: number;
  signUpMaxParticipants: number;
  publishedAt: number | null;
}

export interface AdminOverviewCounts {
  membersTotal: number;
  membersActive: number;
  eventsTotal: number;
  eventsPublished: number;
  eventsUpcoming: number;
  newsTotal: number;
  newsDrafts: number;
  pagesTotal: number;
  pagesHidden: number;
  galleryAlbums: number;
  galleryPhotos: number;
  archiveCollections: number;
  archiveDocuments: number;
  examArchives: number;
  examFiles: number;
  pollsTotal: number;
  pollsOpen: number;
  bookingRooms: number;
  bookingActiveRooms: number;
  ctfTotal: number;
  ctfPublished: number;
  alumniRecipients: number;
  expensesPending: number;
}

export interface AdminOverviewSummary {
  counts: AdminOverviewCounts;
  featuredEvents: AdminOverviewEventItem[];
  hasUpcomingEvents: boolean;
}

const EMPTY_COUNTS: AdminOverviewCounts = {
  membersTotal: 0,
  membersActive: 0,
  eventsTotal: 0,
  eventsPublished: 0,
  eventsUpcoming: 0,
  newsTotal: 0,
  newsDrafts: 0,
  pagesTotal: 0,
  pagesHidden: 0,
  galleryAlbums: 0,
  galleryPhotos: 0,
  archiveCollections: 0,
  archiveDocuments: 0,
  examArchives: 0,
  examFiles: 0,
  pollsTotal: 0,
  pollsOpen: 0,
  bookingRooms: 0,
  bookingActiveRooms: 0,
  ctfTotal: 0,
  ctfPublished: 0,
  alumniRecipients: 0,
  expensesPending: 0,
};

/**
 * Loads the admin overview counts and up to 4 featured events in a single D1 batch round trip.
 * Only subqueries for areas the caller is allowed to view are included in the SQL statement.
 */
export async function getAdminOverviewSummary(
  env: PlatformEnv,
  visibility: AdminOverviewVisibility,
  nowMs = Date.now(),
): Promise<AdminOverviewSummary> {
  const projections: string[] = [];
  const params: number[] = [];

  if (visibility.members) {
    projections.push(
      "(SELECT count(*) FROM user) AS membersTotal",
      "(SELECT count(*) FROM user WHERE is_active = 1) AS membersActive",
    );
  }
  if (visibility.events) {
    projections.push(
      "(SELECT count(*) FROM events) AS eventsTotal",
      "(SELECT count(*) FROM events WHERE published_at IS NOT NULL AND published_at <= ?) AS eventsPublished",
      "(SELECT count(*) FROM events WHERE event_date_start >= ?) AS eventsUpcoming",
    );
    params.push(nowMs, nowMs);
  }
  if (visibility.news) {
    projections.push(
      "(SELECT count(*) FROM news_posts) AS newsTotal",
      "(SELECT count(*) FROM news_posts WHERE published_at IS NULL) AS newsDrafts",
    );
  }
  if (visibility.pages) {
    projections.push(
      "(SELECT count(*) FROM static_pages) AS pagesTotal",
      "(SELECT count(*) FROM static_pages WHERE published = 0) AS pagesHidden",
    );
  }
  if (visibility.gallery) {
    projections.push(
      "(SELECT count(*) FROM gallery_albums) AS galleryAlbums",
      "(SELECT count(*) FROM gallery_photos) AS galleryPhotos",
    );
  }
  if (visibility.archive) {
    projections.push(
      "(SELECT count(*) FROM archive_collections) AS archiveCollections",
      "(SELECT count(*) FROM archive_documents) AS archiveDocuments",
    );
  }
  if (visibility.exambank) {
    projections.push(
      "(SELECT count(*) FROM exam_archives) AS examArchives",
      "(SELECT count(*) FROM exam_files) AS examFiles",
    );
  }
  if (visibility.polls) {
    projections.push(
      "(SELECT count(*) FROM poll_questions) AS pollsTotal",
      "(SELECT count(*) FROM poll_questions WHERE ended = 0 AND published_at IS NOT NULL AND published_at <= ?) AS pollsOpen",
    );
    params.push(nowMs);
  }
  if (visibility.booking) {
    projections.push(
      "(SELECT count(*) FROM bookable_rooms) AS bookingRooms",
      "(SELECT count(*) FROM bookable_rooms WHERE is_active = 1) AS bookingActiveRooms",
    );
  }
  if (visibility.ctf) {
    projections.push(
      "(SELECT count(*) FROM ctf_events) AS ctfTotal",
      "(SELECT count(*) FROM ctf_events WHERE published_at IS NOT NULL AND published_at <= ?) AS ctfPublished",
    );
    params.push(nowMs);
  }
  if (visibility.alumni) {
    projections.push("(SELECT count(*) FROM alumni_email_recipients) AS alumniRecipients");
  }
  if (visibility.expenses) {
    projections.push(
      "(SELECT count(*) FROM expense_claims WHERE status = 'pending') AS expensesPending",
    );
  }

  if (projections.length === 0) {
    return {
      counts: { ...EMPTY_COUNTS },
      featuredEvents: [],
      hasUpcomingEvents: false,
    };
  }

  const countStmt = env.DB.prepare(`SELECT ${projections.join(", ")}`).bind(...params);
  const statements: D1PreparedStatement[] = [countStmt];

  if (visibility.events) {
    statements.push(
      env.DB.prepare(
        `SELECT id, slug, title_sv AS titleSv, event_date_start AS eventDateStart, sign_up_max_participants AS signUpMaxParticipants, published_at AS publishedAt
         FROM events
         WHERE event_date_start >= ?
         ORDER BY event_date_start ASC
         LIMIT 4`,
      ).bind(nowMs),
      env.DB.prepare(
        `SELECT id, slug, title_sv AS titleSv, event_date_start AS eventDateStart, sign_up_max_participants AS signUpMaxParticipants, published_at AS publishedAt
         FROM events
         ORDER BY event_date_start DESC
         LIMIT 4`,
      ),
    );
  }

  const batchResults = await env.DB.batch(statements);
  const rawCounts = (batchResults[0]?.results?.[0] ?? {}) as Partial<
    Record<keyof AdminOverviewCounts, unknown>
  >;

  const counts: AdminOverviewCounts = { ...EMPTY_COUNTS };
  for (const key of Object.keys(EMPTY_COUNTS) as Array<keyof AdminOverviewCounts>) {
    const val = rawCounts[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      counts[key] = val;
    } else if (typeof val === "string") {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) {
        counts[key] = parsed;
      }
    }
  }

  let featuredEvents: AdminOverviewEventItem[] = [];
  let hasUpcomingEvents = false;
  if (visibility.events) {
    const upcoming = (batchResults[1]?.results ?? []) as AdminOverviewEventItem[];
    const recent = (batchResults[2]?.results ?? []) as AdminOverviewEventItem[];
    if (upcoming.length > 0) {
      featuredEvents = upcoming;
      hasUpcomingEvents = true;
    } else {
      featuredEvents = recent;
      hasUpcomingEvents = false;
    }
  }

  return {
    counts,
    featuredEvents,
    hasUpcomingEvents,
  };
}
