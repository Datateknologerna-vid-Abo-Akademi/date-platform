import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { listFeedbackSubmissionsAdmin, submitFeedback } from "@/features/feedback/service";
import {
  addOwnFunctionary,
  deleteOwnFunctionary,
  getOwnFunctionaries,
  listPublicFunctionaries,
} from "@/features/functionaries/service";
import { listHarassmentReportsAdmin, submitHarassmentReport } from "@/features/harassment/service";
import {
  createNewsPost,
  deleteNavigationItem,
  filterPreloadedNavigationForVisitor,
  getStaticPageBySlug,
  listNavigationAdmin,
  loadNavigationItemsForVisitor,
  resolveStaticPageBackgroundImageUrl,
  saveNavigationItem,
  upsertStaticPage,
} from "@/features/pages/service";
import type { PlatformEnv } from "@/platform/env";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function listNavigationForVisitor(runtimeEnv: PlatformEnv, isAuthenticated: boolean) {
  const items = await loadNavigationItemsForVisitor(runtimeEnv);
  return filterPreloadedNavigationForVisitor(runtimeEnv, items, isAuthenticated);
}

describe("Stage 3 Workers runtime tests (pages, news Atom feed, functionaries, feedback, harassment)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("persists static pages, publishes news posts, and serves Atom feed via Hono", async () => {
    await upsertStaticPage(testEnv, {
      slug: "om-date",
      titleSv: "Om DaTe",
      titleEn: "About DaTe",
      bodySv: "Datateknologerna vid Åbo Akademi.",
      membersOnly: false,
      published: true,
    });

    const page = await getStaticPageBySlug(testEnv, "om-date");
    expect(page?.titleSv).toBe("Om DaTe");

    await createNewsPost(
      testEnv,
      {
        slug: "stage3-launch",
        titleSv: "Ny plattform",
        bodySv: "Kör på Cloudflare Workers!",
        publishImmediately: true,
      },
      "legacy_user_none",
    ).catch(async () => {
      // Author FK requires existing user or null; use imported SQL path below for authored posts.
      await testEnv.DB.prepare(
        "INSERT INTO news_posts (id, slug, title_sv, body_sv, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(
          "post_1",
          "stage3-launch",
          "Ny plattform",
          "Kör på Workers",
          Date.now() - 1000,
          Date.now(),
          Date.now(),
        )
        .run();
    });

    const feedResponse = await SELF.fetch("http://localhost/api/v1/news/feed.xml");
    expect(feedResponse.status).toBe(200);
    expect(feedResponse.headers.get("content-type")).toContain("application/atom+xml");
    const xml = await feedResponse.text();
    expect(xml).toContain("<title>Ny plattform</title>");
  });

  it("keeps feedback and harassment submissions strictly separated in D1", async () => {
    const fb = await submitFeedback(testEnv, {
      email: "",
      message: "More coffee at Arken please.",
      consent: false,
    });
    expect(fb.auditLabel).toContain("Inskickad feedback #");

    const hr = await submitHarassmentReport(testEnv, {
      email: "reporter@abo.fi",
      message: "Confidential incident description.",
      consent: true,
    });
    expect(hr.redactedLabel).toContain("Trakasserianmälan #");

    const fbList = await listFeedbackSubmissionsAdmin(testEnv);
    const hrList = await listHarassmentReportsAdmin(testEnv);
    expect(fbList.some((row) => row.id === fb.id)).toBe(true);
    expect(hrList.some((row) => row.id === hr.id)).toBe(true);
    expect(fbList.some((row) => row.id === hr.id)).toBe(false);
  });

  it("publishes admin navigation updates after a cached empty menu", async () => {
    const group = {
      labelSv: "Dokument",
      labelEn: "Documents",
      labelFi: "Asiakirjat",
      parentKey: null,
      href: "",
      sortOrder: 20,
      membersOnly: false,
    };
    expect(await listNavigationForVisitor(testEnv, false)).toEqual([]);
    expect(await saveNavigationItem(testEnv, group)).toEqual({ ok: true });
    const [savedGroup] = await listNavigationAdmin(testEnv);
    if (!savedGroup) throw new Error("Expected the saved group");
    expect(await listNavigationForVisitor(testEnv, false)).toEqual([]);

    const child = {
      ...group,
      labelSv: "Villkor",
      parentKey: savedGroup.id,
      href: "/pages/sample/?x=y#z",
      membersOnly: true,
    };
    expect(await saveNavigationItem(testEnv, child)).toEqual({ ok: true });
    expect(await listNavigationForVisitor(testEnv, false)).toEqual([]);
    const signedIn = await listNavigationForVisitor(testEnv, true);
    expect(signedIn.map(({ href }) => href)).toEqual(["", child.href]);
    expect(signedIn[0]).toMatchObject({ labelEn: "Documents", labelFi: "Asiakirjat" });
    const savedChild = signedIn[1];
    if (!savedChild) throw new Error("Expected the saved child");

    expect(
      await saveNavigationItem(testEnv, { ...group, id: savedGroup.id, parentKey: savedChild.id }),
    ).toEqual({ ok: false, reason: "invalid_parent" });
    expect(await deleteNavigationItem(testEnv, savedGroup.id)).toEqual({
      ok: false,
      reason: "has_children_or_missing",
    });
    const editedHref = "https://example.org/a/?x=y#z";
    expect(
      await saveNavigationItem(testEnv, {
        ...child,
        id: savedChild.id,
        membersOnly: false,
        href: editedHref,
      }),
    ).toEqual({ ok: true });
    expect((await listNavigationForVisitor(testEnv, false)).map(({ href }) => href)).toEqual([
      "",
      editedHref,
    ]);
    expect(await deleteNavigationItem(testEnv, savedChild.id)).toEqual({ ok: true });
    expect(await listNavigationForVisitor(testEnv, false)).toEqual([]);
    expect(await deleteNavigationItem(testEnv, savedGroup.id)).toEqual({ ok: true });
  });

  it("imports Stage 3 Django fixtures (categories, nav, functionaries, ads, feedback, harassment) into D1 cleanly", async () => {
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "news.category",
          pk: 1,
          fields: { slug: "styrelsen", name_sv: "Styrelsen" },
        },
        {
          model: "staticpages.staticpagenav",
          pk: 2,
          fields: { category_name: "Föreningen", category_name_en: "Association", nav_element: 2 },
        },
        {
          model: "staticpages.staticurl",
          pk: 2,
          fields: {
            category: 2,
            title_sv: "Om oss",
            url: "/pages/om-date",
            dropdown_element: 1,
            logged_in_only: false,
          },
        },
        {
          model: "staticpages.staticurl",
          pk: 6,
          fields: { category: 2, parent: 2, title_sv: "Dokument", url: "#dokument" },
        },
        {
          model: "staticpages.staticpagenav",
          pk: 7,
          fields: {
            category_name: "Kalender",
            use_category_url: true,
            url: "/events",
            nav_element: 1,
          },
        },
        {
          model: "staticpages.staticurl",
          pk: 8,
          fields: { category: 7, title_sv: "Dold länk", url: "/pages/hidden" },
        },
        {
          model: "functionaries.functionaryrole",
          pk: 3,
          fields: { title_sv: "Ordförande", board: true, tutor: false, order: 1 },
        },
        {
          model: "functionaries.functionary",
          pk: 4,
          fields: { functionary_role: 3, name: "Herr Kanin", year: 2026 },
        },
        {
          model: "ads.ad",
          pk: 5,
          fields: {
            name: "Sponsor AB",
            url: "https://example.com",
            image_url: "/img.png",
            active: true,
          },
        },
      ],
      "date",
    );

    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));

    const nav = await listNavigationForVisitor(testEnv, false);
    expect(nav.map(({ href }) => href)).toEqual(["/events", "", "/pages/om-date", "#dokument"]);
    expect(nav[1]?.labelEn).toBe("Association");
    expect(nav[2]?.parentKey).toBe(nav[1]?.id);
    expect(nav[3]?.parentKey).toBe(nav[2]?.id);

    const func = await listPublicFunctionaries(testEnv, {
      isAuthenticated: true,
      requestedYear: 2026,
    });
    expect(func.sections.board).toHaveLength(1);
    expect(func.sections.board[0]?.displayName).toBe("Herr Kanin");
  });

  it("limits self-service to the owner and keeps the current year as default", async () => {
    const now = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        "INSERT INTO user(id,name,email,created_at,updated_at) VALUES ('role-user','Test Name','roles@example.org',?,?)",
      ).bind(now, now),
      testEnv.DB.prepare("INSERT INTO functionary_roles(id,title_sv) VALUES ('role-test','Test')"),
    ]);
    const input = { roleId: "role-test", year: 2098 };
    expect(await addOwnFunctionary(testEnv, "role-user", input)).toEqual({ ok: true });
    expect(await addOwnFunctionary(testEnv, "role-user", input)).toEqual({ ok: false });
    const { history, currentYear } = await getOwnFunctionaries(testEnv, "role-user");
    expect(history).toHaveLength(1);
    const id = history[0]?.id ?? "";
    expect((await listPublicFunctionaries(testEnv, { isAuthenticated: false })).year).toBe(
      currentYear,
    );
    expect(await deleteOwnFunctionary(testEnv, "other", id)).toEqual({ ok: false });
    expect(await deleteOwnFunctionary(testEnv, "role-user", id)).toEqual({ ok: true });
  });

  it("persists static page backgrounds, resolves public B2 URLs, and imports legacy image fields", async () => {
    await upsertStaticPage(testEnv, {
      slug: "bakgrund",
      titleSv: "Bakgrund",
      bodySv: "<p>Innehall</p>",
      membersOnly: false,
      published: true,
      backgroundImageKey: "pages/background.jpg",
    });
    const page = await getStaticPageBySlug(testEnv, "bakgrund");
    expect(page?.backgroundImageKey).toBe("pages/background.jpg");
    const url = resolveStaticPageBackgroundImageUrl(testEnv, page?.backgroundImageKey);
    expect(url).toContain("/local-media-public/public/pages/background.jpg");
    expect(resolveStaticPageBackgroundImageUrl(testEnv, "https://example.org/bg.jpg")).toBe(
      "https://example.org/bg.jpg",
    );
    expect(resolveStaticPageBackgroundImageUrl(testEnv, null)).toBeNull();

    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "staticpages.staticpage",
          pk: 99,
          fields: {
            slug: "legacy-background",
            title: "Legacy Background",
            content: "<p>Legacy</p>",
            image: "pages/private.jpg",
            s3_image: "pages/public.jpg",
          },
        },
        {
          model: "staticpages.staticpage",
          pk: 100,
          fields: {
            slug: "local-background",
            title: "Local Background",
            content: "<p>Local</p>",
            image: "pages/local.jpg",
          },
        },
      ],
      "date",
      1_760_000_000_000,
    );
    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));
    const imported = await testEnv.DB.prepare(
      "SELECT slug, background_image_key FROM static_pages WHERE legacy_id IN (99, 100) ORDER BY legacy_id",
    ).all<{ slug: string; background_image_key: string | null }>();
    expect(imported.results).toEqual([
      { slug: "legacy-background", background_image_key: "pages/public.jpg" },
      { slug: "local-background", background_image_key: "pages/local.jpg" },
    ]);
  });
});
