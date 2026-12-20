import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCreateSuperuserSql,
  buildGrantSuperuserSql,
  buildLookupUserSql,
  buildRevokeSuperuserSql,
  validateSuperuserEmail,
  validateSuperuserPassword,
  validateSuperuserUsername,
} from "../../scripts/lib/superuser-sql";

describe("superuser CLI management and web UI restriction", () => {
  it("validates username, email, and password inputs", () => {
    expect(validateSuperuserUsername("  admin_1  ")).toBe("admin_1");
    expect(() => validateSuperuserUsername("a")).toThrow();
    expect(() => validateSuperuserUsername("bad user")).toThrow();

    expect(validateSuperuserEmail("  Admin@Example.ORG ")).toBe("admin@example.org");
    expect(() => validateSuperuserEmail("not-an-email")).toThrow();

    expect(validateSuperuserPassword("12345678")).toBe("12345678");
    expect(() => validateSuperuserPassword("short")).toThrow();
  });

  it("builds SQL for creating, granting, and atomically revoking superusers with audit logs", () => {
    const created = buildCreateSuperuserSql({
      userId: "u_su_1",
      accountId: "acc_su_1",
      auditId: "aud_su_1",
      username: "rootadmin",
      email: "root@example.org",
      name: "Root Admin",
      passwordHash: "salt:hashvalue",
      nowMs: 1_760_000_000_000,
    });
    expect(created.userId).toBe("u_su_1");
    expect(created.statements).toHaveLength(4);
    expect(created.statements[0]).toContain("INSERT INTO user");
    expect(created.statements[0]).toContain("1, 1, 1760000000000");
    expect(created.statements[1]).toContain("'credential'");
    expect(created.statements[2]).toContain("INSERT INTO member_profiles");
    expect(created.statements[3]).toContain("'member.superuser.create'");

    const grantSql = buildGrantSuperuserSql({
      userId: "u_1",
      username: "alice",
      email: "alice@example.org",
      auditId: "aud_g1",
      nowMs: 1_760_000_000_000,
    });
    expect(grantSql[0]).toContain("UPDATE user SET is_superuser = 1");
    expect(grantSql[1]).toContain("'member.superuser.grant'");

    const revoke = buildRevokeSuperuserSql({
      userId: "u_1",
      username: "alice",
      email: "alice@example.org",
      auditId: "aud_r1",
      nowMs: 1_760_000_000_000,
    });
    expect(revoke.updateSql).toContain("UPDATE user SET is_superuser = 0");
    expect(revoke.updateSql).toContain("EXISTS (SELECT 1 FROM user AS u_other");
    expect(revoke.auditSql).toContain("'member.superuser.revoke'");

    const lookupSql = buildLookupUserSql("O'Brien@example.org");
    expect(lookupSql).toContain("'o''brien@example.org'");
  });

  it("does not allow granting or revoking superuser status from the web UI or member server function", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const serverFns = fs.readFileSync(
      path.join(root, "src/features/members/server-fns.ts"),
      "utf8",
    );
    const membersServicesDir = path.join(root, "src/features/members/services");
    const service = [
      fs.readFileSync(path.join(root, "src/features/members/service.ts"), "utf8"),
      ...fs
        .readdirSync(membersServicesDir)
        .filter((file) => file.endsWith(".ts"))
        .map((file) => fs.readFileSync(path.join(membersServicesDir, file), "utf8")),
    ].join("\n");
    const membersAdminDir = path.join(root, "src/features/members/admin");
    const memberRoute = [
      fs.readFileSync(path.join(root, "src/routes/admin/members.$memberId.tsx"), "utf8"),
      ...fs
        .readdirSync(membersAdminDir)
        .filter((file) => file.endsWith(".tsx"))
        .map((file) => fs.readFileSync(path.join(membersAdminDir, file), "utf8")),
    ].join("\n");

    const updateFnMatch = serverFns.match(/export const updateAdminMemberFn[\s\S]*?^export const/m);
    expect(updateFnMatch?.[0]).not.toMatch(/isSuperuser:\s*z\.boolean/);
    expect(service).not.toMatch(/isSuperuser:\s*input\.isSuperuser/);
    expect(memberRoute).not.toContain('update("isSuperuser"');
    expect(memberRoute).toContain("pnpm superuser");
  });
});
