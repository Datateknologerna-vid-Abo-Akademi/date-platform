import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { alumniEmailRecipients, alumniSubmissions } from "@/features/alumni/schema";
import { retryAlumniSubmissionSyncAdmin, submitAlumniForm } from "@/features/alumni/service";
import { ctfEvents, ctfFlags, ctfGuesses } from "@/features/ctf/schema";
import { events } from "@/features/events/schema";
import { functionaryAssignments, functionaryRoles } from "@/features/functionaries/schema";
import {
  listPublicFunctionaries,
  updateFunctionaryAssignmentAdmin,
} from "@/features/functionaries/service";
import { listPaymentFormOptionsAdmin } from "@/features/members/products-service";
import {
  memberProfiles,
  membershipTypes,
  subscriptionPayments,
  subscriptions,
} from "@/features/members/schema";
import {
  anonymizeGdprDataByEmail,
  eraseGdprDataByEmailAdmin,
  exportGdprDataByEmail,
  exportGdprDataByEmailAdmin,
  getMemberActiveSubscription,
  getMemberProfileByUserId,
  listMemberAdminOptions,
  searchAdminMembers,
} from "@/features/members/service";
import { newsPosts } from "@/features/pages/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { staffGroupMembers, staffGroups } from "@/platform/permissions/schema";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const DAY_MS = 86_400_000;

describe("Wave 4C workers runtime: members, alumni, and functionaries parity", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("orders active subscriptions with lifetime first, then latest expiry", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const uid = "w4c_sub_order_user";
    const uidExp = "w4c_sub_exp_user";
    await db.insert(user).values([
      {
        id: uid,
        name: "Lifetime Member",
        email: "lifetime-w4c@example.invalid",
        username: "lifetime_w4c",
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: uidExp,
        name: "Expiring Member",
        email: "expiring-w4c@example.invalid",
        username: "expiring_w4c",
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await db.insert(subscriptions).values([
      {
        id: "w4c_plan_annual",
        name: "Annual W4C",
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      },
      {
        id: "w4c_plan_lifetime",
        name: "Lifetime W4C",
        priceCents: 10000,
        doesExpire: false,
        renewalScale: null,
        renewalPeriod: null,
      },
    ]);
    await db.insert(subscriptionPayments).values([
      // Older lifetime payment vs newer expiring payment: lifetime must win!
      {
        id: "w4c_pay_lifetime",
        userId: uid,
        subscriptionId: "w4c_plan_lifetime",
        datePaid: new Date(now.getTime() - 100 * DAY_MS),
        dateExpires: null,
        createdAt: now,
      },
      {
        id: "w4c_pay_newer_annual",
        userId: uid,
        subscriptionId: "w4c_plan_annual",
        datePaid: new Date(now.getTime() - DAY_MS),
        dateExpires: new Date(now.getTime() + 300 * DAY_MS),
        createdAt: now,
      },
      // Older datePaid with later expiry vs newer datePaid with shorter expiry: later expiry must win!
      {
        id: "w4c_pay_long_exp",
        userId: uidExp,
        subscriptionId: "w4c_plan_annual",
        datePaid: new Date(now.getTime() - 10 * DAY_MS),
        dateExpires: new Date(now.getTime() + 400 * DAY_MS),
        createdAt: now,
      },
      {
        id: "w4c_pay_short_exp",
        userId: uidExp,
        subscriptionId: "w4c_plan_annual",
        datePaid: new Date(now.getTime() - DAY_MS),
        dateExpires: new Date(now.getTime() + 60 * DAY_MS),
        createdAt: now,
      },
    ]);

    const bestLifetime = await getMemberActiveSubscription(testEnv, uid, now);
    expect(bestLifetime?.id).toBe("w4c_pay_lifetime");
    expect(bestLifetime?.dateExpires).toBeNull();

    const lifetimeProfile = await getMemberProfileByUserId(testEnv, uid);
    expect(lifetimeProfile?.hasActiveSubscription).toBe(true);
    expect(lifetimeProfile?.subscriptionExpiresAt).toBeNull();

    const bestExpiring = await getMemberActiveSubscription(testEnv, uidExp, now);
    expect(bestExpiring?.id).toBe("w4c_pay_long_exp");

    const options = await listPaymentFormOptionsAdmin(testEnv);
    const annualPlan = options.subscriptions.find((p) => p.id === "w4c_plan_annual");
    const lifetimePlan = options.subscriptions.find((p) => p.id === "w4c_plan_lifetime");
    expect(annualPlan).toMatchObject({
      doesExpire: true,
      renewalScale: "year",
      renewalPeriod: 1,
    });
    expect(lifetimePlan).toMatchObject({
      doesExpire: false,
      renewalScale: null,
      renewalPeriod: null,
    });
  });

  it("supports multi-term member search, phone normalization, and yearOfAdmission filter", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db.insert(membershipTypes).values({
      id: "w4c_mt_ordinary",
      name: "Ordinarie W4C",
      permissionProfile: "ordinary",
      createdAt: now,
    });
    await db.insert(staffGroups).values({
      id: "w4c_grp_board",
      name: "Styrelsen W4C",
      description: "Board group",
      isSystem: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(subscriptions).values({
      id: "w4c_plan_search",
      name: "Evig Guldkant",
      priceCents: 5000,
      doesExpire: false,
      renewalScale: null,
      renewalPeriod: null,
    });
    await db.insert(user).values([
      {
        id: "w4c_mem_ada",
        name: "Ada Lovelace",
        email: "ada-search@example.invalid",
        username: "ada_search",
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "w4c_mem_grace",
        name: "Grace Hopper",
        email: "grace-search@example.invalid",
        username: "grace_search",
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await db.insert(memberProfiles).values([
      {
        userId: "w4c_mem_ada",
        firstName: "Ada",
        lastName: "Lovelace",
        phone: "+358 40 987 6543",
        address: "Biskopsgatan 10",
        postalCode: "20500",
        city: "Åbo",
        country: "Finland",
        yearOfAdmission: 2023,
        membershipTypeId: "w4c_mt_ordinary",
        updatedAt: now,
      },
      {
        userId: "w4c_mem_grace",
        firstName: "Grace",
        lastName: "Hopper",
        phone: "044-555-1122",
        address: "Mannerheimintie 1",
        postalCode: "00100",
        city: "Helsinki",
        country: "Finland",
        yearOfAdmission: 2021,
        membershipTypeId: "w4c_mt_ordinary",
        updatedAt: now,
      },
    ]);
    await db.insert(staffGroupMembers).values({
      userId: "w4c_mem_ada",
      groupId: "w4c_grp_board",
      assignedAt: now,
    });
    await db.insert(subscriptionPayments).values({
      id: "w4c_pay_ada_search",
      userId: "w4c_mem_ada",
      subscriptionId: "w4c_plan_search",
      datePaid: now,
      dateExpires: null,
      createdAt: now,
    });

    // Multi-term AND across name + city + group + subscription + admission year
    const multiMatch = await searchAdminMembers(testEnv, {
      query: "Ada Biskopsgatan Styrelsen Guldkant 2023",
    });
    expect(multiMatch.items.map((m) => m.id)).toEqual(["w4c_mem_ada"]);

    // AND fails when one term belongs to another member
    const noCrossMatch = await searchAdminMembers(testEnv, {
      query: "Ada Helsinki",
    });
    expect(noCrossMatch.items).toEqual([]);

    // Finnish phone normalization: search with 0-prefix finds +358 spaced number
    const byLocalPhone = await searchAdminMembers(testEnv, { query: "040-987-6543" });
    expect(byLocalPhone.items.map((m) => m.id)).toEqual(["w4c_mem_ada"]);

    // Whole-query spaced international phone finds dashed local number
    const byIntlSpaced = await searchAdminMembers(testEnv, { query: "+358 44 555 1122" });
    expect(byIntlSpaced.items.map((m) => m.id)).toEqual(["w4c_mem_grace"]);

    // Name + phone multi-term search
    const byNameAndPhone = await searchAdminMembers(testEnv, { query: "Grace +358445551122" });
    expect(byNameAndPhone.items.map((m) => m.id)).toEqual(["w4c_mem_grace"]);

    // Explicit yearOfAdmission filter
    const byYearFilter = await searchAdminMembers(testEnv, { yearOfAdmission: 2021 });
    expect(byYearFilter.items.map((m) => m.id)).toEqual(["w4c_mem_grace"]);

    const options = await listMemberAdminOptions(testEnv);
    expect(options.admissionYears).toEqual(expect.arrayContaining([2023, 2021]));
  });

  it("expands GDPR export and erases alumniEmailRecipients (including non-member lookup)", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const actorId = "w4c_gdpr_actor";
    const subjectId = "w4c_gdpr_subject";
    const subjectEmail = "gdpr-w4c@example.invalid";

    await db.insert(user).values([
      {
        id: actorId,
        name: "Super Admin",
        email: "super-w4c@example.invalid",
        username: "super_w4c",
        isActive: true,
        isSuperuser: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: subjectId,
        name: "GDPR Subject",
        email: subjectEmail,
        username: "gdpr_w4c",
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await db.insert(memberProfiles).values({
      userId: subjectId,
      firstName: "GDPR",
      lastName: "Subject",
      updatedAt: now,
    });
    await db.insert(events).values({
      id: "w4c_gdpr_event",
      slug: "w4c-gdpr-event",
      titleSv: "GDPR Event",
      eventDateStart: now,
      eventDateEnd: new Date(now.getTime() + 3_600_000),
      authorId: subjectId,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(newsPosts).values({
      id: "w4c_gdpr_news",
      slug: "w4c-gdpr-news",
      titleSv: "GDPR News",
      authorId: subjectId,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(ctfEvents).values({
      id: "w4c_gdpr_ctf",
      slug: "w4c-gdpr-ctf",
      titleSv: "GDPR CTF",
      startDate: now,
      endDate: new Date(now.getTime() + 3_600_000),
      createdAt: now,
    });
    await db.insert(ctfFlags).values({
      id: "w4c_gdpr_flag",
      ctfId: "w4c_gdpr_ctf",
      slug: "flag-1",
      title: "Flag 1",
      flagValue: "DATE{secret}",
    });
    await db.insert(ctfGuesses).values({
      id: "w4c_gdpr_guess",
      ctfId: "w4c_gdpr_ctf",
      flagId: "w4c_gdpr_flag",
      userId: subjectId,
      guess: "DATE{try}",
      correct: false,
      createdAt: now,
    });
    await db.insert(alumniSubmissions).values({
      id: "w4c_gdpr_alumni_sub",
      email: subjectEmail,
      fullName: "GDPR Subject",
      graduationYear: 2020,
      operation: "CREATE",
      payloadJson: '{"city":"Åbo"}',
      createdAt: now,
    });
    await db.insert(alumniEmailRecipients).values({
      id: "w4c_gdpr_alumni_rcpt",
      email: subjectEmail,
    });

    const exported = await exportGdprDataByEmailAdmin(testEnv, actorId, subjectEmail.toUpperCase());
    expect(exported.authoredEvents.map((e) => e.id)).toEqual(["w4c_gdpr_event"]);
    expect(exported.authoredNews.map((n) => n.id)).toEqual(["w4c_gdpr_news"]);
    expect(exported.ctfGuesses.map((g) => g.id)).toEqual(["w4c_gdpr_guess"]);
    expect(exported.alumniSubmissions.map((s) => s.id)).toEqual(["w4c_gdpr_alumni_sub"]);
    expect(exported.alumniEmailRecipients.map((r) => r.id)).toEqual(["w4c_gdpr_alumni_rcpt"]);

    const preview = await anonymizeGdprDataByEmail(testEnv, subjectEmail, { dryRun: true });
    expect(preview.dryRun).toBe(true);
    expect(preview.usersAffected).toBe(1);

    // Dry run must leave alumniEmailRecipients untouched
    const rcptBefore = await db
      .select()
      .from(alumniEmailRecipients)
      .where(eq(alumniEmailRecipients.id, "w4c_gdpr_alumni_rcpt"));
    expect(rcptBefore).toHaveLength(1);

    const erased = await eraseGdprDataByEmailAdmin(testEnv, actorId, subjectEmail);
    expect(erased.ok).toBe(true);

    const rcptAfter = await db
      .select()
      .from(alumniEmailRecipients)
      .where(eq(alumniEmailRecipients.id, "w4c_gdpr_alumni_rcpt"));
    expect(rcptAfter).toHaveLength(0);

    const afterExport = await exportGdprDataByEmail(testEnv, subjectEmail);
    expect(afterExport.users).toEqual([]);
    expect(afterExport.alumniSubmissions).toEqual([]);
    expect(afterExport.alumniEmailRecipients).toEqual([]);
  });

  it("blocks duplicate alumni signups and supports admin retry sync", async () => {
    const queued: unknown[] = [];
    const queueEnv: PlatformEnv = {
      ...testEnv,
      JOBS: {
        send: vi.fn(async (msg: unknown) => {
          queued.push(msg);
        }),
      } as unknown as PlatformEnv["JOBS"],
    };

    const first = await submitAlumniForm(queueEnv, {
      email: "alumn-dup@example.invalid",
      fullName: "First Alumn",
      graduationYear: 2022,
      operation: "CREATE",
      payload: { firstName: "First", lastName: "Alumn" },
    });
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("Expected first alumni signup to succeed");
    expect(queued).toHaveLength(1);

    const second = await submitAlumniForm(queueEnv, {
      email: "ALUMN-DUP@example.invalid",
      fullName: "Second Alumn",
      graduationYear: 2022,
      operation: "CREATE",
      payload: { firstName: "Second", lastName: "Alumn" },
    });
    expect(second).toEqual({ ok: false, code: "already_registered" });
    expect(queued).toHaveLength(1);

    // Retry sync re-enqueues alumni.sync_sheet for unsynced submissions
    const retried = await retryAlumniSubmissionSyncAdmin(queueEnv, first.id);
    expect(retried).toEqual({ ok: true });
    expect(queued).toHaveLength(2);
    expect(queued[1]).toMatchObject({
      type: "alumni.sync_sheet",
      alumniRecordId: first.id,
      outboxId: expect.any(String),
    });

    // Missing submission returns not_found
    expect(await retryAlumniSubmissionSyncAdmin(queueEnv, "nonexistent-id")).toEqual({
      ok: false,
      code: "not_found",
    });

    // Already synced submission returns already_synced
    const db = createDb(testEnv.DB);
    await db
      .update(alumniSubmissions)
      .set({ syncedAt: new Date() })
      .where(eq(alumniSubmissions.id, first.id));
    expect(await retryAlumniSubmissionSyncAdmin(queueEnv, first.id)).toEqual({
      ok: false,
      code: "already_synced",
    });
  });

  it("edits functionary assignments, shows live member name, and resolves numeric legacyId role filters", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db.insert(user).values({
      id: "w4c_func_user",
      name: "Original Name",
      email: "func-w4c@example.invalid",
      username: "func_w4c",
      isActive: true,
      isSuperuser: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(functionaryRoles).values([
      {
        id: "w4c_role_chair",
        legacyId: 4201,
        titleSv: "Ordförande W4C",
        isBoard: true,
        isTutor: false,
        sortOrder: 1,
      },
      {
        id: "w4c_role_sec",
        legacyId: 4202,
        titleSv: "Sekreterare W4C",
        isBoard: true,
        isTutor: false,
        sortOrder: 2,
      },
    ]);
    await db.insert(functionaryAssignments).values({
      id: "w4c_assign_1",
      roleId: "w4c_role_chair",
      userId: "w4c_func_user",
      displayName: "Stale Snapshot Name",
      year: 2025,
      createdAt: now,
    });

    // Rename the linked member and verify public listing shows live user.name
    await db.update(user).set({ name: "Updated Live Name" }).where(eq(user.id, "w4c_func_user"));

    const byLegacyRole = await listPublicFunctionaries(testEnv, {
      requestedYear: 2025,
      requestedRoleId: "4201",
      isAuthenticated: true,
    });
    expect(byLegacyRole.roleId).toBe("w4c_role_chair");
    expect(byLegacyRole.sections.board).toHaveLength(1);
    expect(byLegacyRole.sections.board[0]?.displayName).toBe("Updated Live Name");

    // Edit assignment: move to second role and year 2026
    const updated = await updateFunctionaryAssignmentAdmin(testEnv, "w4c_assign_1", {
      roleId: "w4c_role_sec",
      userId: "w4c_func_user",
      displayName: "Updated Live Name",
      year: 2026,
    });
    expect(updated).toEqual({ ok: true });

    const afterEdit = await listPublicFunctionaries(testEnv, {
      requestedYear: 2026,
      requestedRoleId: "4202",
      isAuthenticated: true,
    });
    expect(afterEdit.roleId).toBe("w4c_role_sec");
    expect(afterEdit.sections.board).toHaveLength(1);
    expect(afterEdit.sections.board[0]?.id).toBe("w4c_assign_1");

    // Missing assignment returns not_found
    const missing = await updateFunctionaryAssignmentAdmin(testEnv, "missing-assign", {
      roleId: "w4c_role_sec",
      userId: null,
      displayName: "Nobody",
      year: 2026,
    });
    expect(missing).toEqual({ ok: false, code: "not_found" });
  });
});
