import { resolveAssociationConfig } from "@associations/index";
import { hashPassword, makeSignature } from "better-auth/crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicationsApiRoutes } from "@/api/routes/publications";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import {
  getArchiveCollectionAdmin,
  getArchiveCollectionBySlug,
  listArchiveCollectionsAdminPage,
  listArchiveDocuments,
  listArchiveDocumentsAdminPage,
} from "@/features/archive/service";
import { eventAttendees, eventRegistrationFields, events } from "@/features/events/schema";
import {
  listAdminEventsPage,
  reorderEventRegistrationFields,
} from "@/features/events/services/administration";
import {
  getPublishedEventBySlug,
  listPublishedEvents,
} from "@/features/events/services/publication";
import { examArchives, examBankSettings, examFiles } from "@/features/exambank/schema";
import {
  getExamArchiveBySlug,
  getExamArchiveUploadContext,
  listExamArchives,
  listExamArchivesAdminPage,
  listExamFilesAdminPage,
} from "@/features/exambank/service";
import { functionaryRoles } from "@/features/functionaries/schema";
import { addOwnFunctionary, deleteOwnFunctionary } from "@/features/functionaries/services/public";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import {
  createPublicGalleryAlbum,
  getGalleryAlbumAccessBySlug,
} from "@/features/gallery/services/public";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { navigationItems, newsCategories, newsPosts, staticPages } from "@/features/pages/schema";
import {
  listNavigationAdminPage,
  loadPublicShellData,
  reorderNavigationItems,
} from "@/features/pages/services/navigation";
import {
  publicationCollectionAllowedTypes,
  publicationCollections,
  publications,
} from "@/features/publications/schema";
import {
  getPublicationCollectionDetail,
  publicationCookieNameForSlug,
  resolvePublicationIssueFileAccessForRequest,
} from "@/features/publications/services/public";
import { createAuth } from "@/platform/auth";
import { account, session, user } from "@/platform/auth/schema";
import { resolveBetterAuthSessionCookieName } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { signAccessGrantToken } from "@/platform/security/grants";
import { buildAssociationSitemapXml } from "@/platform/seo/crawl";
import { testEnv } from "./setup";

const SECRET = "public-reads-fast-path-secret-32-bytes";
const ORIGINAL_FETCH = globalThis.fetch;

function makeEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...(testEnv as unknown as PlatformEnv),
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://date.example.org",
    PUBLIC_SITE_URL: "https://date.example.org",
    SIGNING_SECRET: "public-reads-fast-path-signing-secret",
    ...overrides,
  };
}

interface D1CallMetrics {
  batchCalls: number;
  batchSizes: number[];
  standaloneCalls: number;
}

function createCountingD1Env(baseEnv: PlatformEnv): {
  env: PlatformEnv;
  metrics: D1CallMetrics;
  reset: () => void;
} {
  const baseDb = baseEnv.DB;
  const rawStatements = new WeakMap<object, D1PreparedStatement>();
  const metrics: D1CallMetrics = {
    batchCalls: 0,
    batchSizes: [],
    standaloneCalls: 0,
  };

  const wrapStatement = (raw: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...values: unknown[]) => wrapStatement(target.bind(...values));
        }
        if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            metrics.standaloneCalls += 1;
            const fn = Reflect.get(target, prop, target) as (...fnArgs: unknown[]) => unknown;
            return fn.apply(target, args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    rawStatements.set(proxy, raw);
    return proxy;
  };

  const wrappedDb = new Proxy(baseDb, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (query: string) => wrapStatement(target.prepare(query));
      }
      if (prop === "batch") {
        return <T = unknown>(statements: D1PreparedStatement[]) => {
          metrics.batchCalls += 1;
          metrics.batchSizes.push(statements.length);
          const unwrapped = statements.map((stmt) => rawStatements.get(stmt) ?? stmt);
          return target.batch<T>(unwrapped);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return {
    env: { ...baseEnv, DB: wrappedDb },
    metrics,
    reset() {
      metrics.batchCalls = 0;
      metrics.batchSizes = [];
      metrics.standaloneCalls = 0;
    },
  };
}

async function buildSignedCookieHeader(env: PlatformEnv, token: string): Promise<Headers> {
  const cookieName = resolveBetterAuthSessionCookieName(env);
  const sig = await makeSignature(token, SECRET);
  return new Headers({ cookie: `${cookieName}=${encodeURIComponent(`${token}.${sig}`)}` });
}

function makeActor(overrides: Partial<AuthActor> = {}): AuthActor {
  return {
    id: `actor_${crypto.randomUUID().slice(0, 8)}`,
    isActive: true,
    isSuperuser: false,
    staffGroups: [],
    permissionProfile: "ordinary",
    hasActiveSubscription: true,
    archiveAccessEligible: true,
    twoFactorVerified: false,
    ...overrides,
  };
}

describe("Public reads fast paths, PDF streaming auth, and single-batch pagination", () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    vi.restoreAllMocks();
  });

  it("authorizes publication file streaming in 1 D1 batch across all access modes and signed Better Auth cookies", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const past = new Date(now.getTime() - 60_000);
    const runId = crypto.randomUUID().slice(0, 8);

    const ordinaryMtId = `prfp_mt_ord_${runId}`;
    const nonVotingMtId = `prfp_mt_nv_${runId}`;
    const freshmanMtId = `prfp_mt_fr_${runId}`;

    const ordinaryUserId = `prfp_u_ord_${runId}`;
    const nonVotingUserId = `prfp_u_nv_${runId}`;
    const freshmanUserId = `prfp_u_fr_${runId}`;
    const inactiveUserId = `prfp_u_inact_${runId}`;

    const ordinaryEmail = `pub-ord-${runId}@example.org`;
    const ordinaryPassword = "PubFastPathPassword123!";
    const ordinaryPasswordHash = await hashPassword(ordinaryPassword);

    const nonVotingToken = `tok_nv_${runId}`;
    const freshmanToken = `tok_fr_${runId}`;
    const expiredToken = `tok_exp_${runId}`;
    const inactiveToken = `tok_inact_${runId}`;
    const collectionPwHash = "sha256:collection-secret-hash";

    const pubColSlug = `prfp-pub-${runId}`;
    const loginColSlug = `prfp-login-${runId}`;
    const mtColSlug = `prfp-mt-${runId}`;
    const pwColSlug = `prfp-pw-${runId}`;

    await db.batch([
      db.insert(membershipTypes).values([
        {
          id: ordinaryMtId,
          name: `Ordinary ${runId}`,
          permissionProfile: "ordinary",
          createdAt: now,
        },
        {
          id: nonVotingMtId,
          name: `Extra ${runId}`,
          permissionProfile: "non_voting",
          createdAt: now,
        },
        { id: freshmanMtId, name: `Gulis ${runId}`, permissionProfile: "freshman", createdAt: now },
      ]),
      db.insert(user).values([
        {
          id: ordinaryUserId,
          name: "Ordinary Reader",
          email: ordinaryEmail,
          emailVerified: true,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: nonVotingUserId,
          name: "NonVoting Reader",
          email: `pub-nv-${runId}@example.org`,
          emailVerified: true,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: freshmanUserId,
          name: "Freshman Reader",
          email: `pub-fr-${runId}@example.org`,
          emailVerified: true,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: inactiveUserId,
          name: "Inactive Reader",
          email: `pub-inact-${runId}@example.org`,
          emailVerified: true,
          isActive: false,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(account).values({
        id: `prfp_acc_${runId}`,
        accountId: ordinaryUserId,
        providerId: "credential",
        userId: ordinaryUserId,
        password: ordinaryPasswordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(memberProfiles).values([
        {
          userId: ordinaryUserId,
          firstName: "Ordinary",
          lastName: "Reader",
          membershipTypeId: ordinaryMtId,
          updatedAt: now,
        },
        {
          userId: nonVotingUserId,
          firstName: "Extra",
          lastName: "Reader",
          membershipTypeId: nonVotingMtId,
          updatedAt: now,
        },
        {
          userId: freshmanUserId,
          firstName: "Gulis",
          lastName: "Reader",
          membershipTypeId: freshmanMtId,
          updatedAt: now,
        },
        {
          userId: inactiveUserId,
          firstName: "Inactive",
          lastName: "Reader",
          membershipTypeId: ordinaryMtId,
          updatedAt: now,
        },
      ]),
      db.insert(session).values([
        {
          id: `prfp_s_nv_${runId}`,
          token: nonVotingToken,
          userId: nonVotingUserId,
          expiresAt: new Date(now.getTime() + 86_400_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `prfp_s_fr_${runId}`,
          token: freshmanToken,
          userId: freshmanUserId,
          expiresAt: new Date(now.getTime() + 86_400_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `prfp_s_exp_${runId}`,
          token: expiredToken,
          userId: ordinaryUserId,
          expiresAt: new Date(now.getTime() - 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `prfp_s_inact_${runId}`,
          token: inactiveToken,
          userId: inactiveUserId,
          expiresAt: new Date(now.getTime() + 86_400_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(publicationCollections).values([
        {
          id: `prfp_c_pub_${runId}`,
          slug: pubColSlug,
          titleSv: "Public Journal",
          accessMode: "public",
          isActive: true,
          sortOrder: 1,
          createdAt: past,
        },
        {
          id: `prfp_c_login_${runId}`,
          slug: loginColSlug,
          titleSv: "Member Journal",
          accessMode: "login",
          isActive: true,
          sortOrder: 2,
          createdAt: past,
        },
        {
          id: `prfp_c_mt_${runId}`,
          slug: mtColSlug,
          titleSv: "Ordinary Journal",
          accessMode: "membership_types",
          isActive: true,
          sortOrder: 3,
          createdAt: past,
        },
        {
          id: `prfp_c_pw_${runId}`,
          slug: pwColSlug,
          titleSv: "Password Journal",
          accessMode: "password",
          passwordHash: collectionPwHash,
          isActive: true,
          sortOrder: 4,
          createdAt: past,
        },
      ]),
      db.insert(publicationCollectionAllowedTypes).values({
        id: `prfp_allow_${runId}`,
        collectionId: `prfp_c_mt_${runId}`,
        membershipTypeId: ordinaryMtId,
      }),
      db.insert(publications).values([
        {
          id: `prfp_i_pub_${runId}`,
          collectionId: `prfp_c_pub_${runId}`,
          slug: `issue-open-${runId}`,
          titleSv: "Open Issue",
          storageKey: `publications/open-${runId}.pdf`,
          isPublic: true,
          requiresLogin: false,
          publishedAt: past,
          createdAt: past,
        },
        {
          id: `prfp_i_reqlogin_${runId}`,
          collectionId: `prfp_c_pub_${runId}`,
          slug: `issue-member-${runId}`,
          titleSv: "Member Issue",
          storageKey: `publications/member-${runId}.pdf`,
          isPublic: true,
          requiresLogin: true,
          publishedAt: past,
          createdAt: past,
        },
        {
          id: `prfp_i_login_${runId}`,
          collectionId: `prfp_c_login_${runId}`,
          slug: `issue-login-${runId}`,
          titleSv: "Login Issue",
          storageKey: `publications/login-${runId}.pdf`,
          isPublic: true,
          requiresLogin: false,
          publishedAt: past,
          createdAt: past,
        },
        {
          id: `prfp_i_mt_${runId}`,
          collectionId: `prfp_c_mt_${runId}`,
          slug: `issue-mt-${runId}`,
          titleSv: "MT Issue",
          storageKey: `publications/mt-${runId}.pdf`,
          isPublic: true,
          requiresLogin: false,
          publishedAt: past,
          createdAt: past,
        },
        {
          id: `prfp_i_pw_${runId}`,
          collectionId: `prfp_c_pw_${runId}`,
          slug: `issue-pw-${runId}`,
          titleSv: "PW Issue",
          storageKey: `publications/pw-${runId}.pdf`,
          isPublic: true,
          requiresLogin: false,
          publishedAt: past,
          createdAt: past,
        },
      ]),
    ]);

    // Real Better Auth signInEmail Set-Cookie
    const auth = createAuth(env);
    const signInResponse = await auth.api.signInEmail({
      body: { email: ordinaryEmail, password: ordinaryPassword },
      asResponse: true,
    });
    expect(signInResponse.ok).toBe(true);
    const liveCookiePair = (signInResponse.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const ordinaryHeaders = new Headers({ cookie: liveCookiePair });
    const nonVotingHeaders = await buildSignedCookieHeader(env, nonVotingToken);
    const freshmanHeaders = await buildSignedCookieHeader(env, freshmanToken);
    const expiredHeaders = await buildSignedCookieHeader(env, expiredToken);
    const inactiveHeaders = await buildSignedCookieHeader(env, inactiveToken);

    const counted = createCountingD1Env(env);

    const openSlug = `issue-open-${runId}`;
    const memberSlug = `issue-member-${runId}`;
    const loginIssueSlug = `issue-login-${runId}`;
    const mtIssueSlug = `issue-mt-${runId}`;
    const pwIssueSlug = `issue-pw-${runId}`;

    // 1. Public collection + open issue (anonymous)
    const openRes = await resolvePublicationIssueFileAccessForRequest(
      counted.env,
      new Headers(),
      pubColSlug,
      openSlug,
    );
    expect(openRes).toEqual({
      status: "ok",
      storageKey: `publications/open-${runId}.pdf`,
      redirectUrl: null,
      issueSlug: openSlug,
      isRestricted: false,
    });
    expect(counted.metrics).toEqual({ batchCalls: 1, batchSizes: [3], standaloneCalls: 0 });

    // 2. Public collection + requiresLogin issue (anonymous vs signed-in)
    counted.reset();
    const reqLoginAnon = await resolvePublicationIssueFileAccessForRequest(
      counted.env,
      new Headers(),
      pubColSlug,
      memberSlug,
    );
    expect(reqLoginAnon).toEqual({ status: "login_required" });
    expect(counted.metrics).toEqual({ batchCalls: 1, batchSizes: [3], standaloneCalls: 0 });

    counted.reset();
    const reqLoginAuthed = await resolvePublicationIssueFileAccessForRequest(
      counted.env,
      ordinaryHeaders,
      pubColSlug,
      memberSlug,
    );
    expect(reqLoginAuthed).toEqual({
      status: "ok",
      storageKey: `publications/member-${runId}.pdf`,
      redirectUrl: null,
      issueSlug: memberSlug,
      isRestricted: true,
    });
    expect(counted.metrics).toEqual({ batchCalls: 1, batchSizes: [4], standaloneCalls: 0 });

    // 3. Login collection (anonymous, expired, inactive, active)
    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        expiredHeaders,
        loginColSlug,
        loginIssueSlug,
      ),
    ).toEqual({ status: "login_required" });
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        inactiveHeaders,
        loginColSlug,
        loginIssueSlug,
      ),
    ).toEqual({ status: "login_required" });
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        ordinaryHeaders,
        loginColSlug,
        loginIssueSlug,
      ),
    ).toMatchObject({ status: "ok", isRestricted: true });
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 4. Membership-types collection (anonymous -> login_required, ordinary -> ok, non_voting widened -> ok, freshman -> not_found)
    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        new Headers(),
        mtColSlug,
        mtIssueSlug,
      ),
    ).toEqual({ status: "login_required" });
    expect(counted.metrics.batchCalls).toBe(1);

    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        ordinaryHeaders,
        mtColSlug,
        mtIssueSlug,
      ),
    ).toMatchObject({ status: "ok", isRestricted: true });
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        nonVotingHeaders,
        mtColSlug,
        mtIssueSlug,
      ),
    ).toMatchObject({ status: "ok", isRestricted: true });
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        freshmanHeaders,
        mtColSlug,
        mtIssueSlug,
      ),
    ).toEqual({ status: "not_found" });
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 5. Password collection (missing vs valid hash)
    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        new Headers(),
        pwColSlug,
        pwIssueSlug,
        null,
      ),
    ).toEqual({ status: "password_required" });
    expect(counted.metrics.batchCalls).toBe(1);

    counted.reset();
    expect(
      await resolvePublicationIssueFileAccessForRequest(
        counted.env,
        new Headers(),
        pwColSlug,
        pwIssueSlug,
        collectionPwHash,
      ),
    ).toMatchObject({ status: "ok", isRestricted: true });
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 6. getPublicationCollectionDetail also runs in 1 D1 batch
    counted.reset();
    const detailRes = await getPublicationCollectionDetail(
      counted.env,
      mtColSlug,
      makeActor({ id: ordinaryUserId, permissionProfile: "ordinary" }),
    );
    expect(detailRes.status).toBe("ok");
    expect(detailRes.items).toHaveLength(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 7. End-to-end HTTP Range 206 streaming through publicationsApiRoutes uses 1 D1 batch
    const pwGrant = await signAccessGrantToken(env, {
      scope: "publication",
      resource: pwColSlug,
      passwordHash: collectionPwHash,
      ttlSeconds: 3600,
    });
    const fakePdfChunk = new TextEncoder().encode("%PDF-1.7\n%");
    globalThis.fetch = vi.fn(async () => {
      return new Response(fakePdfChunk, {
        status: 206,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(fakePdfChunk.byteLength),
          "Content-Range": `bytes 0-${fakePdfChunk.byteLength - 1}/1024`,
        },
      });
    }) as typeof fetch;

    counted.reset();
    const rangeEnv: PlatformEnv = {
      ...counted.env,
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_REGION: "eu-central-003",
      B2_PUBLIC_BUCKET: "date-public",
      B2_PRIVATE_BUCKET: "date-private",
      B2_PUBLIC_PREFIX: "date/public",
      B2_PRIVATE_PREFIX: "date/media",
      B2_ACCESS_KEY_ID: "test-key",
      B2_SECRET_ACCESS_KEY: "test-secret",
    };
    const httpRes = await publicationsApiRoutes.fetch(
      new Request(`https://date.example.org/${pwColSlug}/${pwIssueSlug}/file`, {
        method: "GET",
        headers: {
          Range: "bytes=0-9",
          Cookie: `${publicationCookieNameForSlug(pwColSlug)}=${pwGrant}`,
        },
      }),
      rangeEnv,
    );
    expect(httpRes.status).toBe(206);
    expect(httpRes.headers.get("content-range")).toBe("bytes 0-9/1024");
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);
  });

  it("executes gallery album detail, archive reads, exambank reads, and sitemap in 1 D1 batch each", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const past = new Date(now.getTime() - 60_000);
    const runId = crypto.randomUUID().slice(0, 8);
    const memberActor = makeActor({ permissionProfile: "ordinary" });

    const albumId = `prfp_gal_${runId}`;
    const albumSlug = `prfp-album-${runId}`;
    const archiveColId = `prfp_arc_${runId}`;
    const archiveSlug = `prfp-archive-${runId}`;
    const examId = `prfp_exam_${runId}`;
    const examSlug = `prfp-exam-${runId}`;

    await db.batch([
      db.insert(galleryAlbums).values({
        id: albumId,
        slug: albumSlug,
        titleSv: "Fast Path Album",
        year: 2026,
        membersOnly: false,
        hideForGulis: false,
        publishedAt: past,
        createdAt: past,
      }),
      db.insert(galleryPhotos).values([
        {
          id: `prfp_gp1_${runId}`,
          albumId,
          storageKey: `gallery/p1-${runId}.jpg`,
          sortOrder: 0,
          createdAt: past,
        },
        {
          id: `prfp_gp2_${runId}`,
          albumId,
          storageKey: `gallery/p2-${runId}.jpg`,
          sortOrder: 1,
          createdAt: past,
        },
      ]),
      db.insert(archiveCollections).values({
        id: archiveColId,
        slug: archiveSlug,
        titleSv: "Fast Path Archive",
        collectionType: "documents",
        hideForGulis: false,
        publishedAt: past,
        createdAt: past,
      }),
      db.insert(archiveDocuments).values({
        id: `prfp_adoc_${runId}`,
        collectionId: archiveColId,
        title: `Protocol ${runId}`,
        storageKey: `archive/doc-${runId}.pdf`,
        isPublicFile: false,
        createdAt: past,
      }),
      db
        .insert(examBankSettings)
        .values({
          id: "legacy-settings",
          requireSignIn: true,
          passwordHash: null,
          updatedAt: now,
        })
        .onConflictDoNothing(),
      db.insert(examArchives).values({
        id: examId,
        slug: examSlug,
        title: `Algorithms ${runId}`,
        courseCode: "CS101",
        hideForGulis: false,
        publishedAt: past,
        createdAt: past,
      }),
      db.insert(examFiles).values({
        id: `prfp_ef_${runId}`,
        archiveId: examId,
        title: "Exam 2026",
        storageKey: `exambank/exam-${runId}.pdf`,
        createdAt: past,
      }),
      db.insert(staticPages).values({
        id: `prfp_sp_${runId}`,
        slug: `prfp-page-${runId}`,
        titleSv: "Fast Path Page",
        bodySv: "<p>hello</p>",
        published: true,
        membersOnly: false,
        updatedAt: past,
      }),
      db.insert(newsPosts).values({
        id: `prfp_np_${runId}`,
        slug: `prfp-news-${runId}`,
        titleSv: "Fast Path News",
        bodySv: "<p>news</p>",
        publishedAt: past,
        createdAt: past,
        updatedAt: past,
      }),
    ]);

    const counted = createCountingD1Env(env);

    // 1. Gallery album access (1 batch, 0 standalone)
    const albumRes = await getGalleryAlbumAccessBySlug(counted.env, albumSlug, null, 1);
    expect(albumRes.status).toBe("ok");
    if (albumRes.status === "ok") {
      expect(albumRes.photos).toHaveLength(2);
      expect(albumRes.totalCount).toBe(2);
    }
    expect(counted.metrics).toEqual({ batchCalls: 1, batchSizes: [3], standaloneCalls: 0 });

    // 2. Archive listArchiveDocuments + getArchiveCollectionBySlug + admin pages (1 batch each)
    counted.reset();
    const docsRes = await listArchiveDocuments(counted.env, memberActor, {
      collection: archiveSlug,
      page: 1,
    });
    expect(docsRes?.documents).toHaveLength(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const colDetail = await getArchiveCollectionBySlug(counted.env, archiveSlug, memberActor);
    expect(colDetail?.documents).toHaveLength(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const adminArcCols = await listArchiveCollectionsAdminPage(counted.env, { query: archiveSlug });
    expect(adminArcCols.items[0]?.documentCount).toBe(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const adminArcDetail = await getArchiveCollectionAdmin(counted.env, archiveColId);
    expect(adminArcDetail?.documentCount).toBe(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const adminArcDocs = await listArchiveDocumentsAdminPage(counted.env, archiveColId);
    expect(adminArcDocs.items).toHaveLength(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 3. ExamBank reads & admin pages (1 batch each)
    counted.reset();
    const examDetail = await getExamArchiveBySlug(counted.env, examSlug, memberActor);
    expect(examDetail.access.allowed).toBe(true);
    expect(examDetail.archive?.id).toBe(examId);
    expect(examDetail.files).toHaveLength(1);
    expect(counted.metrics).toEqual({ batchCalls: 1, batchSizes: [3], standaloneCalls: 0 });

    counted.reset();
    const examList = await listExamArchives(counted.env, memberActor);
    expect(examList.archives.some((a) => a.id === examId)).toBe(true);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const examUpload = await getExamArchiveUploadContext(counted.env, examSlug, memberActor);
    expect(examUpload.archive?.id).toBe(examId);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const examAdminPage = await listExamArchivesAdminPage(counted.env, { query: examSlug });
    expect(examAdminPage.items[0]?.fileCount).toBe(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const examFilesAdmin = await listExamFilesAdminPage(counted.env, examId);
    expect(examFilesAdmin.items).toHaveLength(1);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 4. Sitemap XML (1 batch across all enabled features)
    counted.reset();
    const sitemap = await buildAssociationSitemapXml(
      counted.env,
      resolveAssociationConfig("date"),
      "https://datateknologerna.org",
    );
    expect(sitemap).toContain(`/pages/prfp-page-${runId}`);
    expect(sitemap).toContain(`/news/prfp-news-${runId}`);
    expect(sitemap).toContain(`/gallery/${albumSlug}`);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);
  });

  it("preserves listPublishedEvents, getPublishedEventBySlug, admin pagination, shell batching, reordering, and waitUntil purges", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const dayMs = 86_400_000;
    const runId = crypto.randomUUID().slice(0, 8);

    const parentEventId = `prfp_ev_parent_${runId}`;
    const childEventId = `prfp_ev_child_${runId}`;
    const pastEventId = `prfp_ev_past_${runId}`;
    const parentSlug = `prfp-parent-${runId}`;
    const childSlug = `prfp-child-${runId}`;
    const pastSlug = `prfp-past-${runId}`;
    const navParentId = `prfp_nav_p_${runId}`;
    const navChildId = `prfp_nav_c_${runId}`;
    const roleId = `prfp_role_${runId}`;
    const userId = `prfp_func_u_${runId}`;

    await db.batch([
      db.insert(events).values([
        {
          id: parentEventId,
          slug: parentSlug,
          titleSv: "Upcoming Parent Event",
          contentSv: "<p>Welcome to parent event</p>",
          eventDateStart: new Date(now.getTime() + 2 * dayMs),
          eventDateEnd: new Date(now.getTime() + 3 * dayMs),
          signUpEnabled: true,
          signUpMembersOnly: false,
          signUpOpenMembers: new Date(now.getTime() - dayMs),
          signUpOpenOthers: new Date(now.getTime() - dayMs),
          signUpDeadline: new Date(now.getTime() + dayMs),
          signUpMaxParticipants: 50,
          publishedAt: new Date(now.getTime() - 2 * dayMs),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: childEventId,
          slug: childSlug,
          titleSv: "Upcoming Child Event",
          contentSv: "<p>Child event body</p>",
          eventDateStart: new Date(now.getTime() + 2 * dayMs + 3_600_000),
          eventDateEnd: new Date(now.getTime() + 3 * dayMs),
          signUpEnabled: true,
          signUpMembersOnly: false,
          signUpOpenMembers: new Date(now.getTime() - dayMs),
          signUpOpenOthers: new Date(now.getTime() - dayMs),
          signUpDeadline: new Date(now.getTime() + dayMs),
          signUpMaxParticipants: 20,
          parentEventId,
          publishedAt: new Date(now.getTime() - 2 * dayMs),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: pastEventId,
          slug: pastSlug,
          titleSv: "Old Past Event",
          contentSv: "<p>Old event</p>",
          eventDateStart: new Date(now.getTime() - 30 * dayMs),
          eventDateEnd: new Date(now.getTime() - 29 * dayMs),
          signUpEnabled: false,
          signUpMembersOnly: false,
          signUpMaxParticipants: 0,
          publishedAt: new Date(now.getTime() - 35 * dayMs),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(eventRegistrationFields).values([
        {
          id: `prfp_f1_${runId}`,
          eventId: parentEventId,
          name: "diet",
          labelSv: "Specialkost",
          fieldType: "text",
          required: false,
          publicInfo: true,
          choiceNumber: 10,
        },
        {
          id: `prfp_f2_${runId}`,
          eventId: parentEventId,
          name: "song",
          labelSv: "Snapsvisa",
          fieldType: "text",
          required: false,
          publicInfo: false,
          choiceNumber: 20,
        },
      ]),
      db.insert(eventAttendees).values([
        {
          id: `prfp_att1_${runId}`,
          eventId: parentEventId,
          email: `parent-${runId}@example.org`,
          firstName: "Ada",
          lastName: "Lovelace",
          anonymous: false,
          attendeeNr: 1,
          preferencesJson: JSON.stringify({ diet: "Vegan", song: "Helan" }),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `prfp_att2_${runId}`,
          eventId: parentEventId,
          originalEventId: childEventId,
          email: `child-${runId}@example.org`,
          firstName: "Grace",
          lastName: "Hopper",
          anonymous: false,
          attendeeNr: 2,
          preferencesJson: JSON.stringify({}),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(navigationItems).values([
        {
          id: navParentId,
          labelSv: `Nav Parent ${runId}`,
          href: "/events",
          sortOrder: 10,
          membersOnly: false,
        },
        {
          id: navChildId,
          parentKey: navParentId,
          labelSv: `Nav Child ${runId}`,
          href: "/news",
          sortOrder: 20,
          membersOnly: false,
        },
      ]),
      db
        .insert(newsCategories)
        .values({
          id: `prfp_aa_${runId}`,
          slug: `albins-angels-${runId}`,
          nameSv: "Albins Angels",
        })
        .onConflictDoNothing(),
      db.insert(user).values({
        id: userId,
        name: "Functionary Member",
        email: `func-${runId}@example.org`,
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(functionaryRoles).values({
        id: roleId,
        titleSv: `Role ${runId}`,
        isBoard: false,
        isTutor: false,
        isActive: true,
        sortOrder: 10,
      }),
    ]);

    const counted = createCountingD1Env(env);

    // 1. listPublishedEvents: 2 batches (events + attendee counts), 0 standalone calls
    const listRes = await listPublishedEvents(counted.env, 50);
    const parentSummary = listRes.find((e) => e.id === parentEventId);
    const childSummary = listRes.find((e) => e.id === childEventId);
    expect(parentSummary?.attendeeCount, "parentSummary.attendeeCount").toBe(2);
    expect(childSummary?.attendeeCount, "childSummary.attendeeCount").toBe(1);
    expect(counted.metrics.batchCalls, "listPublishedEvents.batchCalls").toBe(2);
    expect(counted.metrics.standaloneCalls, "listPublishedEvents.standaloneCalls").toBe(0);

    // 2. getPublishedEventBySlug: within 7-day grace period skips recentPast query (batch size 2)
    counted.reset();
    const detail = await getPublishedEventBySlug(counted.env, parentSlug, { now });
    expect(detail?.status).toBe("ok");
    if (detail?.status === "ok") {
      expect(detail.excludeIndexing).toBe(false);
      expect(detail.fields, "detail.fields").toHaveLength(2);
      expect(detail.attendeeCount, "detail.attendeeCount").toBe(2);
      expect(detail.attendees[0]?.publicPreferences).toEqual({ diet: "Vegan" });
    }
    expect(counted.metrics.batchCalls, "getPublishedEventBySlug.batchCalls").toBe(1);
    expect(counted.metrics.batchSizes, "getPublishedEventBySlug.batchSizes").toEqual([2]);

    // Past 7-day grace period includes recentPast query in the same batch (batch size 3)
    counted.reset();
    const pastDetail = await getPublishedEventBySlug(counted.env, pastSlug, { now });
    expect(pastDetail?.status).toBe("ok");
    expect(counted.metrics.batchCalls, "pastDetail.batchCalls").toBe(1);
    expect(counted.metrics.batchSizes, "pastDetail.batchSizes").toEqual([3]);

    // 3. Admin events page & navigation page: 1 batch each, no LEFT JOIN label collision
    counted.reset();
    const adminEvents = await listAdminEventsPage(counted.env, { query: parentSlug });
    expect(adminEvents.items[0]?.attendeeCount, "adminEvents.attendeeCount").toBe(2);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    counted.reset();
    const navPage = await listNavigationAdminPage(counted.env, { query: `Nav Child ${runId}` });
    expect(navPage.items[0]?.labelSv).toBe(`Nav Child ${runId}`);
    expect(navPage.items[0]?.parentLabelSv).toBe(`Nav Parent ${runId}`);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 4. loadPublicShellData batches nav + Albins Angels category in 1 batch
    counted.reset();
    const shell = await loadPublicShellData(counted.env, {
      includeAlbinsAngelsHref: true,
      fallbackPartnerHref: "/news",
    });
    expect(shell.navigationItems.some((item) => item.id === navParentId)).toBe(true);
    expect(shell.albinsAngelsHref).toMatch(/^\/news\?category=/);
    expect(counted.metrics.batchCalls).toBe(1);
    expect(counted.metrics.standaloneCalls).toBe(0);

    // 5. Reordering uses Set deduplication cleanly
    const reorderFieldsRes = await reorderEventRegistrationFields(env, parentEventId, [
      `prfp_f2_${runId}`,
      `prfp_f2_${runId}`,
      `prfp_f1_${runId}`,
    ]);
    expect(reorderFieldsRes).toEqual({ ok: true, count: 2 });

    const reorderNavRes = await reorderNavigationItems(env, navParentId, [navChildId, navChildId]);
    expect(reorderNavRes).toEqual({ ok: true, count: 1 });

    // 6. Gallery and functionaries cache purges accept waitUntil without blocking
    const scheduledPromises: Promise<unknown>[] = [];
    const waitUntil = (promise: Promise<unknown>) => {
      scheduledPromises.push(promise);
    };

    const galCreated = await createPublicGalleryAlbum(
      env,
      {
        title: `WaitUntil Album ${runId}`,
        year: 2026,
        storageKeys: [`gallery/wu-${runId}.jpg`],
      },
      { waitUntil },
    );
    expect(galCreated.ok).toBe(true);
    expect(scheduledPromises).toHaveLength(1);

    const addedFunc = await addOwnFunctionary(env, userId, { year: 2026, roleId }, { waitUntil });
    expect(addedFunc.ok).toBe(true);
    expect(scheduledPromises).toHaveLength(2);

    const assignmentRow = await env.DB.prepare(
      "SELECT id FROM functionary_assignments WHERE user_id = ? AND role_id = ? AND year = 2026 LIMIT 1",
    )
      .bind(userId, roleId)
      .first<{ id: string }>();
    expect(assignmentRow?.id).toBeTruthy();

    const deletedFunc = await deleteOwnFunctionary(env, userId, assignmentRow?.id ?? "", {
      waitUntil,
    });
    expect(deletedFunc.ok).toBe(true);
    expect(scheduledPromises).toHaveLength(3);

    await Promise.all(scheduledPromises);

    // 7. Sitemap falls back to independent queries when db.batch fails so one
    //    failing table does not erase every other feature's dynamic URLs.
    const partialFailDb = new Proxy(env.DB, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return async () => {
            throw new Error("Simulated missing optional table in batch");
          };
        }
        if (prop === "prepare") {
          return (query: string) => {
            if (query.includes("poll_questions")) {
              const badStmt = target.prepare("SELECT * FROM __nonexistent_sitemap_table");
              return badStmt;
            }
            return target.prepare(query);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const resilientSitemap = await buildAssociationSitemapXml(
      { ...env, DB: partialFailDb } as unknown as PlatformEnv,
      resolveAssociationConfig(env.ASSOCIATION_ID),
      "https://date.example.org",
    );
    expect(resilientSitemap).toContain(`/events/${parentSlug}`);
  });
});
