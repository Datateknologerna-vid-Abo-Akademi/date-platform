import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { klotterPosts } from "@/features/klotterplanket/schema";
import { getKlotterPostAdmin, listKlotterPostsAdminPage } from "@/features/klotterplanket/service";
import { luciaCandidates } from "@/features/lucia/schema";
import { getLuciaCandidateAdmin, listLuciaCandidatesAdminPage } from "@/features/lucia/service";
import {
  adBanners,
  instagramEmbeds,
  navigationItems,
  newsCategories,
  newsPosts,
  staticPages,
} from "@/features/pages/schema";
import {
  getAdBannerAdmin,
  getInstagramEmbedAdmin,
  getNavigationItemAdmin,
  getNewsCategoryAdmin,
  getNewsPostAdmin,
  getStaticPageAdmin,
  listAdBannersAdminPage,
  listInstagramEmbedsAdminPage,
  listNavigationAdminPage,
  listNewsAdminPage,
  listNewsCategoriesAdminPage,
  listRecentInstagramEmbeds,
  listStaticPageSummariesAdmin,
  listStaticPagesAdminPage,
  saveInstagramEmbed,
  upsertStaticPage,
} from "@/features/pages/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";
import { testEnv } from "./setup";

const now = Date.now();
const day = 86_400_000;

describe("Sponsor banner admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(adBanners).values([
      {
        id: "banner_alpha",
        name: "Alpha Sponsor",
        targetUrl: "https://alpha.example",
        imageUrl: "https://cdn.example/alpha.png",
        isActive: true,
        sortOrder: 1,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "banner_beta",
        name: "Beta Sponsor",
        targetUrl: "https://beta.example",
        imageUrl: "https://cdn.example/beta.png",
        isActive: false,
        sortOrder: 2,
        createdAt: new Date(now - 4 * day),
      },
      {
        id: "banner_gamma",
        name: "Gamma Partner",
        targetUrl: "https://gamma.example",
        imageUrl: "",
        isActive: true,
        sortOrder: 3,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "banner_delta",
        name: "Delta Partner",
        targetUrl: "https://delta.example",
        imageUrl: "",
        isActive: true,
        sortOrder: 0,
        createdAt: new Date(now - day),
      },
    ]);
  });

  it("pages, searches, and filters sponsor banners", async () => {
    const page = await listAdBannersAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["banner_delta", "banner_alpha"]);

    const secondPage = await listAdBannersAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["banner_beta", "banner_gamma"]);

    const byName = await listAdBannersAdminPage(testEnv, { query: "DELTA partner" });
    expect(byName.items.map((item) => item.id)).toEqual(["banner_delta"]);

    const byTarget = await listAdBannersAdminPage(testEnv, { query: "beta.example" });
    expect(byTarget.items.map((item) => item.id)).toEqual(["banner_beta"]);

    const active = await listAdBannersAdminPage(testEnv, { active: "active" });
    expect(active.items.map((item) => item.id)).toEqual([
      "banner_delta",
      "banner_alpha",
      "banner_gamma",
    ]);

    const hidden = await listAdBannersAdminPage(testEnv, { active: "hidden" });
    expect(hidden.items.map((item) => item.id)).toEqual(["banner_beta"]);

    const clamped = await listAdBannersAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const banner = await getAdBannerAdmin(testEnv, "banner_alpha");
    expect(banner?.name).toBe("Alpha Sponsor");
    expect(banner?.targetUrl).toBe("https://alpha.example");
    expect(await getAdBannerAdmin(testEnv, "missing-banner")).toBeNull();
  });
});

describe("Navigation admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(navigationItems).values([
      {
        id: "nav_home",
        parentKey: null,
        labelSv: "Home",
        labelEn: "Home EN",
        href: "/",
        sortOrder: 10,
        membersOnly: false,
      },
      {
        id: "nav_group",
        parentKey: null,
        labelSv: "Members",
        href: "",
        sortOrder: 20,
        membersOnly: false,
      },
      {
        id: "nav_child",
        parentKey: "nav_group",
        labelSv: "Member area",
        href: "/members",
        sortOrder: 30,
        membersOnly: true,
      },
      {
        id: "nav_about",
        parentKey: null,
        labelSv: "About",
        labelEn: "About EN",
        href: "/pages/about",
        sortOrder: 40,
        membersOnly: false,
      },
    ]);
  });

  afterAll(async () => {
    await testEnv.DB.prepare("DELETE FROM navigation_items").run();
  });

  it("pages, searches, and filters navigation items with parent labels", async () => {
    const page = await listNavigationAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["nav_home", "nav_group"]);

    const secondPage = await listNavigationAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["nav_child", "nav_about"]);
    expect(secondPage.items[0]?.parentLabelSv).toBe("Members");

    const byLabel = await listNavigationAdminPage(testEnv, { query: "ABOUT" });
    expect(byLabel.items.map((item) => item.id)).toEqual(["nav_about"]);

    const byEnglish = await listNavigationAdminPage(testEnv, { query: "home en" });
    expect(byEnglish.items.map((item) => item.id)).toEqual(["nav_home"]);

    const byHref = await listNavigationAdminPage(testEnv, { query: "/members" });
    expect(byHref.items.map((item) => item.id)).toEqual(["nav_child"]);

    const memberSearch = await listNavigationAdminPage(testEnv, { query: "member" });
    expect(memberSearch.items.map((item) => item.id)).toEqual(["nav_group", "nav_child"]);
    expect(memberSearch.items[1]?.parentLabelSv).toBe("Members");

    const signedIn = await listNavigationAdminPage(testEnv, { audience: "signed_in" });
    expect(signedIn.items.map((item) => item.id)).toEqual(["nav_child"]);

    const everyone = await listNavigationAdminPage(testEnv, { audience: "everyone" });
    expect(everyone.items.map((item) => item.id)).toEqual(["nav_home", "nav_group", "nav_about"]);

    const clamped = await listNavigationAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const item = await getNavigationItemAdmin(testEnv, "nav_child");
    expect(item?.labelSv).toBe("Member area");
    expect(item?.parentKey).toBe("nav_group");
    expect(await getNavigationItemAdmin(testEnv, "missing-item")).toBeNull();
  });
});

describe("Instagram embeds admin list data", () => {
  beforeAll(async () => {
    ASSOCIATIONS.date.features.instagram = true;
    const db = createDb(testEnv.DB);
    await db.insert(instagramEmbeds).values([
      {
        id: "ig_embed_a",
        embedUrl: "https://www.instagram.com/p/alpha/",
        caption: "Alpha post",
        publishedAt: new Date(now - day),
      },
      {
        id: "ig_embed_b",
        embedUrl: "https://www.instagram.com/p/beta/",
        caption: "Beta post",
        publishedAt: new Date(now - 2 * day),
      },
      {
        id: "ig_embed_c",
        embedUrl: "https://www.instagram.com/p/gamma/",
        caption: "Gamma post",
        publishedAt: new Date(now - 3 * day),
      },
      {
        id: "ig_embed_d",
        embedUrl: "https://www.instagram.com/p/delta/",
        caption: "",
        publishedAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and loads Instagram embeds", async () => {
    const page = await listInstagramEmbedsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["ig_embed_a", "ig_embed_b"]);

    const secondPage = await listInstagramEmbedsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["ig_embed_c", "ig_embed_d"]);

    const byCaption = await listInstagramEmbedsAdminPage(testEnv, { query: "GAMMA" });
    expect(byCaption.items.map((item) => item.id)).toEqual(["ig_embed_c"]);

    const byUrl = await listInstagramEmbedsAdminPage(testEnv, { query: "instagram.com/p/beta" });
    expect(byUrl.items.map((item) => item.id)).toEqual(["ig_embed_b"]);

    const clamped = await listInstagramEmbedsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const embed = await getInstagramEmbedAdmin(testEnv, "ig_embed_a");
    expect(embed?.caption).toBe("Alpha post");
    expect(await getInstagramEmbedAdmin(testEnv, "missing-embed")).toBeNull();
  });

  it("saves and resolves Instagram image storage keys for homepage conveyor display", async () => {
    const saved = await saveInstagramEmbed(testEnv, {
      embedUrl: "https://www.instagram.com/p/conveyor123/",
      imageUrl: "instagram/conveyor-123.jpg",
      caption: "Conveyor photo",
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const detail = await getInstagramEmbedAdmin(testEnv, saved.id);
    expect(detail?.imageUrl).toBe("instagram/conveyor-123.jpg");
    expect(detail?.resolvedImageUrl).toContain("/public/instagram/conveyor-123.jpg");

    const recent = await listRecentInstagramEmbeds(testEnv, 10);
    const match = recent.find((item) => item.id === saved.id);
    expect(match?.imageUrl).toContain("/public/instagram/conveyor-123.jpg");
  });

  it("does not delete the B2 object when updating an Instagram embed to an equivalent URL for the same key", async () => {
    const b2Env: PlatformEnv = {
      ...(testEnv as unknown as PlatformEnv),
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_REGION: "eu-central-003",
      B2_PUBLIC_BUCKET: "date-public",
      B2_PUBLIC_PREFIX: "date/public",
      B2_PUBLIC_CUSTOM_DOMAIN: "https://media.date.example.org/",
      B2_ACCESS_KEY_ID: "test-key-id",
      B2_SECRET_ACCESS_KEY: "test-secret-key",
    };

    const deleteCalls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (method === "DELETE") {
        deleteCalls.push(url);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    try {
      const created = await saveInstagramEmbed(b2Env, {
        embedUrl: "https://www.instagram.com/p/equiv-key-test/",
        imageUrl: "https://media.date.example.org/date/public/instagram/photo.jpg",
        caption: "Initial",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      // Equivalent URL with cache-busting query param maps to the exact same B2 object key.
      const updatedQuery = await saveInstagramEmbed(b2Env, {
        id: created.id,
        embedUrl: "https://www.instagram.com/p/equiv-key-test/",
        imageUrl: "https://media.date.example.org/date/public/instagram/photo.jpg?v=2",
        caption: "Cache bust",
      });
      expect(updatedQuery).toEqual({ ok: true, id: created.id });
      expect(deleteCalls).toEqual([]);

      // Equivalent logical storage key also resolves to the exact same B2 object.
      const updatedLogical = await saveInstagramEmbed(b2Env, {
        id: created.id,
        embedUrl: "https://www.instagram.com/p/equiv-key-test/",
        imageUrl: "instagram/photo.jpg",
        caption: "Logical key",
      });
      expect(updatedLogical).toEqual({ ok: true, id: created.id });
      expect(deleteCalls).toEqual([]);

      // Replacing with a genuinely different image deletes the previous B2 object.
      const replaced = await saveInstagramEmbed(b2Env, {
        id: created.id,
        embedUrl: "https://www.instagram.com/p/equiv-key-test/",
        imageUrl: "instagram/photo-new.jpg",
        caption: "Replaced",
      });
      expect(replaced).toEqual({ ok: true, id: created.id });
      expect(deleteCalls).toHaveLength(1);
      expect(deleteCalls[0]).toContain("/date-public/date/public/instagram/photo.jpg");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Lucia candidates admin list data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(luciaCandidates).values([
      {
        id: "lucia_c1",
        slug: "alice",
        title: "Alice Candidate",
        content: "<p>Alice text</p>",
        imgUrl: "https://example.invalid/alice.jpg",
        pollUrl: "https://example.invalid/poll/alice",
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "lucia_c2",
        slug: "bob",
        title: "Bob Candidate",
        content: "",
        imgUrl: "",
        pollUrl: "",
        publishedAt: null,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "lucia_c3",
        slug: "carol",
        title: "Carol Candidate",
        content: "<p>Carol text</p>",
        imgUrl: "",
        pollUrl: "",
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "lucia_c4",
        slug: "dave",
        title: "Dave Candidate",
        content: "",
        imgUrl: "",
        pollUrl: "",
        publishedAt: null,
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and filters Lucia candidates", async () => {
    const page = await listLuciaCandidatesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["lucia_c1", "lucia_c2"]);

    const secondPage = await listLuciaCandidatesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["lucia_c3", "lucia_c4"]);

    const byTitle = await listLuciaCandidatesAdminPage(testEnv, { query: "CAROL" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["lucia_c3"]);

    const bySlug = await listLuciaCandidatesAdminPage(testEnv, { query: "dave" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["lucia_c4"]);

    const published = await listLuciaCandidatesAdminPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["lucia_c1", "lucia_c3"]);

    const draft = await listLuciaCandidatesAdminPage(testEnv, { status: "draft" });
    expect(draft.items.map((item) => item.id)).toEqual(["lucia_c2", "lucia_c4"]);

    const clamped = await listLuciaCandidatesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const candidate = await getLuciaCandidateAdmin(testEnv, "lucia_c1");
    expect(candidate?.title).toBe("Alice Candidate");
    expect(await getLuciaCandidateAdmin(testEnv, "missing-candidate")).toBeNull();
  });
});

describe("Klotterplanket moderation admin list data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(klotterPosts).values([
      {
        id: "klotter_post_a",
        pseudonym: "Alpha",
        content: "First note on the board",
        createdAt: new Date(now - day),
      },
      {
        id: "klotter_post_b",
        pseudonym: "Beta",
        content: "Second note with a question",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "klotter_post_c",
        pseudonym: "Gamma",
        content: "Third note about lunch",
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "klotter_post_d",
        pseudonym: "Delta",
        content: "Fourth note",
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  it("pages, searches, and loads Klotterplanket posts", async () => {
    const page = await listKlotterPostsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["klotter_post_a", "klotter_post_b"]);

    const secondPage = await listKlotterPostsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["klotter_post_c", "klotter_post_d"]);

    const byPseudonym = await listKlotterPostsAdminPage(testEnv, { query: "GAMMA" });
    expect(byPseudonym.items.map((item) => item.id)).toEqual(["klotter_post_c"]);

    const byContent = await listKlotterPostsAdminPage(testEnv, { query: "lunch" });
    expect(byContent.items.map((item) => item.id)).toEqual(["klotter_post_c"]);

    const clamped = await listKlotterPostsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const post = await getKlotterPostAdmin(testEnv, "klotter_post_a");
    expect(post?.pseudonym).toBe("Alpha");
    expect(await getKlotterPostAdmin(testEnv, "missing-post")).toBeNull();
  });
});

describe("Static pages admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(staticPages).values([
      {
        id: "page_about",
        slug: "about",
        titleSv: "Om oss",
        titleEn: "About us",
        bodySv: "<p>About</p>",
        membersOnly: false,
        published: true,
        backgroundImageKey: "pages/about.jpg",
        updatedAt: new Date(now - day),
      },
      {
        id: "page_draft",
        slug: "draft",
        titleSv: "Utkast",
        bodySv: "<p>Draft</p>",
        membersOnly: true,
        published: false,
        updatedAt: new Date(now - 2 * day),
      },
      {
        id: "page_members",
        slug: "members-info",
        titleSv: "Medlemsinfo",
        bodySv: "<p>Members</p>",
        membersOnly: true,
        published: true,
        updatedAt: new Date(now - 3 * day),
      },
    ]);
    await db.insert(navigationItems).values([
      {
        id: "nav_about",
        parentKey: null,
        labelSv: "Om oss",
        href: "/pages/about/",
        sortOrder: 10,
        membersOnly: false,
      },
    ]);
  });

  it("pages, searches, and filters static pages on the server", async () => {
    const page = await listStaticPagesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.slug)).toEqual(["about", "draft"]);

    const secondPage = await listStaticPagesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.slug)).toEqual(["members-info"]);

    const byTitle = await listStaticPagesAdminPage(testEnv, { query: "om oss" });
    expect(byTitle.totalCount).toBe(1);
    expect(byTitle.items[0]?.id).toBe("page_about");

    const byEnglish = await listStaticPagesAdminPage(testEnv, { query: "ABOUT US" });
    expect(byEnglish.totalCount).toBe(1);
    expect(byEnglish.items[0]?.id).toBe("page_about");

    const bySlug = await listStaticPagesAdminPage(testEnv, { query: "MEMBERS-INFO" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe("page_members");

    const published = await listStaticPagesAdminPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["page_about", "page_members"]);

    const drafts = await listStaticPagesAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.id)).toEqual(["page_draft"]);

    const membersOnly = await listStaticPagesAdminPage(testEnv, { audience: "members_only" });
    expect(membersOnly.items.map((item) => item.id)).toEqual(["page_draft", "page_members"]);

    const publicPages = await listStaticPagesAdminPage(testEnv, { audience: "public" });
    expect(publicPages.items.map((item) => item.id)).toEqual(["page_about"]);

    const clamped = await listStaticPagesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const inMenu = await listStaticPagesAdminPage(testEnv, { menu: "in_menu" });
    expect(inMenu.totalCount).toBe(1);
    expect(inMenu.items.map((item) => item.slug)).toEqual(["about"]);

    const standalone = await listStaticPagesAdminPage(testEnv, { menu: "standalone" });
    expect(standalone.totalCount).toBe(2);
    expect(standalone.items.map((item) => item.slug)).toEqual(["draft", "members-info"]);

    const summaries = await listStaticPageSummariesAdmin(testEnv);
    expect(summaries.map((item) => ({ slug: item.slug, published: item.published }))).toEqual([
      { slug: "about", published: true },
      { slug: "draft", published: false },
      { slug: "members-info", published: true },
    ]);
  });

  it("loads one page and returns an id when creating or updating a page", async () => {
    const detail = await getStaticPageAdmin(testEnv, "page_about");
    expect(detail?.slug).toBe("about");
    expect(detail?.bodySv).toBe("<p>About</p>");
    expect(await getStaticPageAdmin(testEnv, "missing-page")).toBeNull();

    const created = await upsertStaticPage(testEnv, {
      slug: "created-page",
      titleSv: "Skapad sida",
      bodySv: "<p>Created</p>",
      membersOnly: false,
      published: false,
    });
    expect(created.id).toBeTruthy();
    expect(created.slug).toBe("created-page");
    const saved = await getStaticPageAdmin(testEnv, created.id);
    expect(saved?.titleSv).toBe("Skapad sida");

    const updated = await upsertStaticPage(testEnv, {
      id: created.id,
      slug: "created-page",
      titleSv: "Uppdaterad sida",
      bodySv: "<p>Updated</p>",
      membersOnly: true,
      published: true,
    });
    expect(updated.id).toBe(created.id);
    const reloaded = await getStaticPageAdmin(testEnv, created.id);
    expect(reloaded?.titleSv).toBe("Uppdaterad sida");
    expect(reloaded?.published).toBe(true);
    expect(reloaded?.membersOnly).toBe(true);
  });
});

describe("News admin list and change data", () => {
  beforeAll(async () => {
    const nowMs = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('news_admin_test', 'News Admin', 'news-admin@example.invalid', 1, 1, 1, ?, ?)`,
      ).bind(nowMs, nowMs),
    ]);

    const db = createDb(testEnv.DB);
    await db.insert(newsCategories).values([
      {
        id: "news_cat_events",
        slug: "events",
        nameSv: "Evenemang",
        nameEn: "Events",
        nameFi: "Tapahtumat",
      },
      { id: "news_cat_board", slug: "board", nameSv: "Styrelsen", nameEn: "Board", nameFi: null },
    ]);
    await db.insert(newsPosts).values([
      {
        id: "news_pub_old",
        slug: "alpha-published",
        categoryId: "news_cat_events",
        titleSv: "Publicerad nyhet",
        titleEn: "Published story",
        bodySv: "<p>Old</p>",
        authorId: "news_admin_test",
        publishedAt: new Date(nowMs - 10 * day),
        createdAt: new Date(nowMs - 12 * day),
        updatedAt: new Date(nowMs - 10 * day),
      },
      {
        id: "news_scheduled",
        slug: "beta-scheduled",
        categoryId: "news_cat_board",
        titleSv: "Schemalagd nyhet",
        bodySv: "<p>Future</p>",
        authorId: "news_admin_test",
        publishedAt: new Date(nowMs + 5 * day),
        createdAt: new Date(nowMs - 2 * day),
        updatedAt: new Date(nowMs - 1 * day),
      },
      {
        id: "news_draft",
        slug: "gamma-draft",
        categoryId: null,
        titleSv: "Utkast",
        bodySv: "<p>Draft</p>",
        authorId: "news_admin_test",
        publishedAt: null,
        createdAt: new Date(nowMs - 3 * day),
        updatedAt: new Date(nowMs - 3 * day),
      },
    ]);
  });

  it("pages, searches, and filters news posts on the server", async () => {
    const page = await listNewsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.slug)).toEqual(["beta-scheduled", "gamma-draft"]);

    const secondPage = await listNewsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.slug).toBe("alpha-published");
    expect(secondPage.items[0]?.categoryName).toBe("Evenemang");

    const bySlug = await listNewsAdminPage(testEnv, { query: "ALPHA" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe("news_pub_old");

    const byEnglishTitle = await listNewsAdminPage(testEnv, { query: "published story" });
    expect(byEnglishTitle.totalCount).toBe(1);
    expect(byEnglishTitle.items[0]?.id).toBe("news_pub_old");

    const published = await listNewsAdminPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["news_pub_old"]);

    const scheduled = await listNewsAdminPage(testEnv, { status: "scheduled" });
    expect(scheduled.items.map((item) => item.id)).toEqual(["news_scheduled"]);

    const drafts = await listNewsAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.id)).toEqual(["news_draft"]);

    const byCategory = await listNewsAdminPage(testEnv, { categoryId: "news_cat_board" });
    expect(byCategory.totalCount).toBe(1);
    expect(byCategory.items[0]?.id).toBe("news_scheduled");

    const byDate = await listNewsAdminPage(testEnv, {
      publishedFrom: new Date(Date.now() - 11 * day).toISOString(),
      publishedTo: new Date(Date.now() - 9 * day).toISOString(),
    });
    expect(byDate.totalCount).toBe(1);
    expect(byDate.items[0]?.id).toBe("news_pub_old");

    const clamped = await listNewsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one post with its category name and pages categories with post counts", async () => {
    const detail = await getNewsPostAdmin(testEnv, "news_pub_old");
    expect(detail?.slug).toBe("alpha-published");
    expect(detail?.categoryName).toBe("Evenemang");
    expect(detail?.bodySv).toBe("<p>Old</p>");

    const uncategorized = await getNewsPostAdmin(testEnv, "news_draft");
    expect(uncategorized?.categoryName).toBeNull();

    expect(await getNewsPostAdmin(testEnv, "missing-news")).toBeNull();

    const categories = await listNewsCategoriesAdminPage(testEnv);
    expect(categories.totalCount).toBe(2);
    expect(categories.items.map((item) => item.slug)).toEqual(["events", "board"]);
    expect(categories.items.find((item) => item.id === "news_cat_events")?.postCount).toBe(1);
    expect(categories.items.find((item) => item.id === "news_cat_board")?.postCount).toBe(1);

    const searched = await listNewsCategoriesAdminPage(testEnv, { query: "tapahtumat" });
    expect(searched.totalCount).toBe(1);
    expect(searched.items[0]?.id).toBe("news_cat_events");

    const paged = await listNewsCategoriesAdminPage(testEnv, { pageSize: 1, page: 2 });
    expect(paged.totalPages).toBe(2);
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0]?.slug).toBe("board");

    const categoryDetail = await getNewsCategoryAdmin(testEnv, "news_cat_events");
    expect(categoryDetail?.nameSv).toBe("Evenemang");
    expect(categoryDetail?.postCount).toBe(1);

    expect(await getNewsCategoryAdmin(testEnv, "missing-category")).toBeNull();
  });
});
