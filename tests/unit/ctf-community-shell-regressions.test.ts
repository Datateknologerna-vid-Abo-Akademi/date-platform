import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sanitizeImageExtension } from "@/components/admin/ckeditor-field";
import { stripHtmlPreview } from "@/components/home/KkAprilFoolsPage";
import { toSafeLinkHref } from "@/components/home/PartnerCarousel";
import { translateAdminPhrase } from "@/features/admin/copy";
import { getAdminOverviewSummary } from "@/features/admin-overview/service";
import {
  addCtfFlag,
  CtfDuplicateSlugError,
  createCtfEvent,
  submitCtfFlagGuess,
  upsertCtfPostMortem,
} from "@/features/ctf/service";
import {
  AddCtfFlagInputSchema,
  CreateCtfEventInputSchema,
  isPostMortemVisible,
  UpdateCtfEventInputSchema,
  UpsertCtfPostMortemInputSchema,
} from "@/features/ctf/validation";
import { addFunctionaryAssignmentAdmin } from "@/features/functionaries/service";
import { MemberAssignmentSchema } from "@/features/functionaries/validation";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { safeDecodeUriComponent } from "@/routes/admin/route";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/platform/database", () => ({ createDb: vi.fn() }));

const ROOT = path.resolve(import.meta.dirname, "../..");

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(createDb).mockReset();
});

describe("CTF validation and first-blood regressions", () => {
  it("validates CTF slugs, date ordering, and rich-text size bounds", () => {
    const valid = CreateCtfEventInputSchema.safeParse({
      slug: "spring-ctf-2026",
      titleSv: "Spring CTF",
      contentSv: "<p>Welcome</p>",
      startDate: "2026-05-01T10:00:00.000Z",
      endDate: "2026-05-02T10:00:00.000Z",
      publishImmediately: true,
    });
    expect(valid.success).toBe(true);

    // Reserved slug "post-mortem" is rejected.
    expect(
      CreateCtfEventInputSchema.safeParse({
        slug: "post-mortem",
        titleSv: "Reserved",
        contentSv: "",
        startDate: "2026-05-01T10:00:00.000Z",
        endDate: "2026-05-02T10:00:00.000Z",
      }).success,
    ).toBe(false);

    // Invalid slug characters are rejected.
    expect(
      CreateCtfEventInputSchema.safeParse({
        slug: "Bad_Slug/2026",
        titleSv: "Bad",
        contentSv: "",
        startDate: "2026-05-01T10:00:00.000Z",
        endDate: "2026-05-02T10:00:00.000Z",
      }).success,
    ).toBe(false);

    // End date before or equal to start date is rejected.
    expect(
      CreateCtfEventInputSchema.safeParse({
        slug: "bad-window",
        titleSv: "Bad window",
        contentSv: "",
        startDate: "2026-05-02T10:00:00.000Z",
        endDate: "2026-05-01T10:00:00.000Z",
      }).success,
    ).toBe(false);

    expect(
      UpdateCtfEventInputSchema.safeParse({
        eventId: "ctf-1",
        startDate: "2026-05-02T10:00:00.000Z",
        endDate: "2026-05-02T10:00:00.000Z",
      }).success,
    ).toBe(false);

    // Rich-text and flag bounds are enforced.
    expect(
      AddCtfFlagInputSchema.safeParse({
        ctfId: "ctf-1",
        slug: "flag-1",
        title: "Flag 1",
        flagValue: "DATE{ok}",
        clues: "x".repeat(50_001),
        solution: "",
      }).success,
    ).toBe(false);

    expect(
      UpsertCtfPostMortemInputSchema.safeParse({
        ctfId: "ctf-1",
        overview: "x".repeat(50_001),
        published: true,
      }).success,
    ).toBe(false);
  });

  it("requires published CTF for post-mortem visibility", () => {
    const endDate = new Date("2026-10-02T12:00:00Z");
    const afterCtf = new Date("2026-10-03T12:00:00Z");

    expect(
      isPostMortemVisible({
        isAuthenticated: true,
        ctf: { endDate, publishedAt: null },
        postMortem: { publishedAt: endDate },
        now: afterCtf,
      }),
    ).toBe(false);

    expect(
      isPostMortemVisible({
        isAuthenticated: true,
        ctf: { endDate, publishedAt: new Date("2026-10-04T12:00:00Z") },
        postMortem: { publishedAt: endDate },
        now: afterCtf,
      }),
    ).toBe(false);
  });

  it("uses atomic SQL first-blood, constant-time compare, rate limiting, and Helsinki time in CTF", () => {
    const ctfService = [
      readSource("src/features/ctf/services/events.ts"),
      readSource("src/features/ctf/services/guesses.ts"),
      readSource("src/features/ctf/services/post-mortem.ts"),
    ].join("\n");
    expect(ctfService).toContain("constantTimeEqualHashedStrings");
    expect(ctfService).toContain("AND solver_id IS NULL");
    expect(ctfService).toContain("AND NOT EXISTS");
    expect(ctfService).toContain("RETURNING id");
    expect(ctfService).toContain("onConflictDoUpdate");
    expect(ctfService).toContain("COALESCE(");

    const ctfServerFns = readSource("src/features/ctf/server-fns.ts");
    expect(ctfServerFns).toContain("consumeD1RateLimit");
    expect(ctfServerFns).toContain('allowEmailLookup: hasPermission(actor, "members.member.view")');

    const flagRoute = readSource("src/routes/ctf/$slug/$flagSlug.tsx");
    expect(flagRoute).toContain("remountDeps: ({ params }) => params");
    expect(flagRoute).toContain("} catch {");

    const ctfIndex = readSource("src/routes/ctf/index.tsx");
    expect(ctfIndex).toContain('timeZone: "Europe/Helsinki"');
    expect(ctfIndex).toContain("pickLocalizedText");

    const ctfNew = readSource("src/routes/admin/ctf.new.tsx");
    expect(ctfNew).toContain("helsinkiLocalToIso");
    expect(ctfNew).toContain("/ctf/<slug>");
    expect(ctfNew).not.toContain("/ctf/&lt;slug&gt;");

    const ctfDetail = readSource("src/routes/admin/ctf.$ctfId.tsx");
    expect(ctfDetail).toContain("helsinkiLocalToIso");
  });

  it("awards first blood atomically via conditional UPDATE ... RETURNING and handles conflicts", async () => {
    const now = new Date("2026-05-01T15:00:00Z");
    const ctfRow = {
      id: "ctf-1",
      slug: "spring-ctf",
      startDate: new Date("2026-05-01T10:00:00Z"),
      endDate: new Date("2026-05-02T10:00:00Z"),
      publishedAt: new Date("2026-05-01T09:00:00Z"),
    };
    const flagRow = {
      id: "flag-1",
      ctfId: "ctf-1",
      slug: "warmup",
      flagValue: "DATE{secret_flag}",
      solverId: null,
    };

    const prepareCalls: Array<{ sql: string; args: unknown[] }> = [];
    const makeEnv = (returnedRows: Array<{ id: string }>) =>
      ({
        ASSOCIATION_ID: "date",
        DB: {
          prepare(sqlText: string) {
            return {
              bind(...args: unknown[]) {
                prepareCalls.push({ sql: sqlText, args });
                return {
                  all: async () => ({ results: returnedRows }),
                };
              },
            };
          },
        },
      }) as unknown as PlatformEnv;

    const mockDb = {
      query: {
        ctfEvents: { findFirst: async () => ctfRow },
        ctfFlags: { findFirst: async () => flagRow },
      },
      insert: () => ({ values: async () => undefined }),
    };
    vi.mocked(createDb).mockReturnValue(mockDb as unknown as ReturnType<typeof createDb>);

    const first = await submitCtfFlagGuess(makeEnv([{ id: "flag-1" }]), {
      ctfSlug: "spring-ctf",
      flagSlug: "warmup",
      userId: "user-1",
      guess: " DATE{secret_flag} ",
      now,
    });
    expect(first).toEqual({ ok: true, correct: true, awardedFirstBlood: true });
    expect(prepareCalls[0]?.sql).toContain("AND solver_id IS NULL");
    expect(prepareCalls[0]?.args).toEqual([
      "user-1",
      now.getTime(),
      "flag-1",
      "ctf-1",
      "ctf-1",
      "user-1",
    ]);

    const second = await submitCtfFlagGuess(makeEnv([]), {
      ctfSlug: "spring-ctf",
      flagSlug: "warmup",
      userId: "user-2",
      guess: "DATE{secret_flag}",
      now,
    });
    expect(second).toEqual({ ok: true, correct: true, awardedFirstBlood: false });

    const wrong = await submitCtfFlagGuess(makeEnv([{ id: "flag-1" }]), {
      ctfSlug: "spring-ctf",
      flagSlug: "warmup",
      userId: "user-3",
      guess: "DATE{wrong}",
      now,
    });
    expect(wrong).toEqual({ ok: true, correct: false, awardedFirstBlood: false });

    // Duplicate slug on createCtfEvent throws typed error.
    vi.mocked(createDb).mockReturnValue({
      insert: () => ({
        values: async () => {
          throw new Error("D1_ERROR: UNIQUE constraint failed: ctf_events.slug");
        },
      }),
    } as unknown as ReturnType<typeof createDb>);
    await expect(
      createCtfEvent(makeEnv([]), {
        slug: "spring-ctf",
        titleSv: "Spring CTF",
        contentSv: "",
        startDate: new Date("2026-05-01T10:00:00Z"),
        endDate: new Date("2026-05-02T10:00:00Z"),
        publishImmediately: true,
      }),
    ).rejects.toBeInstanceOf(CtfDuplicateSlugError);

    // Foreign key error on addCtfFlag and upsertCtfPostMortem returns typed error.
    vi.mocked(createDb).mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => ({
        values: () => {
          const p = Promise.reject(new Error("D1_ERROR: FOREIGN KEY constraint failed"));
          return Object.assign(p, {
            onConflictDoUpdate: async () => {
              throw new Error("D1_ERROR: FOREIGN KEY constraint failed");
            },
          });
        },
      }),
    } as unknown as ReturnType<typeof createDb>);
    await expect(
      addCtfFlag(makeEnv([]), {
        ctfId: "missing-ctf",
        slug: "flag-1",
        title: "Flag 1",
        flagValue: "DATE{x}",
        clues: "",
        solution: "",
      }),
    ).resolves.toEqual({ ok: false, code: "ctf_not_found" });

    vi.mocked(createDb).mockReturnValue({
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: async () => {
            throw new Error("D1_ERROR: FOREIGN KEY constraint failed");
          },
        }),
      }),
    } as unknown as ReturnType<typeof createDb>);
    await expect(
      upsertCtfPostMortem(makeEnv([]), "missing-ctf", { overview: "x", published: true }),
    ).resolves.toEqual({ ok: false, code: "ctf_not_found" });
  });
});

describe("Functionaries and Klotterplanket regressions", () => {
  it("caps member self-assignment year at 3000", () => {
    expect(MemberAssignmentSchema.safeParse({ roleId: "r1", year: 2026 }).success).toBe(true);
    expect(MemberAssignmentSchema.safeParse({ roleId: "r1", year: 3000 }).success).toBe(true);
    expect(MemberAssignmentSchema.safeParse({ roleId: "r1", year: 3001 }).success).toBe(false);
    expect(MemberAssignmentSchema.safeParse({ roleId: "r1", year: 9999 }).success).toBe(false);
  });

  it("guards functionaries email visibility, feature flag, rate limit, and display_name fallback", async () => {
    const funcServerFns = readSource("src/features/functionaries/server-fns.ts");
    expect(funcServerFns).toContain("if (!getAssociationConfig(env).features.functionaries)");
    expect(funcServerFns).toContain(
      'includeMemberEmail: hasPermission(actor, "members.member.view")',
    );
    expect(funcServerFns).toContain("consumeD1RateLimit");

    const funcService = readSource("src/features/functionaries/service.ts");
    expect(funcService).toContain(
      "COALESCE(NULLIF(TRIM(user.name),''),NULLIF(TRIM(user.username),''),'Member')",
    );
    expect(funcService).toContain(
      "eq(functionaryRoles.isTutor, true), eq(functionaryRoles.isBoard, false)",
    );
    expect(funcService).toContain("invalid_reference");

    const assignNew = readSource("src/routes/admin/functionaries.assignments.new.tsx");
    expect(assignNew).toContain("functionaryYear()");

    // Foreign key violation in addFunctionaryAssignmentAdmin returns invalid_reference.
    vi.mocked(createDb).mockReturnValue({
      insert: () => ({
        values: async () => {
          throw new Error("D1_ERROR: FOREIGN KEY constraint failed");
        },
      }),
    } as unknown as ReturnType<typeof createDb>);
    await expect(
      addFunctionaryAssignmentAdmin({ ASSOCIATION_ID: "date", DB: {} } as unknown as PlatformEnv, {
        roleId: "missing-role",
        userId: null,
        displayName: "Ada",
        year: 2026,
      }),
    ).resolves.toEqual({ ok: false, code: "invalid_reference" });
  });

  it("checks klotterplanket feature flag before Turnstile, rate limits posts, and avoids double parsing", () => {
    const klotterServerFns = readSource("src/features/klotterplanket/server-fns.ts");
    const fnStart = klotterServerFns.indexOf("export const createKlotterPostFn");
    const fnEnd = klotterServerFns.indexOf("const KlotterPostsAdminListSchema");
    const body = klotterServerFns.slice(fnStart, fnEnd);

    const featureCheckIdx = body.indexOf("features.klotterplanket");
    const rateLimitIdx = body.indexOf("consumeD1RateLimit");
    const turnstileIdx = body.indexOf("verifyTurnstile");

    expect(featureCheckIdx).toBeGreaterThan(-1);
    expect(rateLimitIdx).toBeGreaterThan(featureCheckIdx);
    expect(turnstileIdx).toBeGreaterThan(rateLimitIdx);
    expect(body).toContain("createKlotterPostValidated");
  });
});

describe("Admin overview and copy regressions", () => {
  it("translates English accurately in Finnish admin copy", () => {
    expect(translateAdminPhrase("English", "fi")).toBe("Englanti");
  });

  it("intersects features with permissions and filters future published_at in admin overview", async () => {
    const overviewServerFns = readSource("src/features/admin-overview/server-fns.ts");
    expect(overviewServerFns).toContain("features.events &&");
    expect(overviewServerFns).toContain("features.ctf &&");
    expect(overviewServerFns).toContain("features.expenses &&");

    const overviewRoute = readSource("src/routes/admin/index.tsx");
    expect(overviewRoute).not.toContain(".getDate()");
    expect(overviewRoute).toContain('day: "numeric"');

    // Verify getAdminOverviewSummary generates typed published_at filters and binds nowMs for
    // eventsPublished, eventsUpcoming, pollsOpen, and ctfPublished.
    const boundCalls: Array<{ sql: string; args: unknown[] }> = [];
    const env = {
      ASSOCIATION_ID: "date",
      DB: {
        prepare(sqlText: string) {
          const stmt = {
            bind(...args: unknown[]) {
              boundCalls.push({ sql: sqlText, args });
              return stmt;
            },
          };
          return stmt;
        },
        async batch() {
          return [{ results: [{}] }, { results: [] }, { results: [] }];
        },
      },
    } as unknown as PlatformEnv;

    const nowMs = 1_780_000_000_000;
    await getAdminOverviewSummary(
      env,
      {
        events: true,
        news: false,
        pages: false,
        gallery: false,
        archive: false,
        exambank: false,
        polls: true,
        booking: false,
        ctf: true,
        alumni: false,
        members: false,
        expenses: false,
      },
      nowMs,
    );
    const countSql = boundCalls[0]?.sql ?? "";
    expect(countSql).toContain("FROM events WHERE published_at IS NOT NULL AND published_at <= ?");
    expect(countSql).toContain(
      "FROM poll_questions WHERE ended = 0 AND published_at IS NOT NULL AND published_at <= ?",
    );
    expect(countSql).toContain(
      "FROM ctf_events WHERE published_at IS NOT NULL AND published_at <= ?",
    );
    expect(boundCalls[0]?.args).toEqual([nowMs, nowMs, nowMs, nowMs]);
  });
});

describe("Shared frontend shell and component regressions", () => {
  it("decodes URI segments safely without throwing on malformed percent-encoding", () => {
    expect(safeDecodeUriComponent("hello%20world")).toBe("hello world");
    expect(safeDecodeUriComponent("%E0%A4%A")).toBe("%E0%A4%A");
    expect(safeDecodeUriComponent("%ZZ")).toBe("%ZZ");
  });

  it("sanitizes CKEditor image upload extensions", () => {
    expect(sanitizeImageExtension("photo.JPG")).toBe("jpg");
    expect(sanitizeImageExtension("image.webp")).toBe("webp");
    expect(sanitizeImageExtension("no-extension")).toBe("png");
    expect(sanitizeImageExtension("evil.png?x=1")).toBe("png");
    expect(sanitizeImageExtension("bad.svg/../../etc")).toBe("png");
    expect(sanitizeImageExtension("bad.html")).toBe("png");
    expect(sanitizeImageExtension("trailing.")).toBe("png");
  });

  it("validates rendered link href schemes safely", () => {
    expect(toSafeLinkHref("https://example.org/path")).toBe("https://example.org/path");
    expect(toSafeLinkHref("http://example.org")).toBe("http://example.org/");
    expect(toSafeLinkHref("/events/spring-party")).toBe("/events/spring-party");

    expect(toSafeLinkHref("javascript:alert(1)")).toBeNull();
    expect(toSafeLinkHref("JAVASCRIPT:alert(1)")).toBeNull();
    expect(toSafeLinkHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(toSafeLinkHref("//evil.example/phish")).toBeNull();
    expect(toSafeLinkHref("/\\evil.example/phish")).toBeNull();
    expect(toSafeLinkHref("/path\\with\\backslash")).toBeNull();
    expect(toSafeLinkHref("https://example.org/\nHeader: injected")).toBeNull();
    expect(toSafeLinkHref("")).toBeNull();
    expect(toSafeLinkHref(null)).toBeNull();
  });

  it("decodes HTML entities in KkAprilFoolsPage stripHtmlPreview", () => {
    expect(
      stripHtmlPreview("<p>Hej&nbsp;&amp;&nbsp;v&auml;lkommen &#x2605; &#39;test&#39;</p>"),
    ).toBe("Hej & välkommen ★ 'test'");
    expect(stripHtmlPreview("<script>alert(1)</script><p>Safe &lt;ok&gt;</p>")).toBe("Safe <ok>");
  });

  it("verifies structural fixes in picker, root, admin layout, ckeditor, news, calendar, and lunch widget", () => {
    const picker = readSource("src/components/forms/date-time-picker.tsx");
    expect(picker).toContain('mode === "time" || mode === "datetime" ? 60 : undefined');

    const root = readSource("src/routes/__root.tsx");
    expect(root).toContain("shouldReload:");
    expect(root).toContain("clientRootLoadedForAdmin");
    expect(root).not.toContain('<main className="min-h-screen w-full flex-1">');

    const adminRoute = readSource("src/routes/admin/route.tsx");
    expect(adminRoute).toContain("safeDecodeUriComponent(segment)");
    expect(adminRoute).toContain("location.searchStr");

    const ckeditor = readSource("src/components/admin/ckeditor-field.tsx");
    expect(ckeditor).toContain("if (instance.getData() !== initial.current)");
    expect(ckeditor).toContain("instance.setData(initial.current)");

    const newsContent = readSource("src/components/news/NewsContent.tsx");
    expect(newsContent).toContain("<RichHtmlContent html={excerpt} alreadySanitized />");

    const calendar = readSource("src/components/home/EventCalendar.tsx");
    expect(calendar).not.toContain("helsinkiDateKey(new Date())");
    expect(calendar).toContain("helsinkiDateKey(nowMs)");

    const lunch = readSource("src/components/home/LunchWidget.tsx");
    expect(lunch).not.toContain("student.js");
    expect(lunch).not.toContain("<iframe");
    expect(lunch).toContain("https://lunchmenu.fi/");
  });
});
