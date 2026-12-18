import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { twoFactor, user } from "@/platform/auth/schema";
import { loadActorByUserId } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { canAccessAdmin } from "@/platform/permissions";
import { memberPermissions, permissions } from "@/platform/permissions/schema";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();

describe("Association staff MFA policy runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(permissions).values({
      key: "news.post.change",
      area: "news",
      resource: "post",
      action: "change",
      label: "Edit news posts",
      description: "Edit news posts.",
      kind: "action",
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });
    await db.insert(user).values([
      {
        id: "mfa_staff",
        name: "MFA Staff",
        email: "mfa-staff@example.invalid",
        username: "mfa-staff",
        isActive: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "mfa_member",
        name: "MFA Member",
        email: "mfa-member@example.invalid",
        username: "mfa-member",
        isActive: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    ]);
    await db.insert(memberPermissions).values({
      userId: "mfa_staff",
      permissionKey: "news.post.change",
      grantedAt: new Date(now),
    });
  });

  it("blocks staff without a second factor only when the association opts in", async () => {
    const association = ASSOCIATIONS.date;
    const previous = association.requireStaffMfa;
    try {
      association.requireStaffMfa = false;
      const withoutPolicy = await loadActorByUserId(testEnv, "mfa_staff");
      expect(withoutPolicy?.actor.staffMfaSatisfied).toBe(true);
      expect(canAccessAdmin(withoutPolicy?.actor ?? null)).toBe(true);

      association.requireStaffMfa = true;
      const withoutMfa = await loadActorByUserId(testEnv, "mfa_staff");
      expect(withoutMfa?.actor.staffMfaSatisfied).toBe(false);
      expect(canAccessAdmin(withoutMfa?.actor ?? null)).toBe(false);

      const member = await loadActorByUserId(testEnv, "mfa_member");
      expect(member?.actor.staffMfaSatisfied).toBe(true);

      const db = createDb(testEnv.DB);
      await db.insert(twoFactor).values({
        id: "mfa_totp",
        secret: "encrypted-test-secret",
        backupCodes: "[]",
        verified: true,
        userId: "mfa_staff",
      });
      const withMfa = await loadActorByUserId(testEnv, "mfa_staff");
      expect(withMfa?.actor.staffMfaSatisfied).toBe(true);
      expect(canAccessAdmin(withMfa?.actor ?? null)).toBe(true);
    } finally {
      association.requireStaffMfa = previous;
    }
  });
});
