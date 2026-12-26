import { resolveAssociationConfig } from "@associations/index";
import { beforeAll, describe, expect, it } from "vitest";
import { buildAssociationSitemapXml } from "@/platform/seo/crawl";
import { testEnv } from "./setup";

describe("Dynamic sitemap.xml runtime filtering", () => {
  beforeAll(async () => {
    const past = Date.now() - 60_000;
    const future = Date.now() + 86_400_000;

    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO static_pages (id, slug, title_sv, body_sv, published, members_only, updated_at)
         VALUES
           ('sm_p_pub', 'public-info', 'Public Info', '<p>ok</p>', 1, 0, ?),
           ('sm_p_draft', 'secret-draft', 'Secret Draft', '<p>no</p>', 0, 0, ?),
           ('sm_p_mem', 'members-page', 'Members Only', '<p>no</p>', 1, 1, ?)`,
      ).bind(past, past, past),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO news_posts (id, slug, title_sv, body_sv, published_at, created_at, updated_at)
         VALUES
           ('sm_n_pub', 'published-news', 'Published News', '<p>hi</p>', ?, ?, ?),
           ('sm_n_future', 'scheduled-news', 'Future News', '<p>later</p>', ?, ?, ?)`,
      ).bind(past, past, past, future, past, past),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO events (id, slug, title_sv, content_sv, event_date_start, event_date_end, published_at, passcode, created_at, updated_at)
         VALUES
           ('sm_e_pub', 'open-sitz', 'Open Sitz', '<p>ok</p>', ?, ?, ?, NULL, ?, ?),
           ('sm_e_locked', 'secret-sitz', 'Secret Sitz', '<p>no</p>', ?, ?, ?, 'shh', ?, ?)`,
      ).bind(
        future,
        future + 3_600_000,
        past,
        past,
        past,
        future,
        future + 3_600_000,
        past,
        past,
        past,
      ),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO gallery_albums (id, slug, title_sv, published_at, members_only, created_at)
         VALUES
           ('sm_g_pub', 'public-album', 'Public Album', ?, 0, ?),
           ('sm_g_mem', 'private-album', 'Private Album', ?, 1, ?)`,
      ).bind(past, past, past, past),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO publication_collections (id, slug, title_sv, access_mode, is_active, created_at)
         VALUES
           ('sm_pub_open', 'open-mag', 'Open Mag', 'public', 1, ?),
           ('sm_pub_pw', 'locked-mag', 'Locked Mag', 'password', 1, ?)`,
      ).bind(past, past),
    ]);
  });

  it("includes only published public content and respects association feature flags", async () => {
    const dateXml = await buildAssociationSitemapXml(
      testEnv,
      resolveAssociationConfig("date"),
      "https://datateknologerna.org",
    );

    expect(dateXml).toContain("https://datateknologerna.org/pages/public-info");
    expect(dateXml).toContain("https://datateknologerna.org/news/published-news");
    expect(dateXml).toContain("https://datateknologerna.org/events/open-sitz");
    expect(dateXml).toContain("https://datateknologerna.org/gallery/public-album");
    expect(dateXml).toContain("https://datateknologerna.org/publications/open-mag");

    // Drafts, future scheduled posts, passcode/members-only content, and password-gated publications stay out
    expect(dateXml).not.toContain("secret-draft");
    expect(dateXml).not.toContain("members-page");
    expect(dateXml).not.toContain("scheduled-news");
    expect(dateXml).not.toContain("secret-sitz");
    expect(dateXml).not.toContain("private-album");
    expect(dateXml).not.toContain("locked-mag");

    // Pulterit disables gallery and archive, so those URLs must not be advertised
    const pulteritXml = await buildAssociationSitemapXml(
      testEnv,
      resolveAssociationConfig("pulterit"),
      "https://pulterit.org",
    );
    expect(pulteritXml).not.toContain("/gallery");
    expect(pulteritXml).not.toContain("/archive");
    expect(pulteritXml).toContain("https://pulterit.org/events/open-sitz");
  });

  it("omits root '/' from sitemap.xml when homepage.redirectTo targets an enabled app", async () => {
    const base = resolveAssociationConfig("date");
    const ctfOnly = {
      ...base,
      homepage: { ...base.homepage, redirectTo: "/ctf" },
      equalityPlan: undefined,
      features: {
        news: false,
        events: false,
        registrationTerms: false,
        polls: false,
        pages: false,
        navigation: false,
        ads: false,
        gallery: false,
        exambank: false,
        archive: false,
        publications: false,
        billing: false,
        booking: false,
        expenses: false,
        alumni: false,
        attendance: false,
        ctf: true,
        klotterplanket: false,
        lucia: false,
        harassment: false,
        feedback: false,
        functionaries: false,
        instagram: false,
        lunchWidget: false,
        membersSignup: false,
        titleShine: false,
        aprilFools: false,
        archiveRequiresEligibility: false,
        functionariesAnonymousFilters: false,
      },
    };

    const xml = await buildAssociationSitemapXml(testEnv, ctfOnly, "https://ctf.example.org");
    expect(xml).not.toContain("<loc>https://ctf.example.org/</loc>");
    expect(xml).toContain("<loc>https://ctf.example.org/ctf</loc>");

    // If homepage.redirectTo points at a disabled feature, root redirect fails safe so '/' stays in sitemap
    const disabledTarget = {
      ...ctfOnly,
      homepage: { ...ctfOnly.homepage, redirectTo: "/events" },
    };
    const fallbackXml = await buildAssociationSitemapXml(
      testEnv,
      disabledTarget,
      "https://ctf.example.org",
    );
    expect(fallbackXml).toContain("<loc>https://ctf.example.org/</loc>");
  });
});
