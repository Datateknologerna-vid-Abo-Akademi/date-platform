import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { handlePublicationFileRequest } from "@/api/routes/publications";
import { publicationCollections, publications } from "@/features/publications/schema";
import {
  addPublicationAdmin,
  listPublicationsInCollectionAdminPage,
  listVisiblePublicationCollections,
  updatePublicationAdmin,
} from "@/features/publications/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const ORIGINAL_FETCH = globalThis.fetch;

describe("Publications Wave 3B parity (Range streaming, visible-issue filtering, issue publishedAt)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
    const day = 86_400_000;

    await db.insert(publicationCollections).values([
      {
        id: "w3b_col_open",
        slug: "w3b-open",
        titleSv: "Open Journal",
        accessMode: "public",
        isActive: true,
        sortOrder: 1,
        createdAt: new Date(now),
      },
      {
        id: "w3b_col_empty",
        slug: "w3b-empty",
        titleSv: "Empty Collection",
        accessMode: "public",
        isActive: true,
        sortOrder: 2,
        createdAt: new Date(now),
      },
      {
        id: "w3b_col_hidden_only",
        slug: "w3b-hidden-only",
        titleSv: "Hidden Issues Only",
        accessMode: "public",
        isActive: true,
        sortOrder: 3,
        createdAt: new Date(now),
      },
      {
        id: "w3b_col_future_only",
        slug: "w3b-future-only",
        titleSv: "Future Issues Only",
        accessMode: "public",
        isActive: true,
        sortOrder: 4,
        createdAt: new Date(now),
      },
      {
        id: "w3b_col_login_issues",
        slug: "w3b-login-issues",
        titleSv: "Member Issues Only",
        accessMode: "public",
        isActive: true,
        sortOrder: 5,
        createdAt: new Date(now),
      },
    ]);

    await db.insert(publications).values([
      {
        id: "w3b_pub_open",
        collectionId: "w3b_col_open",
        slug: "w3b-open-1",
        titleSv: "Open Issue 1",
        storageKey: "publications/w3b-open-1.pdf",
        isPublic: true,
        requiresLogin: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "w3b_pub_hidden",
        collectionId: "w3b_col_hidden_only",
        slug: "w3b-hidden-1",
        titleSv: "Hidden Issue",
        storageKey: "publications/w3b-hidden-1.pdf",
        isPublic: false,
        requiresLogin: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "w3b_pub_future",
        collectionId: "w3b_col_future_only",
        slug: "w3b-future-1",
        titleSv: "Future Issue",
        storageKey: "publications/w3b-future-1.pdf",
        isPublic: true,
        requiresLogin: false,
        publishedAt: new Date(now + 7 * day),
        createdAt: new Date(now),
      },
      {
        id: "w3b_pub_member_only",
        collectionId: "w3b_col_login_issues",
        slug: "w3b-member-1",
        titleSv: "Member Issue",
        storageKey: "publications/w3b-member-1.pdf",
        isPublic: true,
        requiresLogin: true,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
    ]);
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    vi.restoreAllMocks();
  });

  it("filters collections with 0 visible published issues for anonymous/member users while keeping them for admins", async () => {
    const memberActor: AuthActor = {
      id: "w3b_member",
      isActive: true,
      isSuperuser: false,
      staffGroups: [],
      permissionProfile: "ordinary",
      hasActiveSubscription: false,
      archiveAccessEligible: false,
      twoFactorVerified: false,
    };

    const adminActor: AuthActor = {
      ...memberActor,
      id: "w3b_admin",
      permissions: new Set(["publications.collection.view"]),
    };

    const anonSlugs = (await listVisiblePublicationCollections(testEnv, null)).map((c) => c.slug);
    expect(anonSlugs).toContain("w3b-open");
    expect(anonSlugs).not.toContain("w3b-empty");
    expect(anonSlugs).not.toContain("w3b-hidden-only");
    expect(anonSlugs).not.toContain("w3b-future-only");
    expect(anonSlugs).not.toContain("w3b-login-issues");

    const memberSlugs = (await listVisiblePublicationCollections(testEnv, memberActor)).map(
      (c) => c.slug,
    );
    expect(memberSlugs).toContain("w3b-open");
    expect(memberSlugs).toContain("w3b-login-issues");
    expect(memberSlugs).not.toContain("w3b-empty");
    expect(memberSlugs).not.toContain("w3b-hidden-only");
    expect(memberSlugs).not.toContain("w3b-future-only");

    const adminSlugs = (await listVisiblePublicationCollections(testEnv, adminActor)).map(
      (c) => c.slug,
    );
    expect(adminSlugs).toContain("w3b-open");
    expect(adminSlugs).toContain("w3b-empty");
    expect(adminSlugs).toContain("w3b-hidden-only");
    expect(adminSlugs).toContain("w3b-future-only");
    expect(adminSlugs).toContain("w3b-login-issues");
  });

  it("supports custom publishedAt dates on issue creation and editing", async () => {
    const backIssueDate = new Date("2019-03-14T22:00:00.000Z");
    const added = await addPublicationAdmin(testEnv, {
      collectionId: "w3b_col_open",
      slug: "w3b-back-issue-2019",
      titleSv: "Back Issue 2019",
      storageKey: "publications/w3b-2019.pdf",
      publishedAt: backIssueDate,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) throw new Error("addPublicationAdmin failed");

    const beforeUpdate = await listPublicationsInCollectionAdminPage(testEnv, "w3b_col_open");
    const slugsBefore = beforeUpdate.items.map((item) => item.slug);
    expect(slugsBefore.indexOf("w3b-open-1")).toBeLessThan(
      slugsBefore.indexOf("w3b-back-issue-2019"),
    );
    const createdRow = beforeUpdate.items.find((item) => item.id === added.id);
    expect(createdRow?.publishedAt.toISOString()).toBe(backIssueDate.toISOString());

    // Promote the back issue date above w3b-open-1 and verify ordering updates
    const promotedDate = new Date(Date.now() - 60_000);
    const updated = await updatePublicationAdmin(testEnv, added.id, {
      publishedAt: promotedDate,
    });
    expect(updated).toEqual({ ok: true });

    const afterUpdate = await listPublicationsInCollectionAdminPage(testEnv, "w3b_col_open");
    const slugsAfter = afterUpdate.items.map((item) => item.slug);
    expect(slugsAfter.indexOf("w3b-back-issue-2019")).toBeLessThan(
      slugsAfter.indexOf("w3b-open-1"),
    );
  });

  it("supports HEAD metadata, HTTP Range 206 streaming, full-body fallback slicing, and 416 responses", async () => {
    const sampleBytes = new TextEncoder().encode("%PDF-1.7-ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    const storageEnv: PlatformEnv = {
      ...testEnv,
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_REGION: "eu-central-003",
      B2_PUBLIC_BUCKET: "date-public",
      B2_PRIVATE_BUCKET: "date-private",
      B2_PUBLIC_PREFIX: "date/public",
      B2_PRIVATE_PREFIX: "date/media",
      B2_ACCESS_KEY_ID: "test-key",
      B2_SECRET_ACCESS_KEY: "test-secret",
    };

    const mockedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      const method = (init?.method ?? req.method).toUpperCase();
      const range =
        (init?.headers instanceof Headers
          ? init.headers.get("range")
          : init?.headers && !Array.isArray(init.headers)
            ? ((init.headers as Record<string, string>).Range ??
              (init.headers as Record<string, string>).range)
            : null) ?? req.headers.get("range");

      if (method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Length": String(sampleBytes.byteLength),
            ETag: '"w3b-etag-1"',
          },
        });
      }

      if (range === "bytes=0-8") {
        const slice = sampleBytes.subarray(0, 9);
        return new Response(slice, {
          status: 206,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Range": `bytes 0-8/${sampleBytes.byteLength}`,
            "Content-Length": String(slice.byteLength),
            ETag: '"w3b-etag-1"',
          },
        });
      }

      if (range === "bytes=999-1000") {
        return new Response(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${sampleBytes.byteLength}`,
          },
        });
      }

      // Simulate an upstream that ignores Range for bytes=9-14 and returns 200 full body
      return new Response(sampleBytes, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(sampleBytes.byteLength),
          ETag: '"w3b-etag-1"',
        },
      });
    });

    globalThis.fetch = mockedFetch as unknown as typeof fetch;

    const decodeBody = async (res: Response) => new TextDecoder().decode(await res.arrayBuffer());

    // 1. HEAD probe returns metadata + Accept-Ranges without body
    const headRes = await handlePublicationFileRequest(
      new Request("http://localhost/api/v1/publications/w3b-open/w3b-open-1/file", {
        method: "HEAD",
      }),
      storageEnv,
      "w3b-open",
      "w3b-open-1",
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("accept-ranges")).toBe("bytes");
    expect(headRes.headers.get("content-type")).toBe("application/pdf");
    expect(headRes.headers.get("content-length")).toBe(String(sampleBytes.byteLength));
    expect(headRes.headers.get("etag")).toBe('"w3b-etag-1"');
    expect(await decodeBody(headRes)).toBe("");

    // 2. Direct 206 byte-range pass-through from B2
    const rangeRes = await handlePublicationFileRequest(
      new Request("http://localhost/api/v1/publications/w3b-open/w3b-open-1/file", {
        method: "GET",
        headers: { Range: "bytes=0-8" },
      }),
      storageEnv,
      "w3b-open",
      "w3b-open-1",
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("accept-ranges")).toBe("bytes");
    expect(rangeRes.headers.get("content-range")).toBe(`bytes 0-8/${sampleBytes.byteLength}`);
    expect(rangeRes.headers.get("content-length")).toBe("9");
    expect(await decodeBody(rangeRes)).toBe("%PDF-1.7-");

    // 3. Fallback slicing when upstream responds 200 to a Range request
    const slicedRes = await handlePublicationFileRequest(
      new Request("http://localhost/api/v1/publications/w3b-open/w3b-open-1/file", {
        method: "GET",
        headers: { Range: "bytes=9-14" },
      }),
      storageEnv,
      "w3b-open",
      "w3b-open-1",
    );
    expect(slicedRes.status).toBe(206);
    expect(slicedRes.headers.get("content-range")).toBe(`bytes 9-14/${sampleBytes.byteLength}`);
    expect(slicedRes.headers.get("content-length")).toBe("6");
    expect(await decodeBody(slicedRes)).toBe("ABCDEF");

    // 4. Out-of-bounds Range returns 416 Range Not Satisfiable
    const oobRes = await handlePublicationFileRequest(
      new Request("http://localhost/api/v1/publications/w3b-open/w3b-open-1/file", {
        method: "GET",
        headers: { Range: "bytes=999-1000" },
      }),
      storageEnv,
      "w3b-open",
      "w3b-open-1",
    );
    expect(oobRes.status).toBe(416);
    expect(oobRes.headers.get("content-range")).toBe(`bytes */${sampleBytes.byteLength}`);
    expect(oobRes.headers.get("accept-ranges")).toBe("bytes");

    // 5. Normal GET without Range returns 200 with Accept-Ranges: bytes
    const fullRes = await handlePublicationFileRequest(
      new Request("http://localhost/api/v1/publications/w3b-open/w3b-open-1/file", {
        method: "GET",
      }),
      storageEnv,
      "w3b-open",
      "w3b-open-1",
    );
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get("accept-ranges")).toBe("bytes");
    expect(await decodeBody(fullRes)).toBe("%PDF-1.7-ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  });
});
