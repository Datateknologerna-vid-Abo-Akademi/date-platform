import { applyD1Migrations, env } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp } from "@/api/app";
import {
  addGalleryPhoto,
  createGalleryAlbum,
  createPublicGalleryAlbum,
  getGalleryAlbumAccessBySlug,
  getGalleryAlbumAdmin,
  listGalleryAlbumsPage,
  updateGalleryAlbum,
} from "@/features/gallery/service";
import { createAuth } from "@/platform/auth";
import { account, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

function extractCookieHeader(res: Response): string {
  const raw = res.headers.get("set-cookie") ?? "";
  return raw
    .split(",")
    .map((part) => part.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

const superuserActor: AuthActor = {
  id: "gallery-parity-super",
  isActive: true,
  isSuperuser: true,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

const memberActor: AuthActor = {
  id: "gallery-parity-member",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

describe("Gallery parity & server-side magic-byte upload verification", () => {
  let adminCookie = "";
  let uploadEnv: PlatformEnv;

  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    uploadEnv = {
      ...testEnv,
      BETTER_AUTH_SECRET: testEnv.BETTER_AUTH_SECRET || "test-secret-for-gallery-parity-32ch",
      BETTER_AUTH_URL: "https://datateknologerna.org",
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_REGION: "eu-central-003",
      B2_PUBLIC_BUCKET: "date-public",
      B2_PRIVATE_BUCKET: "date-private",
      B2_PUBLIC_PREFIX: "date/public",
      B2_PRIVATE_PREFIX: "date/media",
      B2_ACCESS_KEY_ID: "003testkeyid000000000001",
      B2_SECRET_ACCESS_KEY: "K003testsecretkeyvalueforgallery000",
    };

    const db = createDb(testEnv.DB);
    const now = new Date();
    const passwordHash = await hashPassword("GalleryParity123!");
    const userId = "gallery_parity_admin";
    await db
      .insert(user)
      .values({
        id: userId,
        name: "Gallery Admin",
        email: "gallery-parity-admin@example.test",
        emailVerified: true,
        username: "gallery_parity_admin",
        isActive: true,
        isSuperuser: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db
      .insert(account)
      .values({
        id: `${userId}_acc`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    const auth = createAuth(uploadEnv);
    const signInRes = await auth.api.signInEmail({
      asResponse: true,
      body: {
        email: "gallery-parity-admin@example.test",
        password: "GalleryParity123!",
      },
    });
    adminCookie = extractCookieHeader(signInRes);
  });

  async function presignAndFinalize(
    payload: { scope: string; relativeKey: string; contentType: string; sizeBytes: number },
    b2Stub: {
      headContentType?: string;
      headContentLength?: number;
      getBody: Uint8Array | null;
    },
  ) {
    const presignRes = await apiApp.fetch(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
        },
        body: JSON.stringify(payload),
      }),
      uploadEnv,
    );
    expect(presignRes.status).toBe(200);
    const signed = (await presignRes.json()) as { uploadToken: string };

    const seenCalls: Array<{ method: string; range: string | null; url: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input.toString() : String(input), init);
      if (new URL(req.url).hostname === "s3.eu-central-003.backblazeb2.com") {
        seenCalls.push({
          method: req.method,
          range: req.headers.get("range"),
          url: req.url,
        });
        if (req.method === "HEAD") {
          return new Response(null, {
            status: 200,
            headers: {
              "content-type": b2Stub.headContentType ?? payload.contentType,
              "content-length": String(b2Stub.headContentLength ?? payload.sizeBytes),
            },
          });
        }
        if (req.method === "GET") {
          return new Response(b2Stub.getBody ? b2Stub.getBody.slice() : null, {
            status: b2Stub.getBody ? 206 : 200,
            headers: {
              "content-type": b2Stub.headContentType ?? payload.contentType,
            },
          });
        }
        if (req.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const finalizeRes = await apiApp.fetch(
        new Request("https://datateknologerna.org/api/v1/uploads/finalize", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: adminCookie,
          },
          body: JSON.stringify({ uploadToken: signed.uploadToken }),
        }),
        uploadEnv,
      );
      return { finalizeRes, seenCalls };
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  it("verifies Range GET magic bytes on finalize, rejecting spoofed files and deleting orphaned objects", async () => {
    const validJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const okRun = await presignAndFinalize(
      {
        scope: "gallery",
        relativeKey: "gallery/2026/magic/valid.jpg",
        contentType: "image/jpeg",
        sizeBytes: 1024,
      },
      { getBody: validJpeg },
    );
    expect(okRun.finalizeRes.status).toBe(200);
    expect(okRun.seenCalls.map((c) => c.method)).toEqual(["HEAD", "GET"]);
    expect(okRun.seenCalls[1]?.range).toBe("bytes=0-15");

    const spoofedHtml = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const badPng = await presignAndFinalize(
      {
        scope: "gallery",
        relativeKey: "gallery/2026/magic/spoofed.png",
        contentType: "image/png",
        sizeBytes: 512,
      },
      { getBody: spoofedHtml },
    );
    expect(badPng.finalizeRes.status).toBe(400);
    expect(await badPng.finalizeRes.json()).toMatchObject({ code: "magic_bytes_mismatch" });
    expect(badPng.seenCalls.map((c) => c.method)).toEqual(["HEAD", "GET", "DELETE"]);

    const badPdf = await presignAndFinalize(
      {
        scope: "expenses",
        relativeKey: "expenses/receipts/2026/spoofed.pdf",
        contentType: "application/pdf",
        sizeBytes: 256,
      },
      { getBody: validJpeg },
    );
    expect(badPdf.finalizeRes.status).toBe(400);
    expect(await badPdf.finalizeRes.json()).toMatchObject({ code: "magic_bytes_mismatch" });
    expect(badPdf.seenCalls.map((c) => c.method)).toEqual(["HEAD", "GET", "DELETE"]);

    // Existing mock stubs that return an empty 0-byte GET body pass gracefully
    const emptyStubRun = await presignAndFinalize(
      {
        scope: "gallery",
        relativeKey: "gallery/2026/magic/empty-stub.jpg",
        contentType: "image/jpeg",
        sizeBytes: 512,
      },
      { getBody: null },
    );
    expect(emptyStubRun.finalizeRes.status).toBe(200);

    // Plain text passes without binary magic bytes
    const textRun = await presignAndFinalize(
      {
        scope: "archive",
        relativeKey: "archive/2026/notes.txt",
        contentType: "text/plain",
        sizeBytes: 64,
      },
      { getBody: new TextEncoder().encode("Meeting minutes") },
    );
    expect(textRun.finalizeRes.status).toBe(200);
  });

  it("stores thumbnails, dimensions, standalone covers, and preserves or updates publishedAt", async () => {
    const initialDate = new Date("2025-05-01T15:00:00.000Z");
    const created = await createGalleryAlbum(testEnv, {
      slug: "parity-redirect-cover",
      titleSv: "Externt album",
      year: 2025,
      coverPhotoKey: "gallery/covers/redirect-cover-1.jpg",
      redirectUrl: "https://photos.example.org/album-2025",
      membersOnly: false,
      hideForGulis: false,
      publishImmediately: false,
      publishedAt: initialDate,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const adminView = await getGalleryAlbumAdmin(testEnv, created.id);
    expect(adminView?.coverPhotoKey).toBe("gallery/covers/redirect-cover-1.jpg");
    expect(adminView?.coverUrl).toContain("redirect-cover-1.jpg");
    expect(adminView?.publishedAt?.toISOString()).toBe(initialDate.toISOString());

    // Calling updateGalleryAlbum with published: true preserves the existing publishedAt date
    expect(await updateGalleryAlbum(testEnv, created.id, { published: true })).toBe(true);
    const afterRePublish = await getGalleryAlbumAdmin(testEnv, created.id);
    expect(afterRePublish?.publishedAt?.toISOString()).toBe(initialDate.toISOString());

    // Explicit publishedAt updates the album date
    const editedDate = new Date("2025-05-10T18:30:00.000Z");
    expect(await updateGalleryAlbum(testEnv, created.id, { publishedAt: editedDate })).toBe(true);
    const afterDateEdit = await getGalleryAlbumAdmin(testEnv, created.id);
    expect(afterDateEdit?.publishedAt?.toISOString()).toBe(editedDate.toISOString());

    // Replacing a standalone cover cleans up the old gallery/covers/* object in B2
    const deletedUrls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input.toString() : String(input), init);
      if (new URL(req.url).hostname === "s3.eu-central-003.backblazeb2.com") {
        if (req.method === "DELETE") deletedUrls.push(req.url);
        return new Response(null, { status: 204 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      expect(
        await updateGalleryAlbum(uploadEnv, created.id, {
          coverPhotoKey: "gallery/covers/redirect-cover-2.jpg",
        }),
      ).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(deletedUrls.some((url) => url.includes("redirect-cover-1.jpg"))).toBe(true);

    const listed = (await listGalleryAlbumsPage(testEnv, superuserActor, { year: 2025 })).albums;
    const redirectRow = listed.find((row) => row.id === created.id);
    expect(redirectRow?.photoCount).toBe(0);
    expect(redirectRow?.coverUrl).toContain("redirect-cover-2.jpg");

    // addGalleryPhoto persists thumbnailKey, width, and height
    await addGalleryPhoto(testEnv, {
      albumId: created.id,
      storageKey: "gallery/2025/parity-redirect-cover/p1.jpg",
      thumbnailKey: "gallery/2025/parity-redirect-cover/thumbs/p1.jpg",
      width: 1600,
      height: 1067,
      sortOrder: 0,
    });
    const detail = await getGalleryAlbumAccessBySlug(testEnv, created.slug, memberActor, 1);
    expect(detail.status).toBe("ok");
    if (detail.status !== "ok") return;
    expect(detail.photos[0]?.thumbnailKey).toBe("gallery/2025/parity-redirect-cover/thumbs/p1.jpg");
    expect(detail.photos[0]?.thumbnailUrl).toContain("thumbs/p1.jpg");
    expect(detail.photos[0]?.url).toContain("parity-redirect-cover/p1.jpg");
    expect(detail.photos[0]?.width).toBe(1600);
    expect(detail.photos[0]?.height).toBe(1067);

    // createPublicGalleryAlbum accepts rich photo metadata and rejects unsafe thumbnail keys
    const badPublic = await createPublicGalleryAlbum(testEnv, {
      title: "Bad Thumb Album",
      year: 2026,
      photos: [
        {
          storageKey: "gallery/2026/ok.jpg",
          thumbnailKey: "other-prefix/escape.jpg",
          width: 800,
          height: 600,
        },
      ],
    });
    expect(badPublic).toEqual({ ok: false, code: "invalid_photos" });

    const goodPublic = await createPublicGalleryAlbum(testEnv, {
      title: "Rich Public Album",
      year: 2026,
      photos: [
        {
          storageKey: "gallery/2026/rich-1.jpg",
          thumbnailKey: "gallery/2026/thumbs/rich-1.jpg",
          width: 1600,
          height: 1200,
        },
      ],
    });
    expect(goodPublic.ok).toBe(true);
    if (!goodPublic.ok) return;
    const richDetail = await getGalleryAlbumAccessBySlug(testEnv, goodPublic.slug, memberActor, 1);
    expect(richDetail.status).toBe("ok");
    if (richDetail.status !== "ok") return;
    expect(richDetail.photos[0]?.thumbnailKey).toBe("gallery/2026/thumbs/rich-1.jpg");
    expect(richDetail.photos[0]?.width).toBe(1600);
    expect(richDetail.photos[0]?.height).toBe(1200);
  });
});
