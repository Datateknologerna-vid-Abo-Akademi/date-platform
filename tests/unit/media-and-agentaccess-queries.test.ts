import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { parseSafeGalleryRedirectUrl } from "@/features/gallery/policy";
import { resolveMediaUrl } from "@/features/gallery/service";
import type { PlatformEnv } from "@/platform/env";

const ROOT = path.resolve(import.meta.dirname, "../..");

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

const mockEnv = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-public",
  B2_PRIVATE_BUCKET: "date-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/media",
  B2_PUBLIC_CUSTOM_DOMAIN: "media.example.org",
} as unknown as PlatformEnv;

describe("Bulk B2 deletes and gallery cover polish", () => {
  it("replaces duplicate hasB2Credentials and unbounded Promise.all B2 delete loops with shared storage helpers", () => {
    for (const file of [
      "src/features/archive/service.ts",
      "src/features/exambank/service.ts",
      "src/features/gallery/service.ts",
      "src/features/publications/service.ts",
    ]) {
      const source = readSource(file);
      expect(source, file).not.toMatch(/function hasB2Credentials\(/);
      expect(source, file).toContain("deleteMediaObjectsBestEffort");
      expect(source, file).not.toContain("deleteMediaObject(");
    }
  });

  it("rejects protocol-relative paths in resolveMediaUrl while allowing safe URLs and storage keys", async () => {
    expect(await resolveMediaUrl(mockEnv, null, false)).toBeNull();
    expect(await resolveMediaUrl(mockEnv, "//evil.example/payload.jpg", false)).toBeNull();
    expect(await resolveMediaUrl(mockEnv, "//evil.example/payload.jpg", true)).toBeNull();
    expect(await resolveMediaUrl(mockEnv, "/assets/local.jpg", false)).toBe("/assets/local.jpg");
    expect(await resolveMediaUrl(mockEnv, "https://cdn.example.org/a.jpg", false)).toBe(
      "https://cdn.example.org/a.jpg",
    );
    expect(await resolveMediaUrl(mockEnv, "http://cdn.example.org/a.jpg", false)).toBe(
      "http://cdn.example.org/a.jpg",
    );
    expect(await resolveMediaUrl(mockEnv, "gallery/2026/photo.jpg", false)).toBe(
      "https://media.example.org/date/public/gallery/2026/photo.jpg",
    );
  });

  it("validates gallery redirect URLs strictly to http:// and https://", () => {
    expect(parseSafeGalleryRedirectUrl("https://photos.example.org/album?id=1")).toBe(
      "https://photos.example.org/album?id=1",
    );
    expect(parseSafeGalleryRedirectUrl("http://photos.example.org/album")).toBe(
      "http://photos.example.org/album",
    );
    expect(parseSafeGalleryRedirectUrl("javascript:alert(1)")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("//evil.example/album")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("/gallery/other")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("")).toBeNull();
    expect(parseSafeGalleryRedirectUrl(null)).toBeNull();
  });

  it("makes setGalleryAlbumCover atomic and wires gallery detail thumbnails, redirects, and upload polish", () => {
    const galleryService = readSource("src/features/gallery/service.ts");
    const coverFnStart = galleryService.indexOf("export async function setGalleryAlbumCover");
    const coverFnEnd = galleryService.indexOf("export function slugifyGalleryTitle");
    const coverFnBody = galleryService.slice(coverFnStart, coverFnEnd);
    expect(coverFnBody).toContain("EXISTS (SELECT 1 FROM gallery_photos");
    expect(coverFnBody).toContain("returning({ id: galleryAlbums.id })");
    expect(coverFnBody).not.toContain(".from(galleryPhotos)");

    const galleryDetailRoute = readSource("src/routes/gallery/$slug.tsx");
    expect(galleryDetailRoute).toContain("parseSafeGalleryRedirectUrl(detail.album.redirectUrl)");
    expect(galleryDetailRoute).toContain("src={photo.thumbnailUrl}");
    expect(galleryDetailRoute).toContain("src={activePhoto.url}");

    const galleryUploadRoute = readSource("src/routes/gallery/upload.tsx");
    expect(galleryUploadRoute).not.toContain("err instanceof Error && err.message");
  });
});

describe("Media query bounds and bulk presigning", () => {
  it("removes dead getGalleryAlbumBySlug, pushes filters to SQL, batches counts/covers, and folds canUpload", () => {
    const galleryService = readSource("src/features/gallery/service.ts");
    expect(galleryService).not.toContain("getGalleryAlbumBySlug");
    expect(galleryService).toContain("env.DB.batch(batchStatements)");
    expect(galleryService).toContain("isNotNull(galleryAlbums.publishedAt)");
    expect(galleryService).toContain("lte(galleryAlbums.publishedAt, now)");
    expect(galleryService).toContain("eq(galleryAlbums.membersOnly, false)");
    expect(galleryService).toContain("eq(galleryAlbums.hideForGulis, false)");

    const galleryServerFns = readSource("src/features/gallery/server-fns.ts");
    expect(galleryServerFns).toContain("canUpload: actor ? canUploadGalleryAlbums");

    const galleryIndexRoute = readSource("src/routes/gallery/index.tsx");
    expect(galleryIndexRoute).not.toContain("getGalleryUploadAccessFn");
  });

  it("uses lightweight exam bank access and upload context server functions without duplicating policy listing", () => {
    const examServerFns = readSource("src/features/exambank/server-fns.ts");
    expect(examServerFns).not.toContain("async function listExamArchivesWithPolicy(");
    expect(examServerFns).toContain("export const getExamBankAccessFn");
    expect(examServerFns).toContain("export const getExamArchiveUploadContextFn");

    const archiveUploadRoute = readSource("src/routes/archive/exams/archive-upload.tsx");
    expect(archiveUploadRoute).toContain("getExamBankAccessFn");
    expect(archiveUploadRoute).not.toContain("getExamBankOverviewFn");

    const examUploadRoute = readSource("src/routes/archive/exams/upload.$slug.tsx");
    expect(examUploadRoute).toContain("getExamArchiveUploadContextFn");
    expect(examUploadRoute).not.toContain("getExamArchiveFn");
  });

  it("bounds media detail queries and skips unused publication membership and admin lookups", () => {
    const archiveService = readSource("src/features/archive/service.ts");
    expect(archiveService).toContain(".orderBy(desc(archiveDocuments.createdAt))\n    .limit(500)");

    const examService = readSource("src/features/exambank/service.ts");
    expect(examService).toContain(".orderBy(desc(examFiles.createdAt))\n    .limit(500)");

    const pubService = readSource("src/features/publications/service.ts");
    expect(pubService).toContain(".orderBy(desc(publications.publishedAt))\n    .limit(500)");
    expect(pubService.match(/needsMembershipLookup/g)?.length ?? 0).toBeGreaterThanOrEqual(6);

    const pubServerFns = readSource("src/features/publications/server-fns.ts");
    expect(pubServerFns).toContain("skipCollectionCheck: true");
    expect(pubServerFns).toContain("isPublicationIssueLoginRequired");
    expect(pubServerFns).not.toContain("resolvePublicationIssueFileAccess");

    const pubAdminRoute = readSource("src/routes/admin/publications.$collectionId.tsx");
    expect(pubAdminRoute).toContain("includeMembershipTypes: needsMembershipTypes");
  });
});

describe("Agent access and news API column projections", () => {
  it("projects explicit columns in MCP tools, caps user tokens, drops redundant OAuth lookups, and batches admin queries", () => {
    const agentService = readSource("src/features/agentaccess/service.ts");

    // No SELECT * in the 6 MCP list tools
    expect(agentService).not.toMatch(/\.select\(\)\s*\.from\(events\)/);
    expect(agentService).not.toMatch(/\.select\(\)\s*\.from\(newsPosts\)/);
    expect(agentService).not.toMatch(/\.select\(\)\s*\.from\(staticPages\)/);
    expect(agentService).not.toMatch(/\.select\(\)\s*\.from\(pollQuestions\)/);
    expect(agentService).not.toMatch(/\.select\(\)\s*\.from\(roomBookings\)/);
    expect(agentService).not.toMatch(/\.select\(\)\s*\.from\(ctfFlags\)/);

    // Deterministic orderBy on staticPages and ctfFlags
    expect(agentService).toContain(".orderBy(asc(staticPages.slug), asc(staticPages.id))");
    expect(agentService).toContain(".orderBy(asc(ctfFlags.slug), asc(ctfFlags.id))");

    // Token listing cap
    const listForUserStart = agentService.indexOf("export async function listAgentTokensForUser");
    const listForUserEnd = agentService.indexOf("export interface AgentHandleMappingRow");
    expect(agentService.slice(listForUserStart, listForUserEnd)).toContain(".limit(100)");

    // No redundant second agentOauthClients lookup in exchangeOauthAuthorizationCode
    const exchangeStart = agentService.indexOf(
      "export async function exchangeOauthAuthorizationCode",
    );
    const exchangeEnd = agentService.indexOf("export function listAvailableMcpTools");
    const exchangeBody = agentService.slice(exchangeStart, exchangeEnd);
    expect(exchangeBody.match(/agentOauthClients\.findFirst/g)).toHaveLength(1);

    // No redundant pre-insert SELECT in createOauthClientAdmin
    const createClientStart = agentService.indexOf("export async function createOauthClientAdmin");
    const createClientEnd = agentService.indexOf("export async function updateOauthClientAdmin");
    expect(agentService.slice(createClientStart, createClientEnd)).not.toContain(
      "getOauthClientByClientId",
    );

    // Raw JSON.parse for string arrays consolidated into parseJsonStringArray
    expect(agentService).not.toContain("JSON.parse(tokenRow.scopesJson)");
    expect(agentService).not.toContain("JSON.parse(client.redirectUrisJson)");
    expect(agentService).not.toContain("JSON.parse(client.allowedScopesJson)");

    // Conditional COUNT(*) without LEFT JOIN when query is empty
    expect(agentService).toContain(
      ": db.select({ total: count() }).from(agentAccessTokens).where(whereClause);",
    );
    expect(agentService).toContain(
      ": db.select({ total: count() }).from(agentAuditLogs).where(whereClause);",
    );
  });

  it("projects explicit public columns in /api/v1/news without exposing authorId or legacyId", () => {
    const newsApi = readSource("src/api/routes/news.ts");
    expect(newsApi).toContain("PUBLIC_NEWS_POST_COLUMNS");
    expect(newsApi).not.toContain("listPublishedNews");
    expect(newsApi).not.toContain("authorId");
    expect(newsApi).not.toContain("legacyId");
  });
});
