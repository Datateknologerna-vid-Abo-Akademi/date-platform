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

  it("returns invalid_reference when addFunctionaryAssignmentAdmin hits a foreign key error", async () => {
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
});

describe("Admin overview and copy regressions", () => {
  it("translates English accurately in Finnish admin copy", () => {
    expect(translateAdminPhrase("English", "fi")).toBe("Englanti");
  });

  it("filters future published_at in admin overview summary queries", async () => {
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
});
