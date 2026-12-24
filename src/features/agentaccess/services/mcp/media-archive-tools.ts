import { asc, desc, eq } from "drizzle-orm";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import { examArchives, examFiles } from "@/features/exambank/schema";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import { publicationCollections, publications } from "@/features/publications/schema";
import { serializePublicationCollectionForAgent } from "../../policy";
import {
  countWhere,
  createTableGetHandler,
  createTableListHandler,
  type McpToolHandler,
  strArg,
  toIsoOrNull,
} from "./context";

const GALLERY_ALBUM_SELECT = {
  id: galleryAlbums.id,
  slug: galleryAlbums.slug,
  titleSv: galleryAlbums.titleSv,
  titleEn: galleryAlbums.titleEn,
  year: galleryAlbums.year,
  membersOnly: galleryAlbums.membersOnly,
  hideForGulis: galleryAlbums.hideForGulis,
  publishedAt: galleryAlbums.publishedAt,
};

const PUB_COLLECTION_SELECT = {
  id: publicationCollections.id,
  slug: publicationCollections.slug,
  titleSv: publicationCollections.titleSv,
  titleEn: publicationCollections.titleEn,
  accessMode: publicationCollections.accessMode,
  isActive: publicationCollections.isActive,
};

const ARCHIVE_COLLECTION_SELECT = {
  id: archiveCollections.id,
  slug: archiveCollections.slug,
  titleSv: archiveCollections.titleSv,
  titleEn: archiveCollections.titleEn,
  titleFi: archiveCollections.titleFi,
  collectionType: archiveCollections.collectionType,
  hideForGulis: archiveCollections.hideForGulis,
  publishedAt: archiveCollections.publishedAt,
};

const EXAM_ARCHIVE_SELECT = {
  id: examArchives.id,
  slug: examArchives.slug,
  title: examArchives.title,
  courseCode: examArchives.courseCode,
  hideForGulis: examArchives.hideForGulis,
  publishedAt: examArchives.publishedAt,
};

function serializeArchiveCollection(row: {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  collectionType: string;
  hideForGulis: boolean;
  publishedAt: Date;
}) {
  return {
    id: row.id,
    slug: row.slug,
    title_sv: row.titleSv,
    title_en: row.titleEn,
    title_fi: row.titleFi,
    collection_type: row.collectionType,
    hide_for_gulis: row.hideForGulis,
    published_at: row.publishedAt.toISOString(),
  };
}

function serializeExamArchive(row: {
  id: string;
  slug: string;
  title: string;
  courseCode: string | null;
  hideForGulis: boolean;
  publishedAt: Date;
}) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    course_code: row.courseCode,
    hide_for_gulis: row.hideForGulis,
    published_at: row.publishedAt.toISOString(),
  };
}

export const mediaArchiveToolHandlers: Record<string, McpToolHandler> = {
  gallery_album_list: createTableListHandler({
    table: galleryAlbums,
    select: GALLERY_ALBUM_SELECT,
    searchCols: [galleryAlbums.titleSv, galleryAlbums.titleEn, galleryAlbums.slug],
    orderBy: [desc(galleryAlbums.year), desc(galleryAlbums.createdAt), asc(galleryAlbums.id)],
    mapRow: (row) => ({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      year: row.year,
      members_only: row.membersOnly,
      hide_for_gulis: row.hideForGulis,
      published: row.publishedAt !== null,
    }),
  }),

  gallery_album_get: createTableGetHandler({
    table: galleryAlbums,
    select: { ...GALLERY_ALBUM_SELECT, titleFi: galleryAlbums.titleFi },
    idCol: galleryAlbums.id,
    secondary: { col: galleryAlbums.slug },
    missingMessage: "Missing gallery album id or slug",
    notFoundMessage: "Gallery album not found",
    serialize: async (row, { db }) => ({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      year: row.year,
      members_only: row.membersOnly,
      hide_for_gulis: row.hideForGulis,
      published: row.publishedAt !== null,
      published_at: toIsoOrNull(row.publishedAt),
      photo_count: await countWhere(db, galleryPhotos, galleryPhotos.albumId, row.id),
    }),
  }),

  publications_collection_list: createTableListHandler({
    table: publicationCollections,
    select: PUB_COLLECTION_SELECT,
    searchCols: [
      publicationCollections.titleSv,
      publicationCollections.titleEn,
      publicationCollections.slug,
    ],
    orderBy: [asc(publicationCollections.sortOrder), asc(publicationCollections.id)],
    mapRow: serializePublicationCollectionForAgent,
  }),

  publications_collection_get: createTableGetHandler({
    table: publicationCollections,
    select: PUB_COLLECTION_SELECT,
    idCol: publicationCollections.id,
    secondary: { col: publicationCollections.slug },
    missingMessage: "Missing publication collection id or slug",
    notFoundMessage: "Publication collection not found",
    serialize: async (row, { db }) => ({
      ...serializePublicationCollectionForAgent(row),
      issue_count: await countWhere(db, publications, publications.collectionId, row.id),
    }),
  }),

  publications_issue_list: createTableListHandler({
    table: publications,
    select: {
      id: publications.id,
      collectionId: publications.collectionId,
      slug: publications.slug,
      titleSv: publications.titleSv,
      titleEn: publications.titleEn,
      isPublic: publications.isPublic,
      requiresLogin: publications.requiresLogin,
      publishedAt: publications.publishedAt,
    },
    extraWhere: ({ args }) => {
      const id = strArg(args, "collection_id");
      return id ? eq(publications.collectionId, id) : undefined;
    },
    searchCols: [publications.titleSv, publications.titleEn, publications.slug],
    orderBy: [desc(publications.publishedAt), asc(publications.id)],
    mapRow: (row) => ({
      id: row.id,
      collection_id: row.collectionId,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      is_public: row.isPublic,
      requires_login: row.requiresLogin,
      published_at: row.publishedAt.toISOString(),
    }),
  }),

  archive_collection_list: createTableListHandler({
    table: archiveCollections,
    select: ARCHIVE_COLLECTION_SELECT,
    searchCols: [archiveCollections.titleSv, archiveCollections.titleEn, archiveCollections.slug],
    orderBy: [desc(archiveCollections.publishedAt), asc(archiveCollections.id)],
    mapRow: serializeArchiveCollection,
  }),

  archive_collection_get: createTableGetHandler({
    table: archiveCollections,
    select: { ...ARCHIVE_COLLECTION_SELECT, createdAt: archiveCollections.createdAt },
    idCol: archiveCollections.id,
    secondary: { col: archiveCollections.slug },
    missingMessage: "Missing archive collection id or slug",
    notFoundMessage: "Archive collection not found",
    serialize: async (row, { db }) => ({
      ...serializeArchiveCollection(row),
      created_at: row.createdAt.toISOString(),
      document_count: await countWhere(db, archiveDocuments, archiveDocuments.collectionId, row.id),
    }),
  }),

  archive_document_list: createTableListHandler({
    table: archiveDocuments,
    select: {
      id: archiveDocuments.id,
      collectionId: archiveDocuments.collectionId,
      title: archiveDocuments.title,
      isPublicFile: archiveDocuments.isPublicFile,
      createdAt: archiveDocuments.createdAt,
    },
    extraWhere: ({ args }) => {
      const id = strArg(args, "collection_id");
      return id ? eq(archiveDocuments.collectionId, id) : undefined;
    },
    searchCols: [archiveDocuments.title],
    orderBy: [desc(archiveDocuments.createdAt), asc(archiveDocuments.id)],
    mapRow: (row) => ({
      id: row.id,
      collection_id: row.collectionId,
      title: row.title,
      is_public_file: row.isPublicFile,
      created_at: row.createdAt.toISOString(),
    }),
  }),

  exambank_archive_list: createTableListHandler({
    table: examArchives,
    select: EXAM_ARCHIVE_SELECT,
    searchCols: [examArchives.title, examArchives.slug, examArchives.courseCode],
    orderBy: [asc(examArchives.title), asc(examArchives.id)],
    mapRow: serializeExamArchive,
  }),

  exambank_archive_get: createTableGetHandler({
    table: examArchives,
    select: { ...EXAM_ARCHIVE_SELECT, createdAt: examArchives.createdAt },
    idCol: examArchives.id,
    secondary: { col: examArchives.slug },
    missingMessage: "Missing exam archive id or slug",
    notFoundMessage: "Exam archive not found",
    serialize: async (row, { db }) => ({
      ...serializeExamArchive(row),
      created_at: row.createdAt.toISOString(),
      file_count: await countWhere(db, examFiles, examFiles.archiveId, row.id),
    }),
  }),

  exambank_file_list: createTableListHandler({
    table: examFiles,
    select: {
      id: examFiles.id,
      archiveId: examFiles.archiveId,
      title: examFiles.title,
      createdAt: examFiles.createdAt,
    },
    extraWhere: ({ args }) => {
      const id = strArg(args, "archive_id");
      return id ? eq(examFiles.archiveId, id) : undefined;
    },
    searchCols: [examFiles.title],
    orderBy: [desc(examFiles.createdAt), asc(examFiles.id)],
    mapRow: (row) => ({
      id: row.id,
      archive_id: row.archiveId,
      title: row.title,
      created_at: row.createdAt.toISOString(),
    }),
  }),
};
