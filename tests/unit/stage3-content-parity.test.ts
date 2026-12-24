import { describe, expect, it } from "vitest";
import {
  buildFeedbackAuditLabel,
  FeedbackSubmissionInputSchema,
} from "@/features/feedback/validation";
import {
  classifyFunctionarySection,
  functionaryYear,
  groupFunctionariesBySection,
  resolveEffectiveFunctionaryFilters,
} from "@/features/functionaries/validation";
import {
  buildHarassmentRedactedLabel,
  HARASSMENT_MAX_LENGTH,
  HarassmentReportInputSchema,
} from "@/features/harassment/validation";
import {
  buildNavigationTree,
  buildNewsAtomFeedXml,
  filterNavigationForActor,
  isValidNavTarget,
  type NavItemLike,
  StaticPageInputSchema,
} from "@/features/pages/validation";

describe("Stage 3 parity: pages, navigation, news, functionaries, feedback, harassment", () => {
  it("validates navigation targets matching Django validate_nav_target", () => {
    expect(isValidNavTarget("/pages/om-oss")).toBe(true);
    expect(isValidNavTarget("https://datateknologerna.org/events")).toBe(true);
    expect(isValidNavTarget("mailto:date@abo.fi")).toBe(true);
    expect(isValidNavTarget("#contact")).toBe(true);

    expect(isValidNavTarget("pages/om-oss")).toBe(false);
    expect(isValidNavTarget("//evil.example.com")).toBe(false);
    expect(isValidNavTarget("javascript:alert(1)")).toBe(false);
  });

  it("filters navigation by auth state and association archive capability", () => {
    const items = [
      {
        id: "1",
        parentKey: null,
        labelSv: "Hem",
        labelEn: null,
        labelFi: null,
        href: "/",
        sortOrder: 1,
        membersOnly: false,
      },
      {
        id: "2",
        parentKey: null,
        labelSv: "Arkiv",
        labelEn: null,
        labelFi: null,
        href: "/archive",
        sortOrder: 2,
        membersOnly: false,
      },
      {
        id: "3",
        parentKey: null,
        labelSv: "Profil",
        labelEn: null,
        labelFi: null,
        href: "/members/profile",
        sortOrder: 3,
        membersOnly: true,
      },
    ];

    expect(
      filterNavigationForActor(items, { isAuthenticated: false, archiveEnabled: false }).map(
        (i) => i.id,
      ),
    ).toEqual(["1"]);
    expect(
      filterNavigationForActor(items, { isAuthenticated: true, archiveEnabled: true }).map(
        (i) => i.id,
      ),
    ).toEqual(["1", "2", "3"]);
  });

  it("accepts static page background image keys while keeping them optional", () => {
    const base = {
      slug: "om-oss",
      titleSv: "Om oss",
      bodySv: "<p>Hej</p>",
      membersOnly: false,
      published: true,
    };
    expect(StaticPageInputSchema.parse(base).backgroundImageKey).toBeUndefined();
    expect(
      StaticPageInputSchema.parse({ ...base, backgroundImageKey: "pages/background.jpg" })
        .backgroundImageKey,
    ).toBe("pages/background.jpg");
    expect(
      StaticPageInputSchema.parse({ ...base, backgroundImageKey: null }).backgroundImageKey,
    ).toBeNull();
  });

  it("keeps configured order and destinations without empty or hidden groups", () => {
    const item = (id: string, attrs: Partial<NavItemLike> = {}): NavItemLike => ({
      id,
      parentKey: null,
      labelSv: id,
      labelEn: null,
      labelFi: null,
      href: `/${id}`,
      sortOrder: 50,
      membersOnly: false,
      ...attrs,
    });
    const rows = [
      item("private-child", { parentKey: "private-group" }),
      item("private-group", { href: "", membersOnly: true }),
      item("empty-group", { href: "", sortOrder: 0 }),
      item("private-leaf", { parentKey: "empty-group", membersOnly: true }),
      item("not-promoted", { parentKey: "missing" }),
      item("last", { parentKey: "group", sortOrder: 20, href: "https://example.org/a/?x=y#z" }),
      item("first", { parentKey: "group", sortOrder: 10, href: "/pages/sample/?x=y#z" }),
      item("group", { href: "", sortOrder: 10, labelEn: "Group", labelFi: "Ryhmä" }),
      ...Array.from({ length: 10 }, (_, i) => item(`link-${i}`)),
    ];
    const guest = { isAuthenticated: false, archiveEnabled: true };
    expect(buildNavigationTree(filterNavigationForActor([], guest))).toEqual([]);
    const visible = filterNavigationForActor(rows, guest);
    expect(visible.map(({ id }) => id)).toEqual([
      "group",
      "first",
      "last",
      ...Array.from({ length: 10 }, (_, i) => `link-${i}`),
    ]);
    const tree = buildNavigationTree(visible);
    expect(tree).toHaveLength(11);
    expect(tree[0]?.item).toMatchObject({ labelEn: "Group", labelFi: "Ryhmä" });
    expect(tree[0]?.children.map(({ item }) => item.href)).toEqual([
      "/pages/sample/?x=y#z",
      "https://example.org/a/?x=y#z",
    ]);
    expect(
      filterNavigationForActor(rows, { ...guest, isAuthenticated: true }).map(({ id }) => id),
    ).toEqual(
      expect.arrayContaining(["private-group", "private-child", "empty-group", "private-leaf"]),
    );
  });

  it("generates escaped Atom XML news feeds", () => {
    const xml = buildNewsAtomFeedXml({
      siteUrl: "https://datateknologerna.org",
      associationName: "DaTe & Friends",
      posts: [
        {
          id: "p1",
          slug: "hello-2026",
          title: "Årsfest & Sitz",
          summary: "<p>Welcome &lt;everyone&gt; &amp; v&auml;lkommen</p>",
          publishedAt: new Date("2026-10-01T12:00:00Z"),
          updatedAt: new Date("2026-10-01T12:00:00Z"),
        },
      ],
    });

    expect(xml).toContain("<title>DaTe &amp; Friends News</title>");
    expect(xml).toContain("<title>Årsfest &amp; Sitz</title>");
    expect(xml).toContain("<summary>Welcome &lt;everyone&gt; &amp; välkommen</summary>");
  });

  it("groups functionaries into mutually exclusive sections where board wins over tutor", () => {
    expect(classifyFunctionarySection({ isBoard: true, isTutor: true })).toBe("board");
    expect(classifyFunctionarySection({ isBoard: false, isTutor: true })).toBe("tutor");
    expect(classifyFunctionarySection({ isBoard: false, isTutor: false })).toBe("other");

    const grouped = groupFunctionariesBySection([
      {
        id: "a1",
        roleId: "r1",
        displayName: "Chair",
        year: 2026,
        role: {
          id: "r1",
          titleSv: "Ordförande",
          titleEn: null,
          titleFi: null,
          isBoard: true,
          isTutor: true,
          sortOrder: 1,
        },
      },
      {
        id: "a2",
        roleId: "r2",
        displayName: "Tutor",
        year: 2026,
        role: {
          id: "r2",
          titleSv: "Tutor",
          titleEn: null,
          titleFi: null,
          isBoard: false,
          isTutor: true,
          sortOrder: 2,
        },
      },
    ]);
    expect(grouped.board).toHaveLength(1);
    expect(grouped.tutor).toHaveLength(1);
    expect(grouped.other).toHaveLength(0);
  });

  it("defaults the functionary year at Helsinki midnight", () => {
    expect(functionaryYear(new Date("2026-12-31T21:59:59Z"))).toBe(2026);
    expect(functionaryYear(new Date("2026-12-31T22:00:00Z"))).toBe(2027);
  });

  it("gates anonymous functionary filters unless functionariesAnonymousFilters is on (pulterit)", () => {
    expect(
      resolveEffectiveFunctionaryFilters({
        requestedYear: 2020,
        requestedRoleId: "r1",
        defaultYear: 2026,
        isAuthenticated: false,
        allowAnonymousFilters: false,
      }),
    ).toEqual({ year: 2026, roleId: undefined, filtersRestricted: true });

    expect(
      resolveEffectiveFunctionaryFilters({
        requestedYear: 2020,
        requestedRoleId: "r1",
        defaultYear: 2026,
        isAuthenticated: false,
        allowAnonymousFilters: true,
      }),
    ).toEqual({ year: 2020, roleId: "r1", filtersRestricted: false });
  });

  it("enforces feedback & harassment consent-iff-email rules and content-free audit labels", () => {
    // Message alone needs no consent
    expect(
      FeedbackSubmissionInputSchema.safeParse({
        email: "",
        message: "Great sitz!",
        consent: false,
      }).success,
    ).toBe(true);

    // Email without consent must fail
    expect(
      FeedbackSubmissionInputSchema.safeParse({
        email: "alice@abo.fi",
        message: "Please reply",
        consent: false,
      }).success,
    ).toBe(false);

    // Email with consent succeeds
    expect(
      FeedbackSubmissionInputSchema.safeParse({
        email: "alice@abo.fi",
        message: "Please reply",
        consent: true,
      }).success,
    ).toBe(true);

    // Harassment consent parity
    expect(
      HarassmentReportInputSchema.safeParse({
        email: "alice@abo.fi",
        message: "Confidential report",
        consent: false,
      }).success,
    ).toBe(false);
    expect(HARASSMENT_MAX_LENGTH).toBe(1500);
    expect(
      HarassmentReportInputSchema.safeParse({
        email: "",
        message: "x".repeat(1501),
        consent: false,
      }).success,
    ).toBe(false);

    expect(buildFeedbackAuditLabel("42")).toBe("Inskickad feedback #42");
    expect(buildHarassmentRedactedLabel("99")).toBe("Trakasserianmälan #99");
  });
});
