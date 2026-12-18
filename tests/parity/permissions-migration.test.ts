import { describe, expect, it } from "vitest";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";

describe("Django real-shape permissions, profiles, and subscriptions migration parity", () => {
  it("maps integer permission profiles 1..5, warns and skips unknown values, imports group/user permissions, and imports subscriptions without membership_type", () => {
    const realShapeDump: DjangoDumpObject[] = [
      // Content types + auth.Permission rows matching Django dumpdata
      {
        model: "contenttypes.contenttype",
        pk: 10,
        fields: { app_label: "events", model: "event" },
      },
      { model: "contenttypes.contenttype", pk: 11, fields: { app_label: "news", model: "post" } },
      { model: "contenttypes.contenttype", pk: 12, fields: { app_label: "auth", model: "group" } },
      {
        model: "contenttypes.contenttype",
        pk: 13,
        fields: { app_label: "social", model: "harassment" },
      },
      {
        model: "contenttypes.contenttype",
        pk: 14,
        fields: { app_label: "admin", model: "logentry" },
      },
      {
        model: "auth.permission",
        pk: 101,
        fields: { content_type: 10, codename: "change_event", name: "Can change event" },
      },
      {
        model: "auth.permission",
        pk: 102,
        fields: { content_type: 11, codename: "view_post", name: "Can view post" },
      },
      {
        model: "auth.permission",
        pk: 103,
        fields: { content_type: 12, codename: "change_group", name: "Can change group" },
      },
      {
        model: "auth.permission",
        pk: 104,
        fields: { content_type: 13, codename: "view_harassment", name: "Can view harassment" },
      },
      {
        model: "auth.permission",
        pk: 105,
        fields: { content_type: 14, codename: "view_logentry", name: "Can view log entry" },
      },
      {
        model: "auth.permission",
        pk: 106,
        fields: { content_type: 10, codename: "unknown_custom_perm", name: "Unknown" },
      },

      // Staff group (in association.staffGroups) + custom non-staff group
      {
        model: "auth.group",
        pk: 1,
        fields: { name: "styrelse", permissions: [101, 103, 105, 106] },
      },
      {
        model: "auth.group",
        pk: 2,
        fields: { name: "Festkommitte", permissions: [102] },
      },

      // All 5 Django integer permission profiles + 1 invalid integer profile
      {
        model: "members.membershiptype",
        pk: 1,
        fields: { name: "Gulnäbb", permission_profile: 1 },
      },
      {
        model: "members.membershiptype",
        pk: 2,
        fields: { name: "Ordinarie", permission_profile: 2 },
      },
      {
        model: "members.membershiptype",
        pk: 3,
        fields: { name: "Stödjande", permission_profile: 3 },
      },
      { model: "members.membershiptype", pk: 4, fields: { name: "Senior", permission_profile: 4 } },
      {
        model: "members.membershiptype",
        pk: 5,
        fields: { name: "Extra medlem", permission_profile: 5 },
      },
      {
        model: "members.membershiptype",
        pk: 6,
        fields: { name: "Broken Type", permission_profile: 99 },
      },

      // Real Django subscription shape: NO membership_type field
      {
        model: "members.subscription",
        pk: 20,
        fields: {
          name: "Årsmedlemskap",
          price: "10.00",
          does_expire: true,
          renewal_scale: "year",
          renewal_period: 1,
        },
      },

      // Two members in different groups, one with direct user_permissions
      {
        model: "members.member",
        pk: 50,
        fields: {
          username: "board_alice",
          email: "alice@date.test",
          first_name: "Alice",
          last_name: "Board",
          is_active: true,
          is_superuser: false,
          groups: [1],
          user_permissions: [104],
          membership_type: 2,
        },
      },
      {
        model: "members.member",
        pk: 51,
        fields: {
          username: "fest_bob",
          email: "bob@date.test",
          first_name: "Bob",
          last_name: "Committee",
          is_active: true,
          is_superuser: false,
          groups: [2],
          user_permissions: [],
          membership_type: 4,
        },
      },
      {
        model: "members.subscriptionpayment",
        pk: 70,
        fields: {
          member: 50,
          subscription: 20,
          date_paid: "2026-09-01T10:00:00Z",
          date_expires: "2027-09-01T10:00:00Z",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(realShapeDump, "date", 1_760_000_000_000);

    // 5 valid membership types imported; broken integer 99 skipped with warning
    expect(report.counts.membershipTypes).toBe(5);
    expect(report.counts.skipped).toBe(1);
    expect(report.counts.subscriptions).toBe(1);
    expect(report.counts.subscriptionPayments).toBe(1);
    expect(report.counts.staffGroups).toBe(2);
    expect(report.counts.staffGroupMembers).toBe(2);
    expect(report.counts.memberPermissions).toBe(1);

    const mtSql = report.statements
      .filter((s) => s.table === "membership_types")
      .map((s) => s.sql)
      .join("\n");
    expect(mtSql).toContain("'freshman'");
    expect(mtSql).toContain("'ordinary'");
    expect(mtSql).toContain("'supporting'");
    expect(mtSql).toContain("'senior'");
    expect(mtSql).toContain("'non_voting'");
    expect(mtSql).not.toContain("Broken Type");

    // Subscriptions SQL has no membership_type_id
    const subSql = report.statements
      .filter((s) => s.table === "subscriptions")
      .map((s) => s.sql)
      .join("\n");
    expect(subSql).not.toContain("membership_type_id");
    expect(subSql).toContain("'Årsmedlemskap'");

    // Staff and custom groups both receive their mapped action permissions directly (admin access is derived)
    const groupPermSql = report.statements
      .filter((s) => s.table === "staff_group_permissions")
      .map((s) => s.sql);
    expect(groupPermSql).toContainEqual(
      expect.stringContaining(
        "SELECT id, 'events.event.change' FROM staff_groups WHERE name = 'styrelse'",
      ),
    );
    expect(groupPermSql).toContainEqual(
      expect.stringContaining(
        "SELECT id, 'system.group.manage' FROM staff_groups WHERE name = 'styrelse'",
      ),
    );
    expect(groupPermSql).toContainEqual(
      expect.stringContaining(
        "SELECT id, 'system.audit.view' FROM staff_groups WHERE name = 'styrelse'",
      ),
    );
    expect(groupPermSql).toContainEqual(
      expect.stringContaining(
        "SELECT id, 'news.post.view' FROM staff_groups WHERE name = 'Festkommitte'",
      ),
    );

    // Direct user permission mapped cleanly
    const memberPermSql = report.statements
      .filter((s) => s.table === "member_permissions")
      .map((s) => s.sql)
      .join("\n");
    expect(memberPermSql).toContain("('legacy_user_50', 'harassment.report.view'");

    // Warnings emitted for unknown profile and unmapped codename
    expect(report.warnings.some((w) => w.includes("permission_profile=99"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("events.unknown_custom_perm"))).toBe(true);
  });

  it("maps equivalent model aliases without granting broader access for the remaining codenames", () => {
    const equivalents = [
      [["view_ctf", "ctf", "ctf"], "ctf.event.view"],
      [["add_ctf", "ctf", "ctf"], "ctf.event.add"],
      [["change_ctf", "ctf", "ctf"], "ctf.event.change"],
      [["view_pdffile", "publications", "pdffile"], "publications.file.view"],
      [["add_pdffile", "publications", "pdffile"], "publications.file.add"],
      [["change_pdffile", "publications", "pdffile"], "publications.file.change"],
      [["delete_pdffile", "publications", "pdffile"], "publications.file.delete"],
      [["view_functionaryrole", "members", "functionaryrole"], "functionaries.role.view"],
      [["view_functionaryrole", "functionaries", "functionaryrole"], "functionaries.role.view"],
      [["add_functionaryrole", "members", "functionaryrole"], "functionaries.role.add"],
      [["add_functionaryrole", "functionaries", "functionaryrole"], "functionaries.role.add"],
      [["change_functionaryrole", "members", "functionaryrole"], "functionaries.role.change"],
      [["view_functionary", "functionaries", "functionary"], "functionaries.assignment.view"],
      [["add_functionary", "functionaries", "functionary"], "functionaries.assignment.add"],
      [["delete_functionary", "functionaries", "functionary"], "functionaries.assignment.delete"],
      [["view_nonmemberattendee", "attendance", "nonmemberattendee"], "attendance.non_member.view"],
      [["view_alumniemailrecipient", "alumni", "alumniemailrecipient"], "alumni.recipient.view"],
      [["add_alumniemailrecipient", "alumni", "alumniemailrecipient"], "alumni.recipient.add"],
      [
        ["delete_alumniemailrecipient", "alumni", "alumniemailrecipient"],
        "alumni.recipient.delete",
      ],
      [
        ["view_exambankaccesssettings", "exambank", "exambankaccesssettings"],
        "exambank.settings.view",
      ],
      [
        ["change_exambankaccesssettings", "exambank", "exambankaccesssettings"],
        "exambank.settings.change",
      ],
      [["view_feedbacksubmission", "feedback", "feedbacksubmission"], "feedback.submission.view"],
      [
        ["add_feedbackemailrecipient", "feedback", "feedbackemailrecipient"],
        "feedback.settings.change",
      ],
      [
        ["change_feedbackformsettings", "feedback", "feedbackformsettings"],
        "feedback.settings.change",
      ],
      [["view_harassment", "harassment", "harassment"], "harassment.report.view"],
      [["change_harassment", "harassment", "harassment"], "harassment.report.change"],
      [
        ["add_harassmentemailrecipient", "harassment", "harassmentemailrecipient"],
        "harassment.recipient.change",
      ],
      [["delete_functionaryrole", "members", "functionaryrole"], "functionaries.role.delete"],
      [["delete_functionaryrole", "functionaries", "functionaryrole"], "functionaries.role.delete"],
      [
        ["delete_nonmemberattendee", "attendance", "nonmemberattendee"],
        "attendance.non_member.delete",
      ],
      [["view_staticurl", "staticpages", "staticurl"], "pages.navigation.view"],
      [["change_staticpagenav", "staticpages", "staticpagenav"], "pages.navigation.change"],
      [["add_publicfile", "archive", "publicfile"], "archive.document.add"],
    ] as const;
    const held = [
      ["delete_member", "members", "member"],
      ["delete_session", "sessions", "session"],
    ];
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "auth.group",
          pk: 3,
          fields: {
            name: "styrelse",
            permissions: [...equivalents.map(([naturalKey]) => naturalKey), ...held],
          },
        },
      ],
      "date",
    );
    const grants = report.statements.filter(({ table }) => table === "staff_group_permissions");
    const uniqueTargets = new Set(equivalents.map(([, target]) => target));
    expect(grants).toHaveLength(uniqueTargets.size);
    for (const [, target] of equivalents) {
      expect(grants.some(({ sql }) => sql.includes(`'${target}'`))).toBe(true);
    }
    expect(report.warnings).toHaveLength(held.length);
    for (const [codename, app] of held) {
      expect(report.warnings.some((warning) => warning.includes(`"${app}.${codename}"`))).toBe(
        true,
      );
    }
  });
});
