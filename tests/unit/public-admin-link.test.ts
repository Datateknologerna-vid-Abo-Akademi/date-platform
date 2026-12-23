import { defaultAssociationConfig } from "@associations/index";
import { resolveHeaderConfig } from "@associations/schema";
import { describe, expect, it } from "vitest";
import { resolvePublicPageAdminTarget } from "@/features/admin/public-admin-link";
import { ALL_PERMISSION_KEYS, type PermissionKey } from "@/platform/permissions";

const ALL_FEATURES = {
  features: {
    ...defaultAssociationConfig.features,
    events: true,
    news: true,
    pages: true,
    booking: true,
    gallery: true,
    publications: true,
    archive: true,
    exambank: true,
    polls: true,
    ctf: true,
    attendance: true,
    expenses: true,
    functionaries: true,
    alumni: true,
    feedback: true,
    harassment: true,
    klotterplanket: true,
    lucia: true,
  },
};

describe("resolvePublicPageAdminTarget", () => {
  it("returns null when the user has no permissions or is on non-editable routes", () => {
    expect(
      resolvePublicPageAdminTarget({
        matches: [{ routeId: "/events/$slug/", loaderData: { event: { id: "evt_1" } } }],
        pathname: "/events/sitz-2026",
        permissions: [],
        association: ALL_FEATURES,
        locale: "en",
      }),
    ).toBeNull();

    for (const [routeId, pathname] of [
      ["/", "/"],
      ["/login", "/login"],
      ["/members/profile", "/members/profile"],
      ["/members/security", "/members/security"],
      ["/admin/events/", "/admin/events"],
    ] as const) {
      expect(
        resolvePublicPageAdminTarget({
          matches: [{ routeId }],
          pathname,
          permissions: ALL_PERMISSION_KEYS,
          association: ALL_FEATURES,
          locale: "sv",
        }),
        pathname,
      ).toBeNull();
    }
  });

  it("hides the button when the user only has view permission or permissions for another app", () => {
    expect(
      resolvePublicPageAdminTarget({
        matches: [{ routeId: "/events/$slug/", loaderData: { event: { id: "evt_1" } } }],
        pathname: "/events/sitz-2026",
        permissions: ["events.event.view"],
        association: ALL_FEATURES,
        locale: "en",
      }),
    ).toBeNull();

    expect(
      resolvePublicPageAdminTarget({
        matches: [{ routeId: "/events/$slug/", loaderData: { event: { id: "evt_1" } } }],
        pathname: "/events/sitz-2026",
        permissions: ["news.post.view", "news.post.change"],
        association: ALL_FEATURES,
        locale: "en",
      }),
    ).toBeNull();

    expect(
      resolvePublicPageAdminTarget({
        matches: [{ routeId: "/pages/$slug", loaderData: { id: "page_1" } }],
        pathname: "/pages/about",
        permissions: ["pages.page.view"],
        association: ALL_FEATURES,
        locale: "sv",
      }),
    ).toBeNull();
  });

  it("hides the button when the association disables the owning feature", () => {
    expect(
      resolvePublicPageAdminTarget({
        matches: [{ routeId: "/events/$slug/", loaderData: { event: { id: "evt_1" } } }],
        pathname: "/events/sitz-2026",
        permissions: ALL_PERMISSION_KEYS,
        association: { features: { ...ALL_FEATURES.features, events: false } },
        locale: "en",
      }),
    ).toBeNull();
  });

  it("deep-links directly to the matching admin record when the user can edit it", () => {
    const cases: Array<{
      routeId: string;
      pathname: string;
      params?: Record<string, unknown>;
      loaderData?: unknown;
      permissions: PermissionKey[];
      expectedTo: string;
    }> = [
      {
        routeId: "/pages/$slug",
        pathname: "/pages/om-oss",
        loaderData: { id: "page-42" },
        permissions: ["pages.page.view", "pages.page.change"],
        expectedTo: "/admin/pages/page-42",
      },
      {
        routeId: "/news/$slug",
        pathname: "/news/welcome",
        loaderData: { id: "post-7" },
        permissions: ["news.post.view", "news.post.change"],
        expectedTo: "/admin/news/post-7",
      },
      {
        routeId: "/events/$slug/",
        pathname: "/events/arsfest-2026",
        loaderData: { status: "ok", event: { id: "evt-99" } },
        permissions: ["events.event.view", "events.event.change"],
        expectedTo: "/admin/events/evt-99",
      },
      {
        routeId: "/booking/$roomId",
        pathname: "/booking/room-1",
        params: { roomId: "room-1" },
        loaderData: { room: { id: "room-1" } },
        permissions: ["booking.room.view", "booking.room.change"],
        expectedTo: "/admin/booking/room-1",
      },
      {
        routeId: "/booking/$roomId",
        pathname: "/booking/room-1",
        params: { roomId: "room-1" },
        loaderData: { room: { id: "room-1" } },
        permissions: ["booking.booking.view", "booking.booking.change"],
        expectedTo: "/admin/booking/bookings",
      },
      {
        routeId: "/gallery/$slug",
        pathname: "/gallery/sitz",
        loaderData: { status: "ok", album: { id: "alb-5" } },
        permissions: ["gallery.album.view", "gallery.photo.add"],
        expectedTo: "/admin/gallery/alb-5",
      },
      {
        routeId: "/publications/$slug",
        pathname: "/publications/bladet",
        loaderData: { detail: { collection: { id: "pub-3" } } },
        permissions: ["publications.collection.view", "publications.file.add"],
        expectedTo: "/admin/publications/pub-3",
      },
      {
        routeId: "/archive/documents/$slug",
        pathname: "/archive/documents/minutes",
        loaderData: { collection: { id: "arc-2" } },
        permissions: ["archive.collection.view", "archive.document.add"],
        expectedTo: "/admin/archive/arc-2",
      },
      {
        routeId: "/archive/exams/$slug",
        pathname: "/archive/exams/cs101",
        loaderData: { archive: { id: "ex-11" } },
        permissions: ["exambank.archive.view", "exambank.file.add"],
        expectedTo: "/admin/exams/ex-11",
      },
      {
        routeId: "/polls/$pollId",
        pathname: "/polls/poll-8",
        params: { pollId: "poll-8" },
        loaderData: { question: { id: "poll-8" } },
        permissions: ["polls.poll.view", "polls.poll.change"],
        expectedTo: "/admin/polls/poll-8",
      },
      {
        routeId: "/ctf/$slug/",
        pathname: "/ctf/winter",
        loaderData: { status: "ok", ctf: { id: "ctf-6" } },
        permissions: ["ctf.event.view", "ctf.flag.add"],
        expectedTo: "/admin/ctf/ctf-6",
      },
      {
        routeId: "/attendance/$slug/",
        pathname: "/attendance/annual-meeting",
        loaderData: { event: { id: "att-4" } },
        permissions: ["attendance.event.view", "attendance.event.change"],
        expectedTo: "/admin/attendance/att-4",
      },
      {
        routeId: "/expenses/$claimId",
        pathname: "/expenses/claim-12",
        params: { claimId: "claim-12" },
        loaderData: { status: "ok", claim: { id: "claim-12" } },
        permissions: ["expenses.claim.review"],
        expectedTo: "/admin/expenses/claim-12",
      },
      {
        routeId: "/lucia/$slug",
        pathname: "/lucia/cand-1",
        loaderData: { candidate: { id: "cand-1" } },
        permissions: ["lucia.candidate.view", "lucia.candidate.change"],
        expectedTo: "/admin/lucia/cand-1",
      },
    ];

    for (const testCase of cases) {
      for (const locale of ["en", "sv", "fi"] as const) {
        const target = resolvePublicPageAdminTarget({
          matches: [
            {
              routeId: testCase.routeId,
              params: testCase.params,
              loaderData: testCase.loaderData,
            },
          ],
          pathname: testCase.pathname,
          permissions: testCase.permissions,
          association: ALL_FEATURES,
          locale,
        });
        expect(target?.to, `${testCase.pathname} (${locale})`).toBe(testCase.expectedTo);
        expect(target?.label.length, `${testCase.pathname} label`).toBeGreaterThan(2);
        expect(target?.label.includes("\u2014")).toBe(false);
        expect(target?.title.includes("\u2014")).toBe(false);
      }
    }
  });

  it("links public section indexes and forms to their corresponding admin workbenches", () => {
    const cases: Array<{
      routeId: string;
      pathname: string;
      permissions: PermissionKey[];
      expectedTo: string;
    }> = [
      {
        routeId: "/events/",
        pathname: "/events",
        permissions: ["events.event.view", "events.event.add"],
        expectedTo: "/admin/events",
      },
      {
        routeId: "/news/",
        pathname: "/news",
        permissions: ["news.post.view", "news.post.add"],
        expectedTo: "/admin/news",
      },
      {
        routeId: "/booking/",
        pathname: "/booking",
        permissions: ["booking.room.view", "booking.room.change"],
        expectedTo: "/admin/booking",
      },
      {
        routeId: "/forms",
        pathname: "/forms",
        permissions: ["feedback.settings.change"],
        expectedTo: "/admin/feedback/settings",
      },
      {
        routeId: "/social/harassment",
        pathname: "/social/harassment",
        permissions: ["harassment.recipient.change"],
        expectedTo: "/admin/harassment/recipients",
      },
      {
        routeId: "/klotterplanket",
        pathname: "/klotterplanket",
        permissions: ["klotterplanket.post.view", "klotterplanket.post.delete"],
        expectedTo: "/admin/klotterplanket",
      },
      {
        routeId: "/members/functionaries",
        pathname: "/members/functionaries",
        permissions: ["functionaries.assignment.view", "functionaries.assignment.add"],
        expectedTo: "/admin/functionaries/assignments",
      },
      {
        routeId: "/alumni/signup",
        pathname: "/alumni/signup",
        permissions: ["alumni.submission.view", "alumni.submission.change"],
        expectedTo: "/admin/alumni/submissions",
      },
    ];

    for (const testCase of cases) {
      const target = resolvePublicPageAdminTarget({
        matches: [{ routeId: testCase.routeId }],
        pathname: testCase.pathname,
        permissions: testCase.permissions,
        association: ALL_FEATURES,
        locale: "sv",
      });
      expect(target?.to, testCase.pathname).toBe(testCase.expectedTo);
    }
  });

  it("returns null on a detail route when no record ID was loaded (e.g. not-found state)", () => {
    expect(
      resolvePublicPageAdminTarget({
        matches: [{ routeId: "/events/$slug/", loaderData: undefined }],
        pathname: "/events/non-existent",
        permissions: ALL_PERMISSION_KEYS,
        association: ALL_FEATURES,
        locale: "en",
      }),
    ).toBeNull();
  });

  it("returns null when the association opts out of the contextual page admin edit button", () => {
    const match = [{ routeId: "/events/$slug/", loaderData: { event: { id: "evt_1" } } }];

    expect(
      resolvePublicPageAdminTarget({
        matches: match,
        pathname: "/events/sitz-2026",
        permissions: ALL_PERMISSION_KEYS,
        association: {
          ...ALL_FEATURES,
          header: resolveHeaderConfig({ actions: { pageAdminEdit: false } }),
        },
        locale: "en",
      }),
    ).toBeNull();

    expect(
      resolvePublicPageAdminTarget({
        matches: match,
        pathname: "/events/sitz-2026",
        permissions: ALL_PERMISSION_KEYS,
        association: {
          ...ALL_FEATURES,
          header: resolveHeaderConfig({ showActions: false }),
        },
        locale: "en",
      }),
    ).toBeNull();
  });
});
