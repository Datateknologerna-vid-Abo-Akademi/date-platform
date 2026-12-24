import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alumniEmailRecipients, alumniSubmissions } from "@/features/alumni/schema";
import {
  getAlumniSubmissionAdmin,
  listAlumniRecipientsAdminPage,
  listAlumniSubmissionsAdminPage,
} from "@/features/alumni/service";
import { functionaryAssignments, functionaryRoles } from "@/features/functionaries/schema";
import {
  getFunctionaryRoleAdmin,
  listFunctionaryAssignmentOptionsAdmin,
  listFunctionaryAssignmentsAdminPage,
  listFunctionaryRolesAdminPage,
} from "@/features/functionaries/service";
import {
  getMembershipTypeAdmin,
  getSubscriptionAdmin,
  getSubscriptionPaymentAdmin,
  listMembershipTypesAdminPage,
  listPaymentFormOptionsAdmin,
  listSubscriptionPaymentsAdminPage,
  listSubscriptionsAdminPage,
} from "@/features/members/products-service";
import { membershipTypes, subscriptionPayments, subscriptions } from "@/features/members/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import {
  permissions,
  staffGroupMembers,
  staffGroupPermissions,
  staffGroups,
} from "@/platform/permissions/schema";
import { listStaffGroupsPage, searchGroupCandidateMembers } from "@/platform/permissions/service";
import { testEnv } from "./setup";

const now = Date.now();
const day = 86_400_000;

describe("Membership types admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(membershipTypes).values([
      {
        id: "mt_freshman",
        name: "Freshman",
        permissionProfile: "freshman",
        createdAt: new Date(now - 3),
      },
      {
        id: "mt_ordinary",
        name: "Ordinary",
        permissionProfile: "ordinary",
        createdAt: new Date(now - 2),
      },
      {
        id: "mt_senior",
        name: "Senior",
        permissionProfile: "senior",
        createdAt: new Date(now - 1),
      },
      {
        id: "mt_supporting",
        name: "Supporting",
        permissionProfile: "supporting",
        createdAt: new Date(now),
      },
    ]);
  });

  it("pages, searches, and filters membership types", async () => {
    const page = await listMembershipTypesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["mt_freshman", "mt_ordinary"]);
    expect(page.items[0]?.memberCount).toBe(0);

    const secondPage = await listMembershipTypesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["mt_senior", "mt_supporting"]);

    const byName = await listMembershipTypesAdminPage(testEnv, { query: "SENIOR" });
    expect(byName.items.map((item) => item.id)).toEqual(["mt_senior"]);

    const byProfile = await listMembershipTypesAdminPage(testEnv, { profile: "supporting" });
    expect(byProfile.items.map((item) => item.id)).toEqual(["mt_supporting"]);

    const clamped = await listMembershipTypesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const detail = await getMembershipTypeAdmin(testEnv, "mt_ordinary");
    expect(detail?.name).toBe("Ordinary");
    expect(detail?.permissionProfile).toBe("ordinary");
    expect(detail?.memberCount).toBe(0);
    expect(await getMembershipTypeAdmin(testEnv, "missing-type")).toBeNull();
  });
});

describe("Subscriptions admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(subscriptions).values([
      {
        id: "sub_annual",
        name: "Annual",
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      },
      {
        id: "sub_monthly",
        name: "Monthly",
        priceCents: 500,
        doesExpire: true,
        renewalScale: "month",
        renewalPeriod: 1,
      },
      {
        id: "sub_lifetime",
        name: "Lifetime",
        priceCents: 10000,
        doesExpire: false,
        renewalScale: null,
        renewalPeriod: null,
      },
      {
        id: "sub_student",
        name: "Student",
        priceCents: 0,
        doesExpire: true,
        renewalScale: "month",
        renewalPeriod: 3,
      },
    ]);
  });

  afterAll(async () => {
    await testEnv.DB.prepare("DELETE FROM subscriptions").run();
  });

  it("pages, searches, and filters subscription plans", async () => {
    const page = await listSubscriptionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["sub_annual", "sub_lifetime"]);
    expect(page.items[0]?.paymentCount).toBe(0);

    const secondPage = await listSubscriptionsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["sub_monthly", "sub_student"]);

    const byName = await listSubscriptionsAdminPage(testEnv, { query: "MONTHLY" });
    expect(byName.items.map((item) => item.id)).toEqual(["sub_monthly"]);

    const expiring = await listSubscriptionsAdminPage(testEnv, { expiry: "expiring" });
    expect(expiring.items.map((item) => item.id)).toEqual([
      "sub_annual",
      "sub_monthly",
      "sub_student",
    ]);

    const lifetime = await listSubscriptionsAdminPage(testEnv, { expiry: "lifetime" });
    expect(lifetime.items.map((item) => item.id)).toEqual(["sub_lifetime"]);

    const clamped = await listSubscriptionsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const plan = await getSubscriptionAdmin(testEnv, "sub_lifetime");
    expect(plan?.name).toBe("Lifetime");
    expect(plan?.doesExpire).toBe(false);
    expect(plan?.paymentCount).toBe(0);
    expect(await getSubscriptionAdmin(testEnv, "missing-plan")).toBeNull();
  });
});

describe("Subscription payments admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(user).values([
      {
        id: "pay_user_alice",
        name: "Alice",
        email: "alice@example.invalid",
        username: "alice",
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
      {
        id: "pay_user_bob",
        name: "Bob",
        email: "bob@example.invalid",
        username: "bob",
        createdAt: new Date(now - 5 * day),
        updatedAt: new Date(now - 5 * day),
      },
    ]);
    await db.insert(subscriptions).values([
      {
        id: "pay_plan_annual",
        name: "Annual",
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      },
      {
        id: "pay_plan_lifetime",
        name: "Lifetime",
        priceCents: 10000,
        doesExpire: false,
        renewalScale: null,
        renewalPeriod: null,
      },
    ]);
    await db.insert(subscriptionPayments).values([
      {
        id: "pay_p1",
        userId: "pay_user_alice",
        subscriptionId: "pay_plan_annual",
        datePaid: new Date(now - day),
        dateExpires: new Date(now + 30 * day),
        amountPaidCents: 1500,
        createdAt: new Date(now - day),
      },
      {
        id: "pay_p2",
        userId: "pay_user_bob",
        subscriptionId: "pay_plan_annual",
        datePaid: new Date(now - 2 * day),
        dateExpires: new Date(now - day),
        amountPaidCents: 1500,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "pay_p3",
        userId: "pay_user_alice",
        subscriptionId: "pay_plan_lifetime",
        datePaid: new Date(now - 3 * day),
        dateExpires: null,
        amountPaidCents: 10000,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "pay_p4",
        userId: "pay_user_bob",
        subscriptionId: "pay_plan_annual",
        datePaid: new Date(now - 4 * day),
        dateExpires: new Date(now + 10 * day),
        amountPaidCents: null,
        createdAt: new Date(now - 4 * day),
      },
    ]);
  });

  afterAll(async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare("DELETE FROM subscription_payments"),
      testEnv.DB.prepare("DELETE FROM subscriptions"),
      testEnv.DB.prepare("DELETE FROM user"),
    ]);
  });

  it("pages, searches, and filters subscription payments", async () => {
    const page = await listSubscriptionPaymentsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["pay_p1", "pay_p2"]);
    expect(page.items[0]?.isActive).toBe(true);
    expect(page.items[1]?.isActive).toBe(false);

    const secondPage = await listSubscriptionPaymentsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["pay_p3", "pay_p4"]);
    expect(secondPage.items[0]?.isActive).toBe(true);
    expect(secondPage.items[1]?.isActive).toBe(true);

    const byMember = await listSubscriptionPaymentsAdminPage(testEnv, { query: "ALICE" });
    expect(byMember.items.map((item) => item.id)).toEqual(["pay_p1", "pay_p3"]);

    const byPlan = await listSubscriptionPaymentsAdminPage(testEnv, { query: "lifetime" });
    expect(byPlan.items.map((item) => item.id)).toEqual(["pay_p3"]);

    const byEmail = await listSubscriptionPaymentsAdminPage(testEnv, { query: "bob@" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["pay_p2", "pay_p4"]);

    const active = await listSubscriptionPaymentsAdminPage(testEnv, { status: "active" });
    expect(active.items.map((item) => item.id)).toEqual(["pay_p1", "pay_p3", "pay_p4"]);

    const expired = await listSubscriptionPaymentsAdminPage(testEnv, { status: "expired" });
    expect(expired.items.map((item) => item.id)).toEqual(["pay_p2"]);

    const clamped = await listSubscriptionPaymentsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const payment = await getSubscriptionPaymentAdmin(testEnv, "pay_p1");
    expect(payment?.memberName).toBe("Alice");
    expect(payment?.subscriptionName).toBe("Annual");
    expect(payment?.isActive).toBe(true);
    expect(await getSubscriptionPaymentAdmin(testEnv, "missing-payment")).toBeNull();

    const options = await listPaymentFormOptionsAdmin(testEnv);
    expect(options.members.map((member) => member.name)).toEqual(["Alice", "Bob"]);
    expect(options.subscriptions.map((plan) => plan.name)).toEqual(["Annual", "Lifetime"]);
  });
});

describe("Staff groups admin list data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db
      .insert(permissions)
      .values({
        key: "events.event.view",
        area: "events",
        resource: "event",
        action: "view",
        label: "View events",
        description: "View events in the admin workbench.",
        kind: "action",
        createdAt: new Date(now),
        updatedAt: new Date(now),
      })
      .onConflictDoNothing();
    await db.insert(staffGroups).values([
      {
        id: "grp_board",
        name: "Board",
        description: "Board members",
        isSystem: true,
        createdAt: new Date(now - 4),
        updatedAt: new Date(now - 4),
      },
      {
        id: "grp_crew",
        name: "Event crew",
        description: "Event helpers",
        isSystem: false,
        createdAt: new Date(now - 3),
        updatedAt: new Date(now - 3),
      },
      {
        id: "grp_treasurers",
        name: "Treasurers",
        description: "Money team",
        isSystem: true,
        createdAt: new Date(now - 2),
        updatedAt: new Date(now - 2),
      },
      {
        id: "grp_web",
        name: "Webmasters",
        description: "Website team",
        isSystem: false,
        createdAt: new Date(now - 1),
        updatedAt: new Date(now - 1),
      },
    ]);
    await db.insert(staffGroupPermissions).values({
      groupId: "grp_board",
      permissionKey: "events.event.view",
    });
  });

  afterAll(async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare("DELETE FROM staff_group_permissions"),
      testEnv.DB.prepare("DELETE FROM staff_groups"),
    ]);
  });

  it("pages, searches, and filters staff groups", async () => {
    const page = await listStaffGroupsPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((group) => group.id)).toEqual(["grp_board", "grp_crew"]);
    expect(page.items[0]?.permissionCount).toBe(1);
    expect(page.items[0]?.memberCount).toBe(0);

    const secondPage = await listStaffGroupsPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((group) => group.id)).toEqual(["grp_treasurers", "grp_web"]);

    const byName = await listStaffGroupsPage(testEnv, { query: "WEB" });
    expect(byName.items.map((group) => group.id)).toEqual(["grp_web"]);

    const byDescription = await listStaffGroupsPage(testEnv, { query: "money" });
    expect(byDescription.items.map((group) => group.id)).toEqual(["grp_treasurers"]);

    const system = await listStaffGroupsPage(testEnv, { kind: "system" });
    expect(system.items.map((group) => group.id)).toEqual(["grp_board", "grp_treasurers"]);

    const custom = await listStaffGroupsPage(testEnv, { kind: "custom" });
    expect(custom.items.map((group) => group.id)).toEqual(["grp_crew", "grp_web"]);

    const clamped = await listStaffGroupsPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });
});

describe("Staff group member picker server search", () => {
  beforeAll(async () => {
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

describe("Alumni admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(alumniEmailRecipients).values([
      { id: "recipient_b", email: "b@example.invalid" },
      { id: "recipient_a", email: "a@example.invalid" },
      { id: "recipient_c", email: "c@example.invalid" },
    ]);
    await db.insert(alumniSubmissions).values([
      {
        id: "sub_alice",
        email: "alice@example.invalid",
        fullName: "Alice",
        graduationYear: 2020,
        operation: "CREATE",
        payloadJson: '{"phone":"123"}',
        sheetReference: "Sheet!A2",
        syncedAt: new Date(now),
        createdAt: new Date(now),
      },
      {
        id: "sub_bob",
        email: "bob@example.invalid",
        fullName: "Bob",
        graduationYear: null,
        operation: "UPDATE",
        payloadJson: '{"newsletter":true}',
        sheetReference: null,
        syncedAt: null,
        createdAt: new Date(now - day),
      },
      {
        id: "sub_carol",
        email: "carol@example.invalid",
        fullName: "Carol",
        graduationYear: 2019,
        operation: "CREATE",
        payloadJson: "{}",
        sheetReference: null,
        syncedAt: new Date(now - 2 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "sub_dave",
        email: "dave@example.invalid",
        fullName: "Dave",
        graduationYear: null,
        operation: "UPDATE",
        payloadJson: '{"city":"Helsinki"}',
        sheetReference: null,
        syncedAt: null,
        createdAt: new Date(now - 3 * day),
      },
    ]);
  });

  it("pages and searches alumni mailing recipients", async () => {
    const page = await listAlumniRecipientsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["recipient_a", "recipient_b"]);

    const secondPage = await listAlumniRecipientsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["recipient_c"]);

    const byEmail = await listAlumniRecipientsAdminPage(testEnv, { query: "B@EXAMPLE" });
    expect(byEmail.items.map((item) => item.id)).toEqual(["recipient_b"]);

    const missing = await listAlumniRecipientsAdminPage(testEnv, { query: "nobody" });
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);

    const clamped = await listAlumniRecipientsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("pages, searches, and filters alumni submissions and loads one submission", async () => {
    const page = await listAlumniSubmissionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["sub_alice", "sub_bob"]);

    const secondPage = await listAlumniSubmissionsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["sub_carol", "sub_dave"]);

    const byName = await listAlumniSubmissionsAdminPage(testEnv, { query: "BOB" });
    expect(byName.items.map((item) => item.id)).toEqual(["sub_bob"]);

    const byOperation = await listAlumniSubmissionsAdminPage(testEnv, { query: "update" });
    expect(byOperation.items.map((item) => item.id)).toEqual(["sub_bob", "sub_dave"]);

    const byPayload = await listAlumniSubmissionsAdminPage(testEnv, { query: "newsletter" });
    expect(byPayload.items.map((item) => item.id)).toEqual(["sub_bob"]);

    const pending = await listAlumniSubmissionsAdminPage(testEnv, { sync: "pending" });
    expect(pending.items.map((item) => item.id)).toEqual(["sub_bob", "sub_dave"]);

    const synced = await listAlumniSubmissionsAdminPage(testEnv, { sync: "synced" });
    expect(synced.items.map((item) => item.id)).toEqual(["sub_alice", "sub_carol"]);

    const detail = await getAlumniSubmissionAdmin(testEnv, "sub_bob");
    expect(detail?.fullName).toBe("Bob");
    expect(detail?.payloadJson).toBe('{"newsletter":true}');
    expect(await getAlumniSubmissionAdmin(testEnv, "missing-submission")).toBeNull();
  });
});

describe("Functionaries admin list and change data", () => {
  beforeAll(async () => {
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
