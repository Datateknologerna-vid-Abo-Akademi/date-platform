import { getTableName, type Table } from "drizzle-orm";
import { alumniEmailRecipients } from "@/features/alumni/schema";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import { bookableRooms } from "@/features/booking/schema";
import { ctfEvents } from "@/features/ctf/schema";
import { events } from "@/features/events/schema";
import { examArchives, examFiles } from "@/features/exambank/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import { newsPosts, staticPages } from "@/features/pages/schema";
import { pollQuestions } from "@/features/polls/schema";
import { user } from "@/platform/auth/schema";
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

interface AdminOverviewCountQuery {
  sql: string;
  params: number[];
}

function countSubquery(
  table: Table,
  alias: keyof AdminOverviewCounts,
  whereClause?: string,
): string {
  const tableName = getTableName(table);
  const where = whereClause ? ` WHERE ${whereClause}` : "";
  return `(SELECT count(*) FROM ${tableName}${where}) AS ${alias}`;
}

function buildAdminOverviewCountSql(
  visibility: AdminOverviewVisibility,
  nowMs: number,
): AdminOverviewCountQuery | null {
  const projections: string[] = [];
  const params: number[] = [];

  if (visibility.members) {
    projections.push(
      countSubquery(user, "membersTotal"),
      countSubquery(user, "membersActive", `${user.isActive.name} = 1`),
    );
  }
  if (visibility.events) {
    projections.push(
      countSubquery(events, "eventsTotal"),
      countSubquery(
        events,
        "eventsPublished",
        `${events.publishedAt.name} IS NOT NULL AND ${events.publishedAt.name} <= ?`,
      ),
      countSubquery(events, "eventsUpcoming", `${events.eventDateStart.name} >= ?`),
    );
    params.push(nowMs, nowMs);
  }
  if (visibility.news) {
    projections.push(
      countSubquery(newsPosts, "newsTotal"),
      countSubquery(newsPosts, "newsDrafts", `${newsPosts.publishedAt.name} IS NULL`),
    );
  }
  if (visibility.pages) {
    projections.push(
      countSubquery(staticPages, "pagesTotal"),
      countSubquery(staticPages, "pagesHidden", `${staticPages.published.name} = 0`),
    );
  }
  if (visibility.gallery) {
    projections.push(
      countSubquery(galleryAlbums, "galleryAlbums"),
      countSubquery(galleryPhotos, "galleryPhotos"),
    );
  }
  if (visibility.archive) {
    projections.push(
      countSubquery(archiveCollections, "archiveCollections"),
      countSubquery(archiveDocuments, "archiveDocuments"),
    );
  }
  if (visibility.exambank) {
    projections.push(
      countSubquery(examArchives, "examArchives"),
      countSubquery(examFiles, "examFiles"),
    );
  }
  if (visibility.polls) {
    projections.push(
      countSubquery(pollQuestions, "pollsTotal"),
      countSubquery(
        pollQuestions,
        "pollsOpen",
        `${pollQuestions.ended.name} = 0 AND ${pollQuestions.publishedAt.name} IS NOT NULL AND ${pollQuestions.publishedAt.name} <= ?`,
      ),
    );
    params.push(nowMs);
  }
  if (visibility.booking) {
    projections.push(
      countSubquery(bookableRooms, "bookingRooms"),
      countSubquery(bookableRooms, "bookingActiveRooms", `${bookableRooms.isActive.name} = 1`),
    );
  }
  if (visibility.ctf) {
    projections.push(
      countSubquery(ctfEvents, "ctfTotal"),
      countSubquery(
        ctfEvents,
        "ctfPublished",
        `${ctfEvents.publishedAt.name} IS NOT NULL AND ${ctfEvents.publishedAt.name} <= ?`,
      ),
    );
    params.push(nowMs);
  }
  if (visibility.alumni) {
    projections.push(countSubquery(alumniEmailRecipients, "alumniRecipients"));
  }
  if (visibility.expenses) {
    projections.push(
      countSubquery(expenseClaims, "expensesPending", `${expenseClaims.status.name} = 'pending'`),
    );
  }

  if (projections.length === 0) {
    return null;
  }

  return {
    sql: `SELECT ${projections.join(", ")}`,
    params,
  };
}

function buildFeaturedEventsSql(upcomingOnly: boolean): string {
  const columns: Array<[string, keyof AdminOverviewEventItem]> = [
    [events.id.name, "id"],
    [events.slug.name, "slug"],
    [events.titleSv.name, "titleSv"],
    [events.eventDateStart.name, "eventDateStart"],
    [events.signUpMaxParticipants.name, "signUpMaxParticipants"],
    [events.publishedAt.name, "publishedAt"],
  ];
  const selectList = columns
    .map(([col, alias]) => (col === alias ? col : `${col} AS ${alias}`))
    .join(", ");
  const tableName = getTableName(events);
  const startColumn = events.eventDateStart.name;

  if (upcomingOnly) {
    return `SELECT ${selectList}
         FROM ${tableName}
         WHERE ${startColumn} >= ?
         ORDER BY ${startColumn} ASC
         LIMIT 4`;
  }

  return `SELECT ${selectList}
         FROM ${tableName}
         ORDER BY ${startColumn} DESC
         LIMIT 4`;
}

/**
 * Loads the admin overview counts and up to 4 featured events in a single D1 batch round trip.
 * Only subqueries for areas the caller is allowed to view are included in the SQL statement.
 */
export async function getAdminOverviewSummary(
  env: PlatformEnv,
  visibility: AdminOverviewVisibility,
  nowMs = Date.now(),
): Promise<AdminOverviewSummary> {
  const countQuery = buildAdminOverviewCountSql(visibility, nowMs);
  if (!countQuery) {
    return {
      counts: { ...EMPTY_COUNTS },
      featuredEvents: [],
      hasUpcomingEvents: false,
    };
  }

  const countStmt = env.DB.prepare(countQuery.sql).bind(...countQuery.params);
  const statements: D1PreparedStatement[] = [countStmt];

  if (visibility.events) {
    statements.push(
      env.DB.prepare(buildFeaturedEventsSql(true)).bind(nowMs),
      env.DB.prepare(buildFeaturedEventsSql(false)),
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
