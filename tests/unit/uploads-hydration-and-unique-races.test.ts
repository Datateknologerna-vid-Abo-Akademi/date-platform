import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAprilCalendarRows } from "@/components/home/KkAprilFoolsPage";
import { emptyAttendanceEventDraft } from "@/features/attendance/AttendanceEventFields";
import { emptyBillingConfigDraft } from "@/features/billing/BillingConfigFields";
import { addFunctionaryAssignmentAdmin } from "@/features/functionaries/service";
import { emptyGalleryAlbumDraft } from "@/features/gallery/GalleryAlbumFields";
import { addHarassmentRecipient } from "@/features/harassment/service";
import { saveLuciaCandidate } from "@/features/lucia/service";
import {
  createMembershipTypeAdmin,
  updateMembershipTypeAdmin,
} from "@/features/members/products-service";
import { uploadFileToStorage } from "@/lib/uploads";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { parseArgs } from "../../scripts/lib/parse-args.mjs";

vi.mock("@/platform/database", () => ({ createDb: vi.fn() }));
vi.mock("cloudflare:workers", () => ({ env: {} }));

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.mocked(createDb).mockReset();
});

type FetchCall = { url: string; init: RequestInit | undefined };

function inputUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function mockUploadFetch(options: {
  presignStatus?: number;
  putStatus?: number;
  finalizeStatus?: number;
  finalizeUrl?: string | null;
}): FetchCall[] {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = inputUrl(input);
    calls.push({ url, init });
    if (url === "/api/v1/uploads/presign") {
      if (options.presignStatus && options.presignStatus >= 400) {
        return new Response(JSON.stringify({ error: "presign failed" }), {
          status: options.presignStatus,
        });
      }
      return new Response(
        JSON.stringify({ url: "https://storage.example/upload-target", uploadToken: "token-1" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url === "https://storage.example/upload-target") {
      if (options.putStatus && options.putStatus >= 400) {
        return new Response(null, { status: options.putStatus });
      }
      return new Response(null, { status: 200 });
    }
    if (url === "/api/v1/uploads/finalize") {
      if (options.finalizeStatus && options.finalizeStatus >= 400) {
        return new Response(JSON.stringify({ error: "finalize failed" }), {
          status: options.finalizeStatus,
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          storageKey: "gallery/2026/album/photo.jpg",
          ...(options.finalizeUrl ? { url: options.finalizeUrl } : {}),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  return calls;
}

describe("shared browser upload helper", () => {
  it("runs presign, PUT, and finalize with the request fields and returns key and URL", async () => {
    const calls = mockUploadFetch({ finalizeUrl: "https://media.example/public/photo.jpg" });
    const file = new File(["photo-bytes"], "photo.jpg", { type: "image/jpeg" });
    const result = await uploadFileToStorage({
      scope: "gallery",
      relativeKey: "gallery/2026/album/photo.jpg",
      contentType: "image/jpeg",
      file,
      errors: {
        presign: "Could not prepare the photo upload.",
        put: "Could not upload the photo.",
        finalize: "Could not confirm the photo upload.",
      },
    });

    expect(result).toEqual({
      storageKey: "gallery/2026/album/photo.jpg",
      url: "https://media.example/public/photo.jpg",
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toBe("/api/v1/uploads/presign");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      scope: "gallery",
      relativeKey: "gallery/2026/album/photo.jpg",
      contentType: "image/jpeg",
      sizeBytes: file.size,
    });
    expect(calls[1]?.url).toBe("https://storage.example/upload-target");
    expect(calls[1]?.init?.method).toBe("PUT");
    expect(calls[1]?.init?.headers).toEqual({ "Content-Type": "image/jpeg" });
    expect(calls[1]?.init?.body).toBe(file);
    expect(calls[2]?.url).toBe("/api/v1/uploads/finalize");
    expect(calls[2]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[2]?.init?.body))).toEqual({ uploadToken: "token-1" });
  });

  it("returns a null URL when finalize omits the public media URL", async () => {
    mockUploadFetch({});
    const file = new File(["receipt"], "receipt.pdf", { type: "application/pdf" });
    await expect(
      uploadFileToStorage({
        scope: "expenses",
        relativeKey: "expenses/receipts/receipt.pdf",
        contentType: "application/pdf",
        file,
        errors: { presign: "p", put: "u", finalize: "f" },
      }),
    ).resolves.toEqual({
      storageKey: "gallery/2026/album/photo.jpg",
      url: null,
    });
  });

  it("throws the caller's message and stops at the failing stage", async () => {
    const file = new File(["data"], "file.bin", { type: "application/octet-stream" });
    const errors = { presign: "prepare failed", put: "upload failed", finalize: "confirm failed" };
    const base = {
      relativeKey: "exambank/archive/file.pdf",
      contentType: "application/pdf",
      file,
      errors,
    };

    const presignCalls = mockUploadFetch({ presignStatus: 403 });
    await expect(uploadFileToStorage({ ...base, scope: "exambank" })).rejects.toThrow(
      "prepare failed",
    );
    expect(presignCalls).toHaveLength(1);

    const putCalls = mockUploadFetch({ putStatus: 500 });
    await expect(uploadFileToStorage({ ...base, scope: "exambank" })).rejects.toThrow(
      "upload failed",
    );
    expect(putCalls).toHaveLength(2);

    const finalizeCalls = mockUploadFetch({ finalizeStatus: 503 });
    await expect(uploadFileToStorage({ ...base, scope: "exambank" })).rejects.toThrow(
      "confirm failed",
    );
    expect(finalizeCalls).toHaveLength(3);
  });
});

describe("shared script parseArgs helper", () => {
  it("parses values, flags, and values starting with --", () => {
    expect(
      parseArgs([
        "--target",
        "qa",
        "--dry-run",
        "--out",
        "file.sql",
        "--flag",
        "--empty",
        "--next",
      ]),
    ).toEqual({
      target: "qa",
      "dry-run": true,
      out: "file.sql",
      flag: true,
      empty: true,
      next: true,
    });
    expect(parseArgs(["ignored", "--key", "--value", "--last", "x"])).toEqual({
      key: true,
      value: true,
      last: "x",
    });
    expect(parseArgs([])).toEqual({});
  });
});

describe("hydration-safe draft defaults and April calendar", () => {
  it("derives draft defaults from explicit clock values", () => {
    const attendance = emptyAttendanceEventDraft(Date.UTC(2026, 0, 15, 12, 0));
    expect(attendance.startAt).toBe("2026-01-15T14:00");
    expect(attendance.endAt).toBe("");

    const billing = emptyBillingConfigDraft("", Date.UTC(2026, 11, 17, 10, 0));
    expect(billing.dueDate).toBe("2026-12-31");

    const album = emptyGalleryAlbumDraft(2026);
    expect(album.year).toBe("2026");
    expect(album.slug).toBe("");
    expect(album.membersOnly).toBe(true);
  });

  it("builds the April Fools calendar from the supplied loader clock", () => {
    const calendar = buildAprilCalendarRows(Date.UTC(2026, 5, 1));
    expect(calendar.year).toBe(2026);
    expect(calendar.weeks).toHaveLength(5);
    expect(calendar.weeks[0]?.days.map((cell) => cell.day)).toEqual([null, null, 1, 2, 3, 4, 5]);
    expect(calendar.weeks[4]?.days.map((cell) => cell.day)).toEqual([
      27,
      28,
      29,
      30,
      null,
      null,
      null,
    ]);
  });
});

describe("unique constraint races return typed duplicate results", () => {
  const env = { ASSOCIATION_ID: "date", DB: {} } as unknown as PlatformEnv;

  function uniqueError(constraint: string): Error {
    return new Error(`D1_ERROR: UNIQUE constraint failed: ${constraint}`);
  }

  function primeWriteFailure(options: {
    selectRows?: unknown[];
    writeError?: Error;
    updateRows?: unknown[];
  }) {
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => options.selectRows ?? [],
          }),
        }),
      }),
      insert: () => ({
        values: async () => {
          if (options.writeError) throw options.writeError;
        },
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => {
              if (options.writeError) throw options.writeError;
              return options.updateRows ?? [];
            },
          }),
        }),
      }),
    };
    vi.mocked(createDb).mockReturnValue(db as unknown as ReturnType<typeof createDb>);
  }

  it("maps recipient and candidate unique writes to existing duplicate codes", async () => {
    primeWriteFailure({
      selectRows: [],
      writeError: uniqueError("harassment_recipients.email"),
    });
    await expect(addHarassmentRecipient(env, "person@example.test")).resolves.toEqual({
      ok: false,
      code: "duplicate_email",
    });

    primeWriteFailure({
      selectRows: [],
      writeError: uniqueError("lucia_candidates.slug"),
    });
    await expect(
      saveLuciaCandidate(env, {
        slug: "candidate-1",
        title: "Candidate",
        content: "",
        imgUrl: "",
        pollUrl: "",
        published: true,
      }),
    ).resolves.toEqual({ ok: false, code: "duplicate_slug" });
  });

  it("maps membership type create and update unique writes to duplicate_name", async () => {
    primeWriteFailure({
      selectRows: [],
      writeError: uniqueError("membership_types.name"),
    });
    await expect(
      createMembershipTypeAdmin(env, { name: "Ordinary", permissionProfile: "ordinary" }),
    ).resolves.toEqual({ ok: false, code: "duplicate_name" });

    primeWriteFailure({
      selectRows: [],
      writeError: uniqueError("membership_types.name"),
    });
    await expect(
      updateMembershipTypeAdmin(env, "type-1", {
        name: "Ordinary",
        permissionProfile: "ordinary",
      }),
    ).resolves.toEqual({ ok: false, code: "duplicate_name" });

    primeWriteFailure({ selectRows: [], updateRows: [] });
    await expect(
      updateMembershipTypeAdmin(env, "missing", {
        name: "Ordinary",
        permissionProfile: "ordinary",
      }),
    ).resolves.toEqual({ ok: false, code: "not_found" });
  });

  it("maps functionary assignment unique writes to duplicate_assignment", async () => {
    primeWriteFailure({
      writeError: uniqueError(
        "functionary_assignments.user_id, functionary_assignments.role_id, functionary_assignments.year",
      ),
    });
    await expect(
      addFunctionaryAssignmentAdmin(env, {
        roleId: "role-1",
        userId: "user-1",
        displayName: "Member",
        year: 2026,
      }),
    ).resolves.toEqual({ ok: false, code: "duplicate_assignment" });
  });

  it("treats wrapped Drizzle unique errors as duplicates", async () => {
    const wrapped = new Error("DrizzleQueryError", {
      cause: uniqueError("membership_types.name"),
    });
    primeWriteFailure({ selectRows: [], writeError: wrapped });
    await expect(
      createMembershipTypeAdmin(env, { name: "Ordinary", permissionProfile: "ordinary" }),
    ).resolves.toEqual({ ok: false, code: "duplicate_name" });
  });
});
