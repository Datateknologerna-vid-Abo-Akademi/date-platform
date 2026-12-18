import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { examArchives, examFiles } from "@/features/exambank/schema";
import {
  getExamArchiveAdmin,
  getExamBankPolicy,
  listExamArchivesAdminPage,
  listExamFilesAdminPage,
  updateExamBankPolicy,
  updateExamFileAdmin,
} from "@/features/exambank/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Exam bank admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
    const day = 86_400_000;
    await db.insert(examArchives).values([
      {
        id: "ex_math",
        slug: "mat111-2026",
        title: "Mathematics 2026",
        courseCode: "MAT111",
        hideForGulis: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "ex_hidden",
        slug: "phy101-2026",
        title: "Hidden Physics",
        courseCode: "PHY101",
        hideForGulis: true,
        publishedAt: new Date(now - 2 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "ex_chem",
        slug: "chem101",
        title: "Chemistry 2026",
        courseCode: "CHEM101",
        hideForGulis: false,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - day),
      },
      {
        id: "ex_bio",
        slug: "bio101",
        title: "Biology 2026",
        courseCode: null,
        hideForGulis: false,
        publishedAt: new Date(now - 4 * day),
        createdAt: new Date(now),
      },
    ]);
    await db.insert(examFiles).values([
      {
        id: "file_final",
        archiveId: "ex_math",
        title: "Final exam",
        storageKey: "exambank/mat111-2026/final.pdf",
        createdAt: new Date(now),
      },
      {
        id: "file_retake",
        archiveId: "ex_math",
        title: "Retake",
        storageKey: "exambank/mat111-2026/retake.pdf",
        createdAt: new Date(now - day),
      },
      {
        id: "file_solutions",
        archiveId: "ex_math",
        title: "Solutions",
        storageKey: "exambank/mat111-2026/solutions.pdf",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "file_hidden",
        archiveId: "ex_hidden",
        title: "Hidden exam",
        storageKey: "exambank/phy101-2026/hidden.pdf",
        createdAt: new Date(now),
      },
    ]);
  });

  it("pages, searches, and filters exam archives with file counts", async () => {
    const page = await listExamArchivesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["ex_math", "ex_hidden"]);
    expect(page.items[0]?.fileCount).toBe(3);
    expect(page.items[1]?.fileCount).toBe(1);

    const secondPage = await listExamArchivesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["ex_chem", "ex_bio"]);

    const byCourse = await listExamArchivesAdminPage(testEnv, { query: "MAT111" });
    expect(byCourse.items.map((item) => item.id)).toEqual(["ex_math"]);

    const byTitle = await listExamArchivesAdminPage(testEnv, { query: "hidden physics" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["ex_hidden"]);

    const bySlug = await listExamArchivesAdminPage(testEnv, { query: "bio101" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["ex_bio"]);

    const hidden = await listExamArchivesAdminPage(testEnv, { freshmen: "hidden" });
    expect(hidden.items.map((item) => item.id)).toEqual(["ex_hidden"]);

    const visible = await listExamArchivesAdminPage(testEnv, { freshmen: "visible" });
    expect(visible.items.map((item) => item.id)).toEqual(["ex_math", "ex_chem", "ex_bio"]);

    const clamped = await listExamArchivesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one archive and pages its exam files with search", async () => {
    const detail = await getExamArchiveAdmin(testEnv, "ex_math");
    expect(detail?.title).toBe("Mathematics 2026");
    expect(detail?.fileCount).toBe(3);
    expect(await getExamArchiveAdmin(testEnv, "missing-archive")).toBeNull();

    const page = await listExamFilesAdminPage(testEnv, "ex_math", { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["file_final", "file_retake"]);

    const secondPage = await listExamFilesAdminPage(testEnv, "ex_math", { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["file_solutions"]);

    const byTitle = await listExamFilesAdminPage(testEnv, "ex_math", { query: "retake" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["file_retake"]);

    const byKey = await listExamFilesAdminPage(testEnv, "ex_math", { query: "solutions.pdf" });
    expect(byKey.items.map((item) => item.id)).toEqual(["file_solutions"]);

    const missing = await listExamFilesAdminPage(testEnv, "missing-archive");
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);
  });

  it("resolves presigned download URLs, renames exam files, and clears shared passwords", async () => {
    const withoutCreds = await listExamFilesAdminPage(
      { ...testEnv, B2_ACCESS_KEY_ID: undefined, B2_SECRET_ACCESS_KEY: undefined },
      "ex_math",
      { pageSize: 1 },
    );
    expect(withoutCreds.items[0]?.downloadUrl).toBeNull();

    const withCreds = await listExamFilesAdminPage(
      {
        ...testEnv,
        B2_ACCESS_KEY_ID: "test-key-id",
        B2_SECRET_ACCESS_KEY: "test-secret-key",
      },
      "ex_math",
      { pageSize: 1 },
    );
    expect(withCreds.items[0]?.downloadUrl).toContain("X-Amz-Signature=");
    expect(withCreds.items[0]?.downloadUrl).toContain("X-Amz-Expires=300");

    expect(
      await updateExamFileAdmin(testEnv, "file_final", { title: "  MAT111 Final 2026  " }),
    ).toEqual({ ok: true });
    const updatedPage = await listExamFilesAdminPage(testEnv, "ex_math", {
      query: "MAT111 Final 2026",
    });
    expect(updatedPage.items.map((item) => item.id)).toEqual(["file_final"]);

    expect(await updateExamFileAdmin(testEnv, "file_final", { title: "  " })).toEqual({
      ok: false,
      code: "title_required",
    });
    expect(await updateExamFileAdmin(testEnv, "missing-file", { title: "Missing file" })).toEqual({
      ok: false,
      code: "not_found",
    });

    // Policy: set password -> keep on undefined -> clear on empty string
    await updateExamBankPolicy(testEnv, { requireSignIn: false, password: "secret-exam-password" });
    const withPassword = await getExamBankPolicy(testEnv);
    expect(withPassword.requireSignIn).toBe(false);
    expect(withPassword.passwordHash).toBeTruthy();

    await updateExamBankPolicy(testEnv, { requireSignIn: true, password: undefined });
    const keptPassword = await getExamBankPolicy(testEnv);
    expect(keptPassword.requireSignIn).toBe(true);
    expect(keptPassword.passwordHash).toBe(withPassword.passwordHash);

    await updateExamBankPolicy(testEnv, { requireSignIn: false, password: "" });
    const clearedPassword = await getExamBankPolicy(testEnv);
    expect(clearedPassword.requireSignIn).toBe(false);
    expect(clearedPassword.passwordHash).toBeNull();
  });
});
