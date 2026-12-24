import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getAdminFeatureForPath, getPublicFeatureForPath } from "@/platform/features";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_DIR = path.join(ROOT, "src");

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "paraglide") continue;
      results.push(...walkSourceFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function serverFnBodies(fileContents: string): Map<string, string> {
  const names = new Map<string, string>();
  const pattern = /^export const (\w+) = createServerFn\(\{\s*method:\s*"(GET|POST)"\s*,?\s*\}\)/gm;
  const matches = [...fileContents.matchAll(pattern)];
  matches.forEach((match, index) => {
    const name = match[1];
    if (!name) return;
    const start = match.index ?? 0;
    const end = matches[index + 1]?.index ?? fileContents.length;
    names.set(name, fileContents.slice(start, end));
  });
  return names;
}

const REMOVED_SERVER_FNS = [
  "isBookingEnabledFn",
  "isAlumniEnabledFn",
  "getAgentAccessAdminOverviewFn",
  "listAlumniRecipientsAdminFn",
  "listArchiveCollectionsAdminFn",
  "listArchiveDocumentsAdminFn",
  "listBillingAdminFn",
  "listBookableRoomsAdminFn",
  "listRoomBookingsAdminFn",
  "listFeedbackSubmissionsAdminFn",
  "getFeedbackAdminConfigFn",
  "listGalleryAlbumsAdminFn",
  "listGalleryPhotosAdminFn",
  "listMembershipTypesAdminFn",
  "listSubscriptionsAdminFn",
  "listSubscriptionPaymentsAdminFn",
  "listPublishedNewsFn",
  "getPublishedNewsBySlugFn",
  "getHomepageWidgetsFn",
  "listPollsAdminFn",
  "listPublicationCollectionsAdminFn",
  "listPublicationsInCollectionAdminFn",
  "getCurrentSessionFn",
  "listPermissionCatalogueFn",
  "listAdminAuditLogFn",
];

describe("Route loader and feature gate invariants", () => {
  it("removes redundant feature flag RPCs and orphaned unpaginated admin server functions", () => {
    const sources = walkSourceFiles(SRC_DIR).map((file) => ({
      file: path.relative(ROOT, file),
      content: fs.readFileSync(file, "utf8"),
    }));
    const violations: string[] = [];
    for (const name of REMOVED_SERVER_FNS) {
      const pattern = new RegExp(`\\b${name}\\b`);
      for (const source of sources) {
        if (pattern.test(source.content)) {
          violations.push(`${source.file}: ${name}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps feature flag enforcement in public booking and alumni server functions", () => {
    const booking = serverFnBodies(readSource("src/features/booking/server-fns.ts"));
    const bookingFns = [
      "listBookableRoomsFn",
      "unlockRoomFn",
      "getRoomBookingPageFn",
      "createRoomBookingFn",
      "listMyBookingsFn",
      "updateMyBookingFn",
      "cancelMyBookingFn",
      "lookupBookingByCancelCodeFn",
      "updateBookingByCancelCodeFn",
      "cancelBookingByCancelCodeFn",
    ];
    for (const name of bookingFns) {
      expect(booking.get(name), name).toContain("features.booking");
    }

    const alumni = serverFnBodies(readSource("src/features/alumni/server-fns.ts"));
    const alumniFns = [
      "submitAlumniSignupFn",
      "requestAlumniUpdateFn",
      "getAlumniUpdateTokenFn",
      "submitAlumniUpdateFn",
    ];
    for (const name of alumniFns) {
      expect(alumni.get(name), name).toContain("features.alumni");
    }
  });

  it("folds disabled feature and token lookup state into the alumni update token call", () => {
    const alumni = readSource("src/features/alumni/server-fns.ts");
    expect(alumni).toContain('return { status: "disabled" as const };');
    expect(alumni).toContain('status: "not_found" as const');
    expect(alumni).toContain('status: "ok" as const');

    const tokenRoute = readSource("src/routes/alumni/update/$token.tsx");
    expect(tokenRoute).toContain('if (result.status === "disabled")');
    expect(tokenRoute).toContain('if (result.status === "not_found")');
    expect(tokenRoute).toContain("throw notFound()");
    expect(tokenRoute).toContain('throw redirect({ to: "/alumni/update" })');
  });

  it("keeps my bookings 404 before auth redirects when booking is disabled", () => {
    const mineRoute = readSource("src/routes/booking/mine.tsx");
    expect(mineRoute).toContain("if (!result.enabled) throw notFound();");
    const booking = serverFnBodies(readSource("src/features/booking/server-fns.ts"));
    expect(booking.get("listMyBookingsFn")).toContain("features.booking");
  });

  it("parallelizes admin event detail and news detail loader reads with Promise.all", () => {
    const eventsRoute = readSource("src/routes/admin/events.$eventId.tsx");
    const eventsLoader = eventsRoute.slice(
      eventsRoute.indexOf("loader: async"),
      eventsRoute.indexOf("component: AdminEventEditPage"),
    );
    const eventsPromiseAll = eventsLoader.indexOf("Promise.all([");
    const eventsNotFound = eventsLoader.indexOf("if (!event) throw notFound()");
    expect(eventsPromiseAll).toBeGreaterThanOrEqual(0);
    expect(eventsNotFound).toBeGreaterThan(eventsPromiseAll);
    for (const name of [
      "getAdminEventFn",
      "listAdminEventParentOptionsFn",
      "listEventRegistrationFieldsAdminFn",
      "listAdminEventAttendeesPageFn",
    ]) {
      const callIndex = eventsLoader.indexOf(name);
      expect(callIndex, name).toBeGreaterThan(eventsPromiseAll);
      expect(callIndex, name).toBeLessThan(eventsNotFound);
    }

    const newsRoute = readSource("src/routes/admin/news.$postId.tsx");
    const newsLoader = newsRoute.slice(
      newsRoute.indexOf("loader: async"),
      newsRoute.indexOf("component: AdminNewsDetailPage"),
    );
    const newsPromiseAll = newsLoader.indexOf("Promise.all([");
    const newsNotFound = newsLoader.indexOf("if (!post) throw notFound()");
    expect(newsPromiseAll).toBeGreaterThanOrEqual(0);
    expect(newsNotFound).toBeGreaterThan(newsPromiseAll);
    for (const name of ["getNewsPostAdminFn", "listNewsCategoriesAdminFn"]) {
      const callIndex = newsLoader.indexOf(name);
      expect(callIndex, name).toBeGreaterThan(newsPromiseAll);
      expect(callIndex, name).toBeLessThan(newsNotFound);
    }
  });

  it("covers every public and admin feature route in platform feature routing", () => {
    const routesDir = path.join(SRC_DIR, "routes");
    const routeFiles = walkSourceFiles(routesDir).map((file) =>
      path.relative(routesDir, file).replace(/\\/g, "/"),
    );

    const corePublicRoutes = new Set([
      "/",
      "/archive",
      "/equality-plan",
      "/login",
      "/forgot-password",
      "/reset-password",
      "/oauth/authorize",
      "/members/profile",
      "/members/security",
      "/members/cert",
      "/members/verify-email",
      "/members/agent-access",
      "/members/agent-access/handles",
    ]);
    const coreAdminSections = new Set([
      "index",
      "route",
      "feature-disabled",
      "members",
      "membership-types",
      "subscriptions",
      "payments",
      "settings",
    ]);

    const ungatedPublic: string[] = [];
    const ungatedAdmin: string[] = [];

    for (const rel of routeFiles) {
      if (rel === "__root.tsx") continue;
      // Server API routes enforce feature flags directly inside their handlers and return JSON 404s.
      if (rel.startsWith("api/")) continue;
      if (rel.startsWith("admin/")) {
        const rest = rel.slice("admin/".length).replace(/\.tsx$/, "");
        const section = rest.split(".")[0] ?? "";
        if (coreAdminSections.has(section)) continue;
        if (!getAdminFeatureForPath(`/admin/${section}`)) {
          ungatedAdmin.push(rel);
        }
        continue;
      }

      const routePath = `/${rel
        .replace(/\.tsx$/, "")
        .replace(/\/index$/, "")
        .replace(/^index$/, "")
        .replace(/_\./g, "/")
        .replace(/\./g, "/")
        .replace(/\$[^/]+/g, "sample")}`;
      const normalized = routePath.replace(/\/+$/, "") || "/";
      if (corePublicRoutes.has(normalized)) continue;
      if (!getPublicFeatureForPath(normalized)) {
        ungatedPublic.push(`${rel} -> ${normalized}`);
      }
    }

    expect(ungatedPublic).toEqual([]);
    expect(ungatedAdmin).toEqual([]);
  });

  it("enforces feature flags on public server functions and Lucia/Events entrypoints", () => {
    const expectedChecks: Array<[string, string, string[]]> = [
      [
        "src/features/lucia/server-fns.ts",
        "lucia",
        [
          "getLuciaIndexStateFn",
          "listLuciaCandidatesFn",
          "getLuciaCandidateFn",
          "saveLuciaCandidateFn",
          "deleteLuciaCandidateFn",
        ],
      ],
      [
        "src/features/exambank/server-fns.ts",
        "exambank",
        [
          "getExamBankOverviewFn",
          "getExamBankAccessFn",
          "getExamArchiveFn",
          "getExamArchiveUploadContextFn",
          "unlockExamBankFn",
          "createPublicExamArchiveFn",
          "addPublicExamFileFn",
        ],
      ],
      [
        "src/features/events/server-fns.ts",
        "events",
        [
          "listPublishedEventsFn",
          "getEventBySlugFn",
          "unlockEventPasscodeFn",
          "registerForEventFn",
          "requestManagementLinkFn",
          "getEventManagementRequestFn",
          "getManagedRegistrationFn",
          "updateManagedRegistrationFn",
          "cancelManagedRegistrationFn",
        ],
      ],
      [
        "src/features/publications/server-fns.ts",
        "publications",
        [
          "listPublicationCollectionsFn",
          "getPublicationCollectionFn",
          "unlockPublicationCollectionFn",
        ],
      ],
      [
        "src/features/ctf/server-fns.ts",
        "ctf",
        [
          "listCtfEventsFn",
          "getCtfFn",
          "getCtfFlagFn",
          "submitFlagGuessFn",
          "listPostMortemsFn",
          "getPostMortemFn",
        ],
      ],
      [
        "src/features/gallery/server-fns.ts",
        "gallery",
        ["listGalleryAlbumsFn", "getGalleryAlbumFn", "getGalleryUploadAccessFn"],
      ],
      [
        "src/features/members/server-fns.ts",
        "membersSignup",
        ["getSignupOptionsFn", "signupMemberFn"],
      ],
    ];

    for (const [file, feature, fns] of expectedChecks) {
      const bodies = serverFnBodies(readSource(file));
      for (const name of fns) {
        const body = bodies.get(name) ?? "";
        expect(
          body.includes(`features.${feature}`) || body.includes(`"${feature}"`),
          `${file}:${name} must enforce ${feature}`,
        ).toBe(true);
      }
    }

    const luciaIndex = readSource("src/routes/lucia/index.tsx");
    expect(luciaIndex).toContain("getLuciaIndexStateFn");
    expect(luciaIndex).toContain("throw notFound()");

    const serverEntry = readSource("src/server.ts");
    expect(serverEntry).toContain("if (!assoc.features.events)");
    expect(serverEntry).toContain("if (!assoc.features.attendance)");
  });
});
