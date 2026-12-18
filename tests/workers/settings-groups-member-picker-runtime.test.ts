import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { staffGroupMembers, staffGroups } from "@/platform/permissions/schema";
import { searchGroupCandidateMembers } from "@/platform/permissions/service";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();

describe("Staff group member picker server search", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(user).values([
      {
        id: "picker_alice",
        name: "Alice Member",
        email: "alice@example.invalid",
        username: "alice",
        createdAt: new Date(now - 3),
        updatedAt: new Date(now - 3),
      },
      {
        id: "picker_bob",
        name: "Bob Member",
        email: "bob@example.invalid",
        username: "bobby",
        createdAt: new Date(now - 2),
        updatedAt: new Date(now - 2),
      },
      {
        id: "picker_carol",
        name: "Carol Member",
        email: "carol@example.invalid",
        username: "carol",
        createdAt: new Date(now - 1),
        updatedAt: new Date(now - 1),
      },
    ]);
    await db.insert(staffGroups).values({
      id: "picker_group",
      name: "Picker Group",
      description: "Member picker test group",
      isSystem: false,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });
    await db.insert(staffGroupMembers).values({
      userId: "picker_alice",
      groupId: "picker_group",
      assignedAt: new Date(now),
    });
  });

  it("searches candidates by name, username, and email while excluding current members", async () => {
    const all = await searchGroupCandidateMembers(testEnv, "picker_group", "");
    expect(all.map((member) => member.id)).toEqual(["picker_bob", "picker_carol"]);

    const byName = await searchGroupCandidateMembers(testEnv, "picker_group", "BOB");
    expect(byName.map((member) => member.id)).toEqual(["picker_bob"]);

    const byUsername = await searchGroupCandidateMembers(testEnv, "picker_group", "carol");
    expect(byUsername.map((member) => member.id)).toEqual(["picker_carol"]);

    const byEmail = await searchGroupCandidateMembers(testEnv, "picker_group", "bob@example");
    expect(byEmail.map((member) => member.id)).toEqual(["picker_bob"]);

    const excluded = await searchGroupCandidateMembers(testEnv, "picker_group", "alice");
    expect(excluded).toEqual([]);

    const limited = await searchGroupCandidateMembers(testEnv, "picker_group", "", 1);
    expect(limited.map((member) => member.id)).toEqual(["picker_bob"]);
  });
});
