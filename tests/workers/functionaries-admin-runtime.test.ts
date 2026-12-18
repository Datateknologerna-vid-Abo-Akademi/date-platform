import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { functionaryAssignments, functionaryRoles } from "@/features/functionaries/schema";
import {
  getFunctionaryRoleAdmin,
  listFunctionaryAssignmentOptionsAdmin,
  listFunctionaryAssignmentsAdminPage,
  listFunctionaryRolesAdminPage,
} from "@/features/functionaries/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();

describe("Functionaries admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(functionaryRoles).values([
      {
        id: "role_chair",
        titleSv: "Chairperson",
        titleEn: "Chair EN",
        titleFi: "Puheenjohtaja",
        isBoard: true,
        isTutor: false,
        sortOrder: 1,
      },
      {
        id: "role_tutor",
        titleSv: "Tutor",
        titleEn: "Tutor EN",
        isBoard: false,
        isTutor: true,
        sortOrder: 2,
      },
      {
        id: "role_other",
        titleSv: "Committee",
        isBoard: false,
        isTutor: false,
        sortOrder: 3,
      },
      {
        id: "role_both",
        titleSv: "Both",
        isBoard: true,
        isTutor: true,
        sortOrder: 4,
      },
    ]);
    await db.insert(functionaryAssignments).values([
      {
        id: "assign_chair_2026",
        roleId: "role_chair",
        displayName: "Alice",
        year: 2026,
        createdAt: new Date(now),
      },
      {
        id: "assign_chair_2025",
        roleId: "role_chair",
        displayName: "Alice",
        year: 2025,
        createdAt: new Date(now - 1),
      },
      {
        id: "assign_tutor_2026",
        roleId: "role_tutor",
        displayName: "Bob",
        year: 2026,
        createdAt: new Date(now - 2),
      },
      {
        id: "assign_other_2024",
        roleId: "role_other",
        displayName: "Carol",
        year: 2024,
        createdAt: new Date(now - 3),
      },
    ]);
  });

  it("pages, searches, and filters functionary roles", async () => {
    const page = await listFunctionaryRolesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["role_chair", "role_tutor"]);
    expect(page.items[0]?.assignmentCount).toBe(2);

    const secondPage = await listFunctionaryRolesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["role_other", "role_both"]);

    const byTitle = await listFunctionaryRolesAdminPage(testEnv, { query: "TUTOR" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["role_tutor"]);

    const byEnglish = await listFunctionaryRolesAdminPage(testEnv, { query: "chair en" });
    expect(byEnglish.items.map((item) => item.id)).toEqual(["role_chair"]);

    const board = await listFunctionaryRolesAdminPage(testEnv, { section: "board" });
    expect(board.items.map((item) => item.id)).toEqual(["role_chair", "role_both"]);

    const tutor = await listFunctionaryRolesAdminPage(testEnv, { section: "tutor" });
    expect(tutor.items.map((item) => item.id)).toEqual(["role_tutor"]);

    const other = await listFunctionaryRolesAdminPage(testEnv, { section: "other" });
    expect(other.items.map((item) => item.id)).toEqual(["role_other"]);

    const clamped = await listFunctionaryRolesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const role = await getFunctionaryRoleAdmin(testEnv, "role_chair");
    expect(role?.titleSv).toBe("Chairperson");
    expect(role?.assignmentCount).toBe(2);
    expect(await getFunctionaryRoleAdmin(testEnv, "missing-role")).toBeNull();
  });

  it("pages and filters assignments and returns options", async () => {
    const page = await listFunctionaryAssignmentsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["assign_chair_2026", "assign_tutor_2026"]);

    const secondPage = await listFunctionaryAssignmentsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual([
      "assign_chair_2025",
      "assign_other_2024",
    ]);

    const byName = await listFunctionaryAssignmentsAdminPage(testEnv, { query: "alice" });
    expect(byName.items.map((item) => item.id)).toEqual(["assign_chair_2026", "assign_chair_2025"]);

    const byRoleTitle = await listFunctionaryAssignmentsAdminPage(testEnv, { query: "tutor" });
    expect(byRoleTitle.items.map((item) => item.id)).toEqual(["assign_tutor_2026"]);

    const byRole = await listFunctionaryAssignmentsAdminPage(testEnv, { roleId: "role_chair" });
    expect(byRole.items.map((item) => item.id)).toEqual(["assign_chair_2026", "assign_chair_2025"]);

    const byYear = await listFunctionaryAssignmentsAdminPage(testEnv, { year: 2026 });
    expect(byYear.items.map((item) => item.id)).toEqual(["assign_chair_2026", "assign_tutor_2026"]);

    const options = await listFunctionaryAssignmentOptionsAdmin(testEnv, { includeMembers: true });
    expect(options.roles.map((item) => item.id)).toEqual([
      "role_chair",
      "role_tutor",
      "role_other",
      "role_both",
    ]);
    expect(options.years).toEqual([2026, 2025, 2024]);
    const optionsWithoutMembers = await listFunctionaryAssignmentOptionsAdmin(testEnv);
    expect(optionsWithoutMembers.members).toEqual([]);
  });
});
