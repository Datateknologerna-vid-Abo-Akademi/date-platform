import { and, asc, count, desc, eq, like, or } from "drizzle-orm";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import { examArchives, examFiles } from "@/features/exambank/schema";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import { publicationCollections, publications } from "@/features/publications/schema";
import { serializePublicationCollectionForAgent } from "../../policy";
import { paginateRows } from "../shared";
import { failResult, type McpToolHandler, okResult } from "./context";

export const mediaArchiveToolHandlers: Record<string, McpToolHandler> = {
  gallery_album_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(galleryAlbums.titleSv, searchPattern),
          like(galleryAlbums.titleEn, searchPattern),
          like(galleryAlbums.slug, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: galleryAlbums.id,
        slug: galleryAlbums.slug,
        titleSv: galleryAlbums.titleSv,
        titleEn: galleryAlbums.titleEn,
        year: galleryAlbums.year,
        membersOnly: galleryAlbums.membersOnly,
        hideForGulis: galleryAlbums.hideForGulis,
        publishedAt: galleryAlbums.publishedAt,
      })
      .from(galleryAlbums)
      .where(whereClause)
      .orderBy(desc(galleryAlbums.year), desc(galleryAlbums.createdAt), asc(galleryAlbums.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title_sv: row.titleSv,
        title_en: row.titleEn,
        year: row.year,
        members_only: row.membersOnly,
        hide_for_gulis: row.hideForGulis,
        published: row.publishedAt !== null,
      })),
      nextCursor,
    });
  },

  gallery_album_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing gallery album id or slug");
    const rows = await db
      .select({
        id: galleryAlbums.id,
        slug: galleryAlbums.slug,
        titleSv: galleryAlbums.titleSv,
        titleEn: galleryAlbums.titleEn,
        titleFi: galleryAlbums.titleFi,
        year: galleryAlbums.year,
        membersOnly: galleryAlbums.membersOnly,
        hideForGulis: galleryAlbums.hideForGulis,
        publishedAt: galleryAlbums.publishedAt,
      })
      .from(galleryAlbums)
      .where(idArg ? eq(galleryAlbums.id, idArg) : eq(galleryAlbums.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Gallery album not found");
    const [photoCountRow] = await db
      .select({ total: count() })
      .from(galleryPhotos)
      .where(eq(galleryPhotos.albumId, row.id));
    return okResult({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      year: row.year,
      members_only: row.membersOnly,
      hide_for_gulis: row.hideForGulis,
      published: row.publishedAt !== null,
      published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
      photo_count: Number(photoCountRow?.total ?? 0),
    });
  },

  publications_collection_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(publicationCollections.titleSv, searchPattern),
          like(publicationCollections.titleEn, searchPattern),
          like(publicationCollections.slug, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: publicationCollections.id,
        slug: publicationCollections.slug,
        titleSv: publicationCollections.titleSv,
        titleEn: publicationCollections.titleEn,
        accessMode: publicationCollections.accessMode,
        isActive: publicationCollections.isActive,
      })
      .from(publicationCollections)
      .where(whereClause)
      .orderBy(asc(publicationCollections.sortOrder), asc(publicationCollections.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map(serializePublicationCollectionForAgent),
      nextCursor,
    });
  },

  publications_collection_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing publication collection id or slug");
    const rows = await db
      .select({
        id: publicationCollections.id,
        slug: publicationCollections.slug,
        titleSv: publicationCollections.titleSv,
        titleEn: publicationCollections.titleEn,
        accessMode: publicationCollections.accessMode,
        isActive: publicationCollections.isActive,
      })
      .from(publicationCollections)
      .where(
        idArg ? eq(publicationCollections.id, idArg) : eq(publicationCollections.slug, slugArg),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Publication collection not found");
    const [issueCountRow] = await db
      .select({ total: count() })
      .from(publications)
      .where(eq(publications.collectionId, row.id));
    return okResult({
      ...serializePublicationCollectionForAgent(row),
      issue_count: Number(issueCountRow?.total ?? 0),
    });
  },

  publications_issue_list: async ({ db, args, limit, offset, searchPattern }) => {
    const collectionIdFilter =
      typeof args.collection_id === "string" ? args.collection_id.trim() : "";
    const conditions = [];
    if (collectionIdFilter) {
      conditions.push(eq(publications.collectionId, collectionIdFilter));
    }
    if (searchPattern) {
      conditions.push(
        or(
          like(publications.titleSv, searchPattern),
          like(publications.titleEn, searchPattern),
          like(publications.slug, searchPattern),
        ),
      );
    }
    const rows = await db
      .select({
        id: publications.id,
        collectionId: publications.collectionId,
        slug: publications.slug,
        titleSv: publications.titleSv,
        titleEn: publications.titleEn,
        isPublic: publications.isPublic,
        requiresLogin: publications.requiresLogin,
        publishedAt: publications.publishedAt,
      })
      .from(publications)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(publications.publishedAt), asc(publications.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        collection_id: row.collectionId,
        slug: row.slug,
        title_sv: row.titleSv,
        title_en: row.titleEn,
        is_public: row.isPublic,
        requires_login: row.requiresLogin,
        published_at: row.publishedAt.toISOString(),
      })),
      nextCursor,
    });
  },

  archive_collection_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(archiveCollections.titleSv, searchPattern),
          like(archiveCollections.titleEn, searchPattern),
          like(archiveCollections.slug, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: archiveCollections.id,
        slug: archiveCollections.slug,
        titleSv: archiveCollections.titleSv,
        titleEn: archiveCollections.titleEn,
        titleFi: archiveCollections.titleFi,
        collectionType: archiveCollections.collectionType,
        hideForGulis: archiveCollections.hideForGulis,
        publishedAt: archiveCollections.publishedAt,
      })
      .from(archiveCollections)
      .where(whereClause)
      .orderBy(desc(archiveCollections.publishedAt), asc(archiveCollections.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title_sv: row.titleSv,
        title_en: row.titleEn,
        title_fi: row.titleFi,
        collection_type: row.collectionType,
        hide_for_gulis: row.hideForGulis,
        published_at: row.publishedAt.toISOString(),
      })),
      nextCursor,
    });
  },

  archive_collection_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing archive collection id or slug");
    const rows = await db
      .select({
        id: archiveCollections.id,
        slug: archiveCollections.slug,
        titleSv: archiveCollections.titleSv,
        titleEn: archiveCollections.titleEn,
        titleFi: archiveCollections.titleFi,
        collectionType: archiveCollections.collectionType,
        hideForGulis: archiveCollections.hideForGulis,
        publishedAt: archiveCollections.publishedAt,
        createdAt: archiveCollections.createdAt,
      })
      .from(archiveCollections)
      .where(idArg ? eq(archiveCollections.id, idArg) : eq(archiveCollections.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Archive collection not found");
    const [docCountRow] = await db
      .select({ total: count() })
      .from(archiveDocuments)
      .where(eq(archiveDocuments.collectionId, row.id));
    return okResult({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      collection_type: row.collectionType,
      hide_for_gulis: row.hideForGulis,
      published_at: row.publishedAt.toISOString(),
      created_at: row.createdAt.toISOString(),
      document_count: Number(docCountRow?.total ?? 0),
    });
  },

  archive_document_list: async ({ db, args, limit, offset, searchPattern }) => {
    const collectionIdFilter =
      typeof args.collection_id === "string" ? args.collection_id.trim() : "";
    const conditions = [];
    if (collectionIdFilter) {
      conditions.push(eq(archiveDocuments.collectionId, collectionIdFilter));
    }
    if (searchPattern) {
      conditions.push(like(archiveDocuments.title, searchPattern));
    }
    const rows = await db
      .select({
        id: archiveDocuments.id,
        collectionId: archiveDocuments.collectionId,
        title: archiveDocuments.title,
        isPublicFile: archiveDocuments.isPublicFile,
        createdAt: archiveDocuments.createdAt,
      })
      .from(archiveDocuments)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(archiveDocuments.createdAt), asc(archiveDocuments.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        collection_id: row.collectionId,
        title: row.title,
        is_public_file: row.isPublicFile,
        created_at: row.createdAt.toISOString(),
      })),
      nextCursor,
    });
  },

  exambank_archive_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(examArchives.title, searchPattern),
          like(examArchives.slug, searchPattern),
          like(examArchives.courseCode, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: examArchives.id,
        slug: examArchives.slug,
        title: examArchives.title,
        courseCode: examArchives.courseCode,
        hideForGulis: examArchives.hideForGulis,
        publishedAt: examArchives.publishedAt,
      })
      .from(examArchives)
      .where(whereClause)
      .orderBy(asc(examArchives.title), asc(examArchives.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        course_code: row.courseCode,
        hide_for_gulis: row.hideForGulis,
        published_at: row.publishedAt.toISOString(),
      })),
      nextCursor,
    });
  },

  exambank_archive_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing exam archive id or slug");
    const rows = await db
      .select({
        id: examArchives.id,
        slug: examArchives.slug,
        title: examArchives.title,
        courseCode: examArchives.courseCode,
        hideForGulis: examArchives.hideForGulis,
        publishedAt: examArchives.publishedAt,
        createdAt: examArchives.createdAt,
      })
      .from(examArchives)
      .where(idArg ? eq(examArchives.id, idArg) : eq(examArchives.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Exam archive not found");
    const [fileCountRow] = await db
      .select({ total: count() })
      .from(examFiles)
      .where(eq(examFiles.archiveId, row.id));
    return okResult({
      id: row.id,
      slug: row.slug,
      title: row.title,
      course_code: row.courseCode,
      hide_for_gulis: row.hideForGulis,
      published_at: row.publishedAt.toISOString(),
      created_at: row.createdAt.toISOString(),
      file_count: Number(fileCountRow?.total ?? 0),
    });
  },

  exambank_file_list: async ({ db, args, limit, offset, searchPattern }) => {
    const archiveIdFilter = typeof args.archive_id === "string" ? args.archive_id.trim() : "";
    const conditions = [];
    if (archiveIdFilter) conditions.push(eq(examFiles.archiveId, archiveIdFilter));
    if (searchPattern) conditions.push(like(examFiles.title, searchPattern));
    const rows = await db
      .select({
        id: examFiles.id,
        archiveId: examFiles.archiveId,
        title: examFiles.title,
        createdAt: examFiles.createdAt,
      })
      .from(examFiles)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(examFiles.createdAt), asc(examFiles.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        archive_id: row.archiveId,
        title: row.title,
        created_at: row.createdAt.toISOString(),
      })),
      nextCursor,
    });
  },
};
