import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { membershipTypes } from "@/features/members/schema";
import {
  publicationCollectionAllowedTypes,
  publicationCollections,
  publications,
} from "@/features/publications/schema";
import {
  getPublicationCollectionAdmin,
  listPublicationCollectionsAdminPage,
  listPublicationMembershipTypesAdmin,
  listPublicationsInCollectionAdminPage,
} from "@/features/publications/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Publications admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
    const day = 86_400_000;
    await db.insert(membershipTypes).values([
      {
        id: "pub_mt_member",
        name: "E2E Member",
        permissionProfile: "ordinary",
        createdAt: new Date(now),
      },
      {
        id: "pub_mt_other",
        name: "E2E Other",
        permissionProfile: "senior",
        createdAt: new Date(now),
      },
    ]);
    await db.insert(publicationCollections).values([
      {
        id: "col_alpha",
        slug: "alpha",
        titleSv: "Alfa",
        titleEn: "Alpha",
        description: "Alpha collection",
        coverImageKey: "editor/alpha.jpg",
        accessMode: "public",
        isActive: true,
        sortOrder: 0,
        createdAt: new Date(now),
      },
      {
        id: "col_beta",
        slug: "beta",
        titleSv: "Beta",
        accessMode: "password",
        passwordHash: "hash",
        isActive: true,
        sortOrder: 1,
        createdAt: new Date(now),
      },
      {
        id: "col_gamma",
        slug: "gamma",
        titleSv: "Gamma",
        accessMode: "hidden",
        isActive: false,
        sortOrder: 2,
        createdAt: new Date(now),
      },
      {
        id: "col_delta",
        slug: "delta",
        titleSv: "Delta",
        accessMode: "membership_types",
        isActive: true,
        sortOrder: 3,
        createdAt: new Date(now),
      },
    ]);
    await db
      .insert(publicationCollectionAllowedTypes)
      .values([
        { id: "col_delta_mt", collectionId: "col_delta", membershipTypeId: "pub_mt_member" },
      ]);
    await db.insert(publications).values([
      {
        id: "issue_one",
        collectionId: "col_alpha",
        slug: "issue-one",
        titleSv: "Issue One",
        titleEn: "Issue One EN",
        description: "First issue",
        storageKey: "publications/issue-one.pdf",
        isPublic: true,
        requiresLogin: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "issue_two",
        collectionId: "col_alpha",
        slug: "issue-two",
        titleSv: "Issue Two",
        redirectUrl: "https://example.org/issue-two",
        isPublic: false,
        requiresLogin: true,
        publishedAt: new Date(now - 2 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "issue_three",
        collectionId: "col_alpha",
        slug: "issue-three",
        titleSv: "Issue Three",
        isPublic: true,
        requiresLogin: true,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 3 * day),
      },
    ]);
  });

  it("pages, searches, and filters publication collections on the server", async () => {
    const page = await listPublicationCollectionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.slug)).toEqual(["alpha", "beta"]);

    const secondPage = await listPublicationCollectionsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.slug)).toEqual(["gamma", "delta"]);

    const alpha = await listPublicationCollectionsAdminPage(testEnv, { query: "ALPHA" });
    expect(alpha.totalCount).toBe(1);
    expect(alpha.items[0]?.id).toBe("col_alpha");
    expect(alpha.items[0]?.itemCount).toBe(3);

    const bySlug = await listPublicationCollectionsAdminPage(testEnv, { query: "delta" });
    expect(bySlug.items[0]?.id).toBe("col_delta");

    const password = await listPublicationCollectionsAdminPage(testEnv, { access: "password" });
    expect(password.items.map((item) => item.id)).toEqual(["col_beta"]);
    expect(password.items[0]?.hasPassword).toBe(true);

    const active = await listPublicationCollectionsAdminPage(testEnv, { active: "active" });
    expect(active.items.map((item) => item.id)).toEqual(["col_alpha", "col_beta", "col_delta"]);

    const inactive = await listPublicationCollectionsAdminPage(testEnv, { active: "inactive" });
    expect(inactive.items.map((item) => item.id)).toEqual(["col_gamma"]);

    const clamped = await listPublicationCollectionsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one collection with membership types and pages collection issues", async () => {
    const detail = await getPublicationCollectionAdmin(testEnv, "col_delta");
    expect(detail?.collection.slug).toBe("delta");
    expect(detail?.collection.allowedMembershipTypeIds).toEqual(["pub_mt_member"]);
    expect(detail?.membershipTypes.map((type) => type.id)).toEqual([
      "pub_mt_member",
      "pub_mt_other",
    ]);
    expect(await getPublicationCollectionAdmin(testEnv, "missing-collection")).toBeNull();

    const betaDetail = await getPublicationCollectionAdmin(testEnv, "col_beta");
    expect(betaDetail?.collection.hasPassword).toBe(true);
    expect("passwordHash" in (betaDetail?.collection ?? {})).toBe(false);

    const types = await listPublicationMembershipTypesAdmin(testEnv);
    expect(types.length).toBeGreaterThanOrEqual(2);

    const issues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      pageSize: 2,
    });
    expect(issues.totalCount).toBe(3);
    expect(issues.totalPages).toBe(2);
    expect(issues.items.map((item) => item.id)).toEqual(["issue_one", "issue_two"]);

    const secondPage = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual(["issue_three"]);

    const byTitle = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      query: "issue two",
    });
    expect(byTitle.items.map((item) => item.id)).toEqual(["issue_two"]);

    const publicIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      visibility: "public",
    });
    expect(publicIssues.items.map((item) => item.id)).toEqual(["issue_one", "issue_three"]);

    const hiddenIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      visibility: "hidden",
    });
    expect(hiddenIssues.items.map((item) => item.id)).toEqual(["issue_two"]);

    const loginIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      login: "required",
    });
    expect(loginIssues.items.map((item) => item.id)).toEqual(["issue_two", "issue_three"]);

    const openIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      login: "not_required",
    });
    expect(openIssues.items.map((item) => item.id)).toEqual(["issue_one"]);
  });
});
