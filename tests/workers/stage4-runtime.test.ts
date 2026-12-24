import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import {
  addArchiveDocument,
  createArchiveCollection,
  getArchiveCollectionBySlug,
  listArchiveCollections,
  listArchiveDocuments,
} from "@/features/archive/service";
import {
  addExamFile,
  checkAndRecordExamBankPasswordAttempt,
  createExamArchiveFromTitle,
  getExamArchiveBySlug,
  getExamBankPolicy,
  listExamArchives,
  updateExamBankPolicy,
} from "@/features/exambank/service";
import {
  addGalleryPhoto,
  createGalleryAlbum,
  createPublicGalleryAlbum,
  getGalleryAlbumAccessBySlug,
  listGalleryAlbumsPage,
} from "@/features/gallery/service";
import { castPollVote, getPollDetail } from "@/features/polls/service";
import {
  deletePublicationCollectionAdmin,
  getPublicationCollectionDetail,
  listVisiblePublicationCollections,
} from "@/features/publications/service";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Stage 4 Workers runtime tests (gallery, exambank lockout, publications, polls, B2 presign)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("scopes archive search, counts and detail to visible documents", async () => {
    const member: AuthActor = {
      id: "archive-reader",
      isActive: true,
      isSuperuser: false,
      staffGroups: [],
      permissionProfile: "ordinary",
      hasActiveSubscription: true,
      archiveAccessEligible: true,
      twoFactorVerified: true,
    };
    const freshman: AuthActor = { ...member, permissionProfile: "freshman" };
    for (const slug of ["minutes", "hidden", "files"]) {
      const created = await createArchiveCollection(testEnv, {
        slug,
        titleSv: slug,
        collectionType: slug === "files" ? "public_files" : "documents",
        hideForGulis: slug === "hidden",
        publishImmediately: true,
      });
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error("archive collection create failed");
      const { id } = created;
      for (let n = 0; n < (slug === "minutes" ? 17 : 1); n++) {
        await addArchiveDocument(testEnv, {
          collectionId: id,
          title: n === 0 ? "100%" : String(n).padStart(2, "0"),
          storageKey: `${slug}/${n}`,
          isPublicFile: n === 16,
        });
      }
    }
    expect(await listArchiveDocuments(testEnv, null, {})).toBeNull();
    expect(await listArchiveCollections(testEnv, freshman)).toHaveLength(1);
    expect(await getArchiveCollectionBySlug(testEnv, "files", member)).toBeNull();
    expect(await getArchiveCollectionBySlug(testEnv, "hidden", freshman)).toBeNull();
    const page = await listArchiveDocuments(testEnv, freshman, { page: 99, sort: "title" });
    expect(page).toMatchObject({
      page: 2,
      pages: 2,
      documents: [{ title: "15", slug: "minutes" }],
    });
    const filtered = await listArchiveDocuments(testEnv, member, {
      collection: "minutes",
      title__contains: "%",
    });
    expect(filtered?.documents).toMatchObject([{ title: "100%" }]);
    expect(await listArchiveDocuments(testEnv, member, { title__contains: "%" })).toMatchObject({
      documents: [{ title: "100%" }, { title: "100%" }],
    });
  });

  it("rate-limits failed exam bank password attempts in KV (5 attempts -> lockout)", async () => {
    for (let i = 1; i <= 4; i++) {
      const res = await checkAndRecordExamBankPasswordAttempt(testEnv, "session-x", false);
      expect(res.locked).toBe(false);
      expect(res.attempts).toBe(i);
    }
    const fifth = await checkAndRecordExamBankPasswordAttempt(testEnv, "session-x", false);
    expect(fifth.locked).toBe(true);

    const reset = await checkAndRecordExamBankPasswordAttempt(testEnv, "session-x", true);
    expect(reset).toEqual({ locked: false, attempts: 0 });
  });

  it("creates and uploads public exam archives through the exam bank gate", async () => {
    const uploadEnv = {
      ...testEnv,
      B2_ACCESS_KEY_ID: "test-key-id",
      B2_SECRET_ACCESS_KEY: "test-secret-key",
    } as PlatformEnv;
    await updateExamBankPolicy(uploadEnv, { requireSignIn: false, password: null });

    const created = await createExamArchiveFromTitle(testEnv, "Inledande matematik 1");
    expect(created).toMatchObject({ ok: true, slug: "inledande-matematik-1" });
    if (!created.ok) return;
    const duplicate = await createExamArchiveFromTitle(testEnv, "Inledande matematik 1");
    expect(duplicate.ok && duplicate.slug).toBe("inledande-matematik-1-2");

    const listed = await listExamArchives(testEnv, null);
    expect(listed.access).toEqual({ allowed: true });
    expect(listed.archives.some((archive) => archive.slug === created.slug)).toBe(true);

    await addExamFile(testEnv, {
      archiveId: created.id,
      title: "Tenta 1",
      storageKey: `exambank/${created.slug}/tenta.pdf`,
    });
    const detail = await getExamArchiveBySlug(uploadEnv, created.slug, null);
    expect(detail.access).toEqual({ allowed: true });
    expect(detail.archive?.title).toBe("Inledande matematik 1");
    expect(detail.files).toHaveLength(1);
    expect(detail.files[0]?.downloadUrl).toContain("X-Amz-Signature=");

    const relativeKey = `exambank/${created.slug}/upload.pdf`;
    const presign = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "exambank",
          relativeKey,
          contentType: "application/pdf",
          sizeBytes: 4096,
        }),
      }),
      uploadEnv,
    );
    expect(presign.status).toBe(200);
    const signed = (await presign.json()) as { url: string; uploadToken: string };
    expect(signed.url).toContain("X-Amz-Signature=");

    const finalize = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadToken: signed.uploadToken }),
      }),
      uploadEnv,
    );
    expect(finalize.status).toBe(200);
    expect(await finalize.json()).toMatchObject({
      ok: true,
      scope: "exambank",
      storageKey: relativeKey,
      visibility: "private",
    });

    await updateExamBankPolicy(uploadEnv, { requireSignIn: true, password: null });
    const blocked = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "exambank",
          relativeKey: `exambank/${created.slug}/blocked.pdf`,
          contentType: "application/pdf",
          sizeBytes: 1024,
        }),
      }),
      uploadEnv,
    );
    expect(blocked.status).toBe(401);
    expect(await blocked.json()).toMatchObject({ code: "login_required" });
    expect((await getExamBankPolicy(testEnv)).requireSignIn).toBe(true);
  });

  it("rejects unauthenticated B2 presigned upload requests with 401", async () => {
    const res = await SELF.fetch("http://localhost/api/v1/uploads/presign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope: "gallery",
        relativeKey: "2026/sitz/photo.jpg",
        contentType: "image/jpeg",
      }),
    });
    expect(res.status).toBe(401);
  });

  it("paginates gallery photos, preserves redirect URLs, and supports public album uploads", async () => {
    const member: AuthActor = {
      id: "gallery-pager",
      isActive: true,
      isSuperuser: false,
      staffGroups: [],
      permissionProfile: "ordinary",
      hasActiveSubscription: true,
      archiveAccessEligible: true,
      twoFactorVerified: true,
    };
    const album = await createGalleryAlbum(testEnv, {
      slug: "paged-album",
      titleSv: "Paged Album",
      year: 2026,
      redirectUrl: "https://example.org/album",
      membersOnly: true,
      hideForGulis: false,
      publishImmediately: true,
    });
    expect(album.ok).toBe(true);
    if (!album.ok) throw new Error("gallery album create failed");
    for (let index = 0; index < 13; index++) {
      await addGalleryPhoto(testEnv, {
        albumId: album.id,
        storageKey: `gallery/2026/paged/${index}.jpg`,
        sortOrder: index,
      });
    }

    const firstPage = await getGalleryAlbumAccessBySlug(testEnv, "paged-album", member, 1);
    expect(firstPage.status).toBe("ok");
    if (firstPage.status !== "ok") return;
    expect(firstPage.totalCount).toBe(13);
    expect(firstPage.page).toBe(1);
    expect(firstPage.hasNext).toBe(true);
    expect(firstPage.photos).toHaveLength(12);

    const secondPage = await getGalleryAlbumAccessBySlug(testEnv, "paged-album", member, 2);
    expect(secondPage.status).toBe("ok");
    if (secondPage.status !== "ok") return;
    expect(secondPage.page).toBe(2);
    expect(secondPage.hasNext).toBe(false);
    expect(secondPage.photos).toHaveLength(1);

    const { albums } = await listGalleryAlbumsPage(testEnv, member, { pageSize: 100 });
    expect(albums.find((row) => row.slug === "paged-album")?.redirectUrl).toBe(
      "https://example.org/album",
    );

    const uploaded = await createPublicGalleryAlbum(testEnv, {
      title: "Uploaded Album",
      year: 2026,
      storageKeys: ["gallery/2026/uploaded/1.jpg", "gallery/2026/uploaded/2.jpg"],
    });
    expect(uploaded.ok).toBe(true);
    if (!uploaded.ok) return;
    expect(uploaded.slug).toBe("uploaded-album");
    const uploadedDetail = await getGalleryAlbumAccessBySlug(testEnv, uploaded.slug, member, 1);
    expect(uploadedDetail.status).toBe("ok");
    if (uploadedDetail.status === "ok") {
      expect(uploadedDetail.totalCount).toBe(2);
      expect(uploadedDetail.photos).toHaveLength(2);
    }
    expect(
      await createPublicGalleryAlbum(testEnv, {
        title: "Bad Keys",
        year: 2026,
        storageKeys: ["../secret.jpg"],
      }),
    ).toEqual({ ok: false, code: "invalid_photos" });

    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "gallery.album",
          pk: 7777,
          fields: {
            title: "Imported Redirect Album",
            pub_date: "2026-06-01T10:00:00Z",
            redirect_url: "https://example.org/imported-album",
          },
        },
      ],
      "date",
      1_760_000_000_000,
    );
    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));
    const imported = await testEnv.DB.prepare(
      "SELECT redirect_url FROM gallery_albums WHERE legacy_id = 7777",
    ).first<{ redirect_url: string | null }>();
    expect(imported?.redirect_url).toBe("https://example.org/imported-album");
  });

  it("imports Stage 4 Django fixtures into D1 and enforces gallery hideForGulis, publications, and atomic single-vote polls", async () => {
    const now = new Date();
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "members.member",
          pk: 700,
          fields: {
            username: "voter1",
            email: "voter1@abo.fi",
            first_name: "Voter",
            last_name: "One",
            is_active: true,
          },
        },
        {
          model: "gallery.album",
          pk: 10,
          fields: {
            title: "Secret Gulis Album",
            pub_date: "2026-09-01T10:00:00Z",
            hide_for_gulis: true,
          },
        },
        {
          model: "gallery.photo",
          pk: 11,
          fields: { album: 10, image: "2026/secret/pic1.jpg", order: 1 },
        },
        {
          model: "publications.publicationcollection",
          pk: 20,
          fields: {
            slug: "bladet",
            title_sv: "Bladet",
            description: "All issues",
            access_mode: "public",
            order: 1,
          },
        },
        {
          model: "publications.pdffile",
          pk: 21,
          fields: {
            collection: 20,
            slug: "bladet-1-2026",
            title_sv: "Bladet 1/2026",
            description: "Editor's notes",
            file: "publications/bladet-1.pdf",
            is_public: true,
            requires_login: false,
            date_published: "2026-05-01T10:00:00Z",
          },
        },
        {
          model: "polls.question",
          pk: 30,
          fields: {
            question_text_sv: "Bästa drycken?",
            voting_options: "ORDINARY_MEMBERS_ONLY",
            multiple_choices: false,
            show_results: true,
            end_vote: false,
            published_time: new Date(now.getTime() - 60_000).toISOString(),
          },
        },
        {
          model: "polls.choice",
          pk: 31,
          fields: { question: 30, choice_text_sv: "Kaffe", votes: 0, order: 1 },
        },
        {
          model: "polls.choice",
          pk: 32,
          fields: { question: 30, choice_text_sv: "Te", votes: 0, order: 2 },
        },
      ],
      "date",
    );

    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));

    const ordinaryActor: AuthActor = {
      id: "legacy_user_700",
      isActive: true,
      isSuperuser: false,
      staffGroups: [],
      permissionProfile: "ordinary",
      hasActiveSubscription: true,
      archiveAccessEligible: true,
      twoFactorVerified: true,
    };

    const gulisActor: AuthActor = { ...ordinaryActor, permissionProfile: "freshman" };

    // Gallery hideForGulis check
    expect(
      (await listGalleryAlbumsPage(testEnv, ordinaryActor, { pageSize: 100 })).albums.some(
        (a) => a.id === "legacy_album_10",
      ),
    ).toBe(true);
    expect(
      (await listGalleryAlbumsPage(testEnv, gulisActor, { pageSize: 100 })).albums.some(
        (a) => a.id === "legacy_album_10",
      ),
    ).toBe(false);

    // Publications check: public-safe projection + protected PDF URL (never raw B2 public URL or passwordHash)
    const pubDetail = await getPublicationCollectionDetail(testEnv, "bladet", null);
    expect(pubDetail.status).toBe("ok");
    expect(pubDetail.items).toHaveLength(1);
    expect(pubDetail.collection?.description).toBe("All issues");
    expect(pubDetail.items[0]?.description).toBe("Editor's notes");
    expect(pubDetail.items[0]?.pdfUrl).toBe("/api/v1/publications/bladet/bladet-1-2026/file");
    expect("passwordHash" in (pubDetail.collection ?? {})).toBe(false);
    expect("storageKey" in (pubDetail.items[0] ?? {})).toBe(false);

    // Polls atomic voting + duplicate vote block
    const firstVote = await castPollVote(
      testEnv,
      "legacy_poll_30",
      ["legacy_choice_31"],
      ordinaryActor,
    );
    expect(firstVote).toEqual({ ok: true });

    const secondVote = await castPollVote(
      testEnv,
      "legacy_poll_30",
      ["legacy_choice_32"],
      ordinaryActor,
    );
    expect(secondVote).toEqual({ ok: false, code: "already_voted" });

    const pollAfter = await getPollDetail(testEnv, "legacy_poll_30", ordinaryActor);
    expect(pollAfter?.totalVotes).toBe(1);
    expect(pollAfter?.hasVoted).toBe(true);
    expect("actorChoiceId" in (pollAfter ?? {})).toBe(false);

    const voteRow = await testEnv.DB.prepare(
      "SELECT choice_id FROM poll_votes WHERE question_id = ? AND user_id = ?",
    )
      .bind("legacy_poll_30", ordinaryActor.id)
      .first<{ choice_id: string | null }>();
    expect(voteRow).toEqual({ choice_id: null });
  });

  it("preserves all five Django publication visibility modes, hides inactive rows, protects non-empty collection deletes, and gates file downloads", async () => {
    const pwHash = "pbkdf2_sha256$10000$testpubsalt$0123456789abcdef";
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "members.membershiptype",
          pk: 801,
          fields: { name: "Ordinarie", permission_profile: 2 },
        },
        {
          model: "members.membershiptype",
          pk: 802,
          fields: { name: "Gulis", permission_profile: 1 },
        },
        {
          model: "members.member",
          pk: 810,
          fields: {
            username: "pub-ord",
            email: "pub-ord@example.test",
            is_active: true,
            membership_type: 801,
          },
        },
        {
          model: "members.member",
          pk: 811,
          fields: {
            username: "pub-gulis",
            email: "pub-gulis@example.test",
            is_active: true,
            membership_type: 802,
          },
        },
        {
          model: "publications.publicationcollection",
          pk: 820,
          fields: { slug: "vis-public", title: "Public", visibility: "public", is_active: true },
        },
        {
          model: "publications.publicationcollection",
          pk: 821,
          fields: { slug: "vis-login", title: "Login", visibility: "login", is_active: true },
        },
        {
          model: "publications.publicationcollection",
          pk: 822,
          fields: {
            slug: "vis-membership",
            title: "Membership",
            visibility: "membership",
            allowed_membership_types: [801],
            is_active: true,
          },
        },
        {
          model: "publications.publicationcollection",
          pk: 823,
          fields: {
            slug: "vis-password",
            description: "Members journal",
            title: "Password",
            visibility: "password",
            password_hash: pwHash,
            is_active: true,
          },
        },
        {
          model: "publications.publicationcollection",
          pk: 824,
          fields: {
            slug: "vis-inactive",
            title: "Inactive",
            visibility: "public",
            is_active: false,
          },
        },
        {
          model: "publications.publicationcollection",
          pk: 825,
          fields: { slug: "vis-hidden", title: "Hidden", visibility: "hidden", is_active: true },
        },
        {
          model: "publications.pdffile",
          pk: 830,
          fields: {
            collection: 820,
            slug: "vis-public-issue",
            title: "Public Issue",
            file: "publications/public.pdf",
            is_public: true,
            requires_login: false,
          },
        },
        {
          model: "publications.pdffile",
          pk: 831,
          fields: {
            collection: 821,
            slug: "vis-login-issue",
            title: "Login Issue",
            file: "publications/login.pdf",
            is_public: true,
            requires_login: false,
          },
        },
        {
          model: "publications.pdffile",
          pk: 832,
          fields: {
            collection: 822,
            slug: "vis-membership-issue",
            title: "Membership Issue",
            file: "publications/member.pdf",
            is_public: true,
            requires_login: false,
          },
        },
        {
          model: "publications.pdffile",
          pk: 833,
          fields: {
            collection: 823,
            slug: "vis-password-issue",
            title: "Password Issue",
            file: "publications/secret.pdf",
            is_public: true,
            requires_login: false,
          },
        },
        {
          model: "publications.pdffile",
          pk: 834,
          fields: {
            collection: 824,
            slug: "vis-inactive-issue",
            title: "Inactive Issue",
            file: "publications/inactive.pdf",
            is_public: true,
            requires_login: false,
          },
        },
      ],
      "date",
    );

    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));

    const ordActor: AuthActor = {
      id: "legacy_user_810",
      isActive: true,
      isSuperuser: false,
      staffGroups: [],
      permissionProfile: "ordinary",
      hasActiveSubscription: false,
      archiveAccessEligible: false,
      twoFactorVerified: false,
    };
    const gulisActor: AuthActor = {
      ...ordActor,
      id: "legacy_user_811",
      permissionProfile: "freshman",
    };

    // Anonymous index lists only public and password (never login, membership, hidden, inactive)
    const anonList = await listVisiblePublicationCollections(testEnv, null);
    const anonSlugs = anonList.map((c) => c.slug);
    expect(anonSlugs).toContain("vis-public");
    expect(anonSlugs).toContain("vis-password");
    expect(await getPublicationCollectionDetail(testEnv, "vis-password", null)).toMatchObject({
      status: "password_required",
      passwordTitle: { description: "Members journal" },
      items: [],
    });
    expect(anonSlugs).not.toContain("vis-login");
    expect(anonSlugs).not.toContain("vis-membership");
    expect(anonSlugs).not.toContain("vis-inactive");
    expect(anonSlugs).not.toContain("vis-hidden");
    for (const col of anonList) {
      expect("passwordHash" in col).toBe(false);
    }

    // Membership allowlist grants ordinary member, hides from freshman, prompts anonymous to sign in
    expect((await getPublicationCollectionDetail(testEnv, "vis-membership", null)).status).toBe(
      "login_required",
    );
    expect(
      (await getPublicationCollectionDetail(testEnv, "vis-membership", gulisActor)).status,
    ).toBe("not_found");
    const ordMemDetail = await getPublicationCollectionDetail(testEnv, "vis-membership", ordActor);
    expect(ordMemDetail.status).toBe("ok");
    expect(ordMemDetail.items).toHaveLength(1);
    expect("passwordHash" in (ordMemDetail.collection ?? {})).toBe(false);

    // Inactive and hidden collections return not_found even for authenticated members
    expect((await getPublicationCollectionDetail(testEnv, "vis-inactive", ordActor)).status).toBe(
      "not_found",
    );
    expect((await getPublicationCollectionDetail(testEnv, "vis-hidden", ordActor)).status).toBe(
      "not_found",
    );

    // Protected file route enforces access before storage lookup
    const loginFileRes = await SELF.fetch(
      "http://localhost/api/v1/publications/vis-login/vis-login-issue/file",
    );
    expect(loginFileRes.status).toBe(401);

    const pwFileRes = await SELF.fetch(
      "http://localhost/api/v1/publications/vis-password/vis-password-issue/file",
    );
    expect(pwFileRes.status).toBe(403);

    const inactiveFileRes = await SELF.fetch(
      "http://localhost/api/v1/publications/vis-inactive/vis-inactive-issue/file",
    );
    expect(inactiveFileRes.status).toBe(404);

    // Non-empty collection delete is protected (matching Django on_delete=PROTECT)
    const blockedDelete = await deletePublicationCollectionAdmin(testEnv, "legacy_pubcol_820");
    expect(blockedDelete).toEqual({ ok: false, code: "has_items" });
  });
});
