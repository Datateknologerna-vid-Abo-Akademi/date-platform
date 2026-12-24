import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";

describe("Django -> D1 migration pipeline parity", () => {
  it("maps natural foreign keys from dumpdata without dropping staff group memberships", () => {
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "auth.permission",
          pk: 7,
          fields: {
            codename: "view_question",
            content_type: ["polls", "question"],
          },
        },
        {
          model: "auth.group",
          pk: 1,
          fields: {
            name: "styrelse",
            permissions: [["view_question", "polls", "question"]],
          },
        },
        {
          model: "members.member",
          pk: 42,
          fields: {
            username: "natural-key-member",
            email: "natural-key-member@example.test",
            is_active: true,
            groups: [["styrelse"]],
          },
        },
      ],
      "date",
      1_760_000_000_000,
    );

    expect(report.counts.staffGroupPermissions).toBe(1);
    expect(report.counts.staffGroupMembers).toBe(1);
    expect(report.warnings).toEqual([]);
    expect(report.statements.some((statement) => statement.sql.includes("legacy_group_1"))).toBe(
      true,
    );
  });

  it("deterministically maps Django dumpdata records preserving legacy IDs, password hashes, subscriptions, event fields, billing configs, and content", () => {
    const fixture: DjangoDumpObject[] = [
      { model: "auth.group", pk: 1, fields: { name: "styrelse" } },
      {
        model: "members.membershiptype",
        pk: 2,
        fields: { name: "Ordinarie medlem", permission_profile: "ORDINARY" },
      },
      {
        model: "members.subscription",
        pk: 5,
        fields: {
          membership_type: 2,
          name: "Årsavgift",
          price: "15.00",
          does_expire: true,
          renewal_scale: "year",
          renewal_period: 1,
        },
      },
      {
        model: "members.member",
        pk: 42,
        fields: {
          username: "kanin",
          email: "Kanin@Abo.FI",
          first_name: "Herr",
          last_name: "Kanin",
          password: "pbkdf2_sha256$870000$testsalt$FakeHashDigestValueHere==",
          is_active: true,
          is_superuser: false,
          groups: [1],
          membership_type: 2,
          city: "Åbo",
          year_of_admission: 2023,
          date_joined: "2023-09-01T10:00:00Z",
        },
      },
      {
        model: "members.subscriptionpayment",
        pk: 77,
        fields: {
          member: 42,
          subscription: 5,
          date_paid: "2026-09-01T10:00:00Z",
          date_expires: "2027-09-01T10:00:00Z",
          amount_paid: "11.75",
        },
      },
      {
        model: "events.event",
        pk: 100,
        fields: {
          slug: "arsfest-2026",
          title_sv: "Årsfest 2026",
          title_en: "Annual Ball 2026",
          content_sv: "Välkommen!",
          event_date_start: "2026-10-24T17:00:00Z",
          event_date_end: "2026-10-25T03:00:00Z",
          sign_up: true,
          members_only: true,
          sign_up_members: "2026-09-05T12:00:00Z",
          sign_up_others: "2026-09-06T12:00:00Z",
          sign_up_max_participants: 150,
          attendee_nr_counter: 10,
          title_shine: true,
          redirect_link: " https://biologica.fi/events/event_2/ ",
          created_time: "2026-08-01T12:00:00Z",
          published_time: "2026-09-01T12:00:00Z",
          author: 42,
        },
      },
      {
        model: "events.eventregistrationform",
        pk: 200,
        fields: {
          event: 100,
          name: "diet",
          name_sv: "Specialkost",
          name_en: "Dietary requirements",
          type: "choice",
          required: false,
          choice_list: "Ingen, Vegetarisk, Vegansk",
          choice_number: 10,
        },
      },
      {
        model: "events.eventattendees",
        pk: 500,
        fields: {
          event: 100,
          email: "kanin@abo.fi",
          first_name: "Herr",
          last_name: "Kanin",
          anonymous: false,
          attendee_nr: 10,
          preferences: { diet: "Vegetarisk" },
          time_registered: "2026-09-10T12:00:05Z",
        },
      },
      {
        model: "billing.eventbillingconfiguration",
        pk: 800,
        fields: {
          event: 100,
          integration_type: "invoice",
          due_date: "2026-09-24T12:00:06Z",
          price: "85.50",
          currency: "EUR",
        },
      },
      {
        model: "billing.eventinvoice",
        pk: 900,
        fields: {
          event: 100,
          participant: 500,
          invoice_number: "2026-0001",
          reference_number: "1234561",
          amount: "85.50",
          currency: "EUR",
          invoice_date: "2026-09-10T12:00:06Z",
          due_date: "2026-09-24T12:00:06Z",
        },
      },
      {
        model: "staticpages.staticpage",
        pk: 10,
        fields: {
          slug: "styrelsen",
          title_sv: "Styrelsen",
          title_en: "Board",
          content_sv: "Om styrelsen",
          members_only: false,
          published: true,
        },
      },
      {
        model: "news.post",
        pk: 11,
        fields: {
          slug: "hoststart-2026",
          title_sv: "Höststart 2026",
          content_sv: "Välkommen tillbaka!",
          author: 42,
          published_time: "2026-08-25T09:00:00Z",
          created_date: "2026-08-24T18:00:00Z",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(fixture, "date", 1_760_000_000_000);
    expect(report.association).toBe("date");
    expect(report.counts).toEqual({
      staffGroups: 1,
      staffGroupPermissions: 0,
      staffGroupMembers: 1,
      memberPermissions: 0,
      membershipTypes: 1,
      subscriptions: 1,
      users: 1,
      subscriptionPayments: 1,
      pollVotes: 0,
      events: 1,
      eventRegistrationFields: 1,
      attendees: 1,
      billingConfigurations: 1,
      invoices: 1,
      staticPages: 1,
      newsCategories: 0,
      newsPosts: 1,
      navigationItems: 0,
      adBanners: 0,
      instagramEmbeds: 0,
      functionaryRoles: 0,
      functionaryAssignments: 0,
      feedbackRecipients: 0,
      feedbackSubmissions: 0,
      feedbackSettings: 0,
      harassmentRecipients: 0,
      harassmentReports: 0,
      galleryAlbums: 0,
      galleryPhotos: 0,
      archiveCollections: 0,
      archiveDocuments: 0,
      examArchives: 0,
      examFiles: 0,
      publicationCollections: 0,
      publicationCollectionAllowedTypes: 0,
      publications: 0,
      pollQuestions: 0,
      pollChoices: 0,
      bookingRooms: 0,
      roomClosures: 0,
      roomBookings: 0,
      bookingSettings: 0,
      expenseClaims: 0,
      expenseReceipts: 0,
      alumniRecipients: 0,
      alumniUpdateTokens: 0,
      attendanceEvents: 0,
      attendanceNonMembers: 0,
      attendanceChanges: 0,
      attendancePolls: 0,
      examBankSettings: 0,
      ctfEvents: 0,
      ctfFlags: 0,
      ctfPostMortems: 0,
      ctfGuesses: 0,
      klotterPosts: 0,
      luciaCandidates: 0,
      twoFactorDevices: 0,
      backupCodes: 0,
      passkeys: 0,
      skipped: 0,
    });

    const combinedSql = report.statements.map((s) => s.sql).join("\n");
    expect(combinedSql).toContain("pbkdf2_sha256$870000$testsalt$FakeHashDigestValueHere==");
    expect(combinedSql).toContain("'kanin@abo.fi'");
    expect(combinedSql).toContain("1500"); // 15.00 EUR subscription
    expect(combinedSql).toContain("1175"); // 11.75 EUR received
    expect(combinedSql).toContain("'legacy_event_100'");
    expect(combinedSql).toContain("8550"); // 85.50 EUR invoice & billing config
    expect(combinedSql).toContain("'1234561'");
    expect(combinedSql).toContain("'styrelsen'");
    expect(combinedSql).toContain("'hoststart-2026'");

    const eventSql = report.statements.find((entry) => entry.table === "events")?.sql ?? "";
    expect(eventSql).toContain("1788609600000"); // sign_up_members
    expect(eventSql).toContain("1785585600000"); // created_time
  });

  it("maps integer poll profiles, restricted voter locks, and association booking instructions", () => {
    const fixture: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 12,
        fields: { username: "poll-member", email: "poll@example.test", is_active: true },
      },
      {
        model: "polls.question",
        pk: 20,
        fields: {
          question_text: "Restricted",
          voting_options: 3,
          published_time: "2026-01-01T00:00:00Z",
        },
      },
      {
        model: "polls.question",
        pk: 21,
        fields: {
          question_text: "Anyone",
          voting_options: 1,
          published_time: "2026-01-01T00:00:00Z",
        },
      },
      {
        model: "polls.question",
        pk: 22,
        fields: { question_text: "Django default", published_time: "2026-01-01T00:00:00Z" },
      },
      {
        model: "polls.vote",
        pk: 1,
        fields: { question: 20, user: 12, voted_at: "2026-02-01T00:00:00Z" },
      },
      {
        model: "polls.vote",
        pk: 2,
        fields: { question: 21, user: 12, voted_at: "2026-02-02T00:00:00Z" },
      },
      {
        model: "polls.vote",
        pk: 3,
        fields: { question: 22, user: 12, voted_at: "2026-02-03T00:00:00Z" },
      },
      { model: "booking.bookingsettings", pk: 1, fields: { code_instructions: "Ask the board." } },
    ];

    const report = mapDjangoDumpToD1Sql(fixture, "date", 1_760_000_000_000);
    expect(report.counts.pollVotes).toBe(1);
    expect(report.counts.bookingSettings).toBe(1);
    expect(report.warnings).toEqual([]);
    const pollSql = report.statements.filter((entry) => entry.table === "poll_questions");
    expect(pollSql[0]?.sql).toContain("'ordinary_members'");
    expect(pollSql[1]?.sql).toContain("'anyone'");
    expect(pollSql[2]?.sql).toContain("'anyone'");
    const voteSql = report.statements.filter((entry) => entry.table === "poll_votes");
    expect(voteSql).toHaveLength(1);
    expect(voteSql[0]?.sql).toContain(", NULL,");
    expect(report.statements.find((entry) => entry.table === "booking_settings")?.sql).toContain(
      "Ask the board.",
    );
  });

  it("maps Django publication visibility, inactive state, password hashes, and membership allowlists fail-closed", () => {
    const fixture: DjangoDumpObject[] = [
      {
        model: "members.membershiptype",
        pk: 10,
        fields: { name: "Ordinarie medlem", permission_profile: 2 },
      },
      {
        model: "members.membershiptype",
        pk: 11,
        fields: { name: "Stödjande medlem", permission_profile: 3 },
      },
      {
        model: "publications.publicationcollection",
        pk: 1,
        fields: {
          slug: "pub-public",
          title: "Public Collection",
          visibility: "public",
          is_active: true,
          ordering: 1,
        },
      },
      {
        model: "publications.publicationcollection",
        pk: 2,
        fields: {
          slug: "pub-login",
          title: "Login Collection",
          visibility: "login",
          is_active: true,
          ordering: 2,
        },
      },
      {
        model: "publications.publicationcollection",
        pk: 3,
        fields: {
          slug: "pub-membership",
          title: "Membership Collection",
          visibility: "membership",
          allowed_membership_types: [10, 11],
          is_active: true,
          ordering: 3,
        },
      },
      {
        model: "publications.publicationcollection",
        pk: 4,
        fields: {
          slug: "pub-password",
          title: "Password Collection",
          visibility: "password",
          password_hash: "pbkdf2_sha256$10000$salt$hashval==",
          is_active: true,
          ordering: 4,
        },
      },
      {
        model: "publications.publicationcollection",
        pk: 5,
        fields: {
          slug: "pub-inactive",
          title: "Inactive Public Collection",
          visibility: "public",
          is_active: false,
          ordering: 5,
        },
      },
      {
        model: "publications.publicationcollection",
        pk: 6,
        fields: {
          slug: "pub-unknown",
          title: "Unknown Visibility Collection",
          visibility: "mystery_mode",
          is_active: true,
          ordering: 6,
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(fixture, "date", 1_760_000_000_000);
    expect(report.counts.publicationCollections).toBe(6);
    expect(report.counts.publicationCollectionAllowedTypes).toBe(2);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toContain("mapped fail-closed to 'hidden'");

    const colSql = report.statements
      .filter((entry) => entry.table === "publication_collections")
      .map((entry) => entry.sql);
    expect(colSql[0]).toContain("'public'");
    expect(colSql[1]).toContain("'login'");
    expect(colSql[2]).toContain("'membership_types'");
    expect(colSql[3]).toContain("'password'");
    expect(colSql[3]).toContain("pbkdf2_sha256$10000$salt$hashval==");
    expect(colSql[4]).toContain("'public', NULL, 0, 5");
    expect(colSql[5]).toContain("'hidden'");

    const allowSql = report.statements
      .filter(
        (entry) =>
          entry.table === "publication_collection_allowed_types" && entry.sql.startsWith("INSERT"),
      )
      .map((entry) => entry.sql);
    expect(allowSql).toHaveLength(2);
    expect(allowSql[0]).toContain("legacy_mt_10");
    expect(allowSql[1]).toContain("legacy_mt_11");
  });

  it("preserves empty-email superusers, instagram.igurl embeds, event parent/avec/image fields, and gallery album covers", () => {
    const fixture: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 1,
        fields: {
          username: "rootadmin",
          email: "",
          is_active: true,
          is_superuser: true,
          groups: [],
        },
      },
      {
        model: "events.event",
        pk: 20,
        fields: {
          slug: "parent-ball",
          title: "Parent Ball",
          event_date_start: "2026-10-10T18:00:00Z",
          event_date_end: "2026-10-10T23:00:00Z",
          sign_up: true,
          sign_up_avec: true,
          s3_image: "events/ball.jpg",
          background_image_layout: "sides",
          redirect_link: " https://biologica.fi/events/event_2/ ",
          author: 1,
        },
      },
      {
        model: "events.event",
        pk: 21,
        fields: {
          slug: "child-ball",
          title: "Child Ball",
          event_date_start: "2026-10-10T18:00:00Z",
          event_date_end: "2026-10-10T23:00:00Z",
          parent: 20,
          author: 1,
        },
      },
      {
        model: "instagram.igurl",
        pk: 30,
        fields: {
          url: "https://instagram.com/p/abc123/",
          image: "",
          shortcode: "abc123",
        },
      },
      {
        model: "instagram.igurl",
        pk: 31,
        fields: {
          url: "",
          image: "instagram/ig-31.jpg",
          shortcode: "def456",
        },
      },
      {
        model: "gallery.album",
        pk: 40,
        fields: {
          title: "Gala Photos",
          pub_date: "2026-10-12T10:00:00Z",
          hide_for_gulis: false,
          thumbnail: "gallery/gala/cover.jpg",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(fixture, "kk", 1_760_000_000_000);
    expect(report.counts.users).toBe(1);
    expect(report.counts.skipped).toBe(0);
    expect(report.counts.instagramEmbeds).toBe(2);
    expect(report.counts.events).toBe(2);
    expect(report.counts.galleryAlbums).toBe(1);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toContain("missing-email-1@legacy.invalid");

    const userSql = report.statements.find((s) => s.table === "user")?.sql ?? "";
    expect(userSql).toContain("'missing-email-1@legacy.invalid'");
    expect(userSql).toContain(", 0, 'rootadmin'");

    const eventSqls = report.statements.filter((s) => s.table === "events").map((s) => s.sql);
    expect(eventSqls[0]).toContain("'events/ball.jpg'");
    expect(eventSqls[0]).toContain("'sides'");
    expect(eventSqls[0]).toContain("'https://biologica.fi/events/event_2/'");
    expect(eventSqls[1]).toContain("'legacy_event_20'");

    const igSqls = report.statements
      .filter((s) => s.table === "instagram_embeds")
      .map((s) => s.sql);
    expect(igSqls[0]).toContain("'https://instagram.com/p/abc123/'");
    expect(igSqls[0]).toContain("'abc123'");
    expect(igSqls[1]).toContain("'instagram/ig-31.jpg'");
    expect(igSqls[1]).toContain("'def456'");

    const albumSql = report.statements.find((s) => s.table === "gallery_albums")?.sql ?? "";
    expect(albumSql).toContain("'gallery/gala/cover.jpg'");
  });

  it("maps feedback intro settings, alumni update tokens, and expense submission fields", () => {
    const fixture: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 5,
        fields: { username: "payer", email: "payer@example.test", is_active: true },
      },
      {
        model: "feedback.feedbackformsettings",
        pk: 1,
        fields: {
          intro_text: "Tell us what you think",
          intro_text_sv: "Säg vad du tycker",
          intro_text_en: "Tell us what you think",
          intro_text_fi: "Kerro mielipiteesi",
        },
      },
      {
        model: "alumni.alumniupdatetoken",
        pk: 3,
        fields: {
          token: "11111111-2222-3333-4444-555555555555",
          email: "Alum@Example.Test",
          created_at: "2026-12-10T10:00:00Z",
        },
      },
      {
        model: "expenses.expenseclaim",
        pk: 4,
        fields: {
          submitted_by: 5,
          recipient_name: "Payer",
          description: "Snacks",
          amount: "12.34",
          payment_method: "bank",
          bank_account: "FI00 0000 0000 0000 00",
          status: "pending",
          submitted_at: "2026-12-11T11:00:00Z",
          pdf: "expenses/pdfs/2026/claim.pdf",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(fixture, "date", 1_760_000_000_000);
    expect(report.counts.feedbackSettings).toBe(1);
    expect(report.counts.alumniUpdateTokens).toBe(1);
    expect(report.counts.expenseClaims).toBe(1);

    const feedbackSql = report.statements.find((s) => s.table === "feedback_settings")?.sql ?? "";
    expect(feedbackSql).toContain("'Säg vad du tycker'");
    expect(feedbackSql).toContain("'Tell us what you think'");
    expect(feedbackSql).toContain("'Kerro mielipiteesi'");

    const tokenSql = report.statements.find((s) => s.table === "alumni_update_tokens")?.sql ?? "";
    const expectedTokenHash = crypto
      .createHash("sha256")
      .update("11111111-2222-3333-4444-555555555555")
      .digest("hex");
    expect(tokenSql).not.toContain("11111111-2222-3333-4444-555555555555");
    expect(tokenSql).toContain(expectedTokenHash);
    expect(tokenSql).toContain("'alum@example.test'");
    expect(tokenSql).toContain("1796983200000"); // 2026-12-10T10:00:00Z + 24h

    const expenseSql = report.statements.find((s) => s.table === "expense_claims")?.sql ?? "";
    expect(expenseSql).toContain("'expenses/pdfs/2026/claim.pdf'");
    expect(expenseSql).toContain("1796986800000"); // 2026-12-11T11:00:00Z
  });

  it("splits oversized editor content into D1-safe statements that reconstruct the value", () => {
    const largeContent = `<p>${"a".repeat(180_000)}'quoted'</p>`;
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "events.event",
          pk: 7,
          fields: {
            slug: "large-event",
            title_sv: "Large event",
            content_sv: largeContent,
            event_date_start: "2026-10-01T12:00:00Z",
            event_date_end: "2026-10-01T14:00:00Z",
          },
        },
      ],
      "date",
      1_760_000_000_000,
    );

    const eventStatements = report.statements.filter((s) => s.table === "events");
    expect(eventStatements.length).toBeGreaterThan(2);
    for (const statement of eventStatements) {
      expect(new TextEncoder().encode(statement.sql).length).toBeLessThan(80_000);
    }
    expect(eventStatements[0]?.sql).toContain("INSERT INTO events");
    expect(eventStatements[0]?.sql).not.toContain("a".repeat(1_000));
    expect(eventStatements[1]?.sql).toContain("UPDATE events SET content_sv =");
    expect(eventStatements[2]?.sql).toContain("UPDATE events SET content_sv = content_sv ||");
  });

  it("maps booking, expenses, alumni, attendance, CTF, klotterplanket, and lucia records deterministically", () => {
    const dump: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 10,
        fields: {
          username: "treasurer",
          email: "treasurer@abo.fi",
          first_name: "T",
          last_name: "Kassor",
          is_active: true,
        },
      },
      {
        model: "booking.room",
        pk: 1,
        fields: { slug: "axelia", name_sv: "Axelia", code_generation: 3, is_active: true },
      },
      {
        model: "booking.closure",
        pk: 2,
        fields: {
          room: 1,
          start: "2026-12-24T00:00:00Z",
          end: "2026-12-26T00:00:00Z",
          description: "Christmas",
        },
      },
      {
        model: "booking.booking",
        pk: 3,
        fields: {
          room: 1,
          author: 10,
          title: "Board sync",
          booker_name: "T Kassor",
          booker_email: "treasurer@abo.fi",
          description: "Monthly meeting",
          start: "2026-11-10T16:00:00Z",
          end: "2026-11-10T18:00:00Z",
        },
      },
      {
        model: "expenses.expenseclaim",
        pk: 4,
        fields: {
          submitted_by: 10,
          recipient_name: "T Kassor",
          description: "Snacks",
          amount: "24.90",
          payment_method: "bank",
          bank_account: "FI21 1234 5600 0007 85",
          status: "approved",
          signed_by: 10,
          treasurer_signature_date: "2026-11-05T10:00:00Z",
        },
      },
      {
        model: "expenses.expensereceipt",
        pk: 5,
        fields: {
          claim: 4,
          file: "expenses/receipts/2026/opaque-uuid.pdf",
          size_bytes: 12345,
        },
      },
      {
        model: "alumni.alumniemailrecipient",
        pk: 6,
        fields: { email: "alumn@abo.fi" },
      },
      {
        model: "attendance.attendanceevent",
        pk: 7,
        fields: {
          slug: "hostmote-2026",
          title: "Höstmöte 2026",
          start_datetime: "2026-11-15T17:00:00Z",
          end_datetime: "2026-11-15T20:00:00Z",
          code_secret: "totp-secret-hex",
          code_validity_time: 30,
        },
      },
      {
        model: "ctf.ctf",
        pk: 8,
        fields: {
          slug: "date-ctf-2026",
          title_sv: "DaTe CTF 2026",
          start_date: "2026-10-01T12:00:00Z",
          end_date: "2026-10-02T12:00:00Z",
          published_time: "2026-09-20T12:00:00Z",
        },
      },
      {
        model: "ctf.flag",
        pk: 9,
        fields: {
          ctf: 8,
          slug: "warmup",
          title: "Warmup",
          flag: "DATE{hello_world}",
          solver: 10,
          solved_date: "2026-10-01T12:05:00Z",
        },
      },
      {
        model: "ctf.postmortem",
        pk: 11,
        fields: {
          ctf: 8,
          overview: "Writeups for 2026",
          published_time: "2026-10-03T12:00:00Z",
        },
      },
      {
        model: "attendance.nonmemberattendee",
        pk: 14,
        fields: { name: "Gäst Gästsson" },
      },
      {
        model: "attendance.attendancechange",
        pk: 15,
        fields: {
          event: 7,
          non_member: 14,
          type: 0,
          timestamp: "2026-11-15T17:05:00Z",
        },
      },
      {
        model: "ctf.guess",
        pk: 16,
        fields: {
          ctf: 8,
          flag: 9,
          user: 10,
          guess: "DATE{hello_world}",
          correct: true,
          timestamp: "2026-10-01T12:05:00Z",
        },
      },
      {
        model: "exambank.exambankaccesssettings",
        pk: 17,
        fields: { require_sign_in: false, password_hash: "pbkdf2_sha256$1$salt$hash" },
      },
      {
        model: "klotterplanket.post",
        pk: 12,
        fields: {
          pseudonym: "SF-Gulis",
          content: "Hej alla!",
          created_at: "2026-11-01T10:00:00Z",
        },
      },
      {
        model: "lucia.candidate",
        pk: 13,
        fields: {
          slug: "kandidat-1",
          title: "Kandidat 1",
          content: "Presentation",
          published_time: "2026-11-20T10:00:00Z",
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(dump, "date", 1_760_000_000_000);
    expect(report.counts.bookingRooms).toBe(1);
    expect(report.counts.roomClosures).toBe(1);
    expect(report.counts.roomBookings).toBe(1);
    expect(report.counts.expenseClaims).toBe(1);
    expect(report.counts.expenseReceipts).toBe(1);
    expect(report.counts.alumniRecipients).toBe(1);
    expect(report.counts.attendanceEvents).toBe(1);
    expect(report.counts.attendanceNonMembers).toBe(1);
    expect(report.counts.attendanceChanges).toBe(1);
    expect(report.counts.examBankSettings).toBe(1);
    expect(report.counts.ctfEvents).toBe(1);
    expect(report.counts.ctfFlags).toBe(1);
    expect(report.counts.ctfPostMortems).toBe(1);
    expect(report.counts.ctfGuesses).toBe(1);
    expect(report.counts.klotterPosts).toBe(1);
    expect(report.counts.luciaCandidates).toBe(1);

    const sql = report.statements.map((s) => s.sql).join("\n");
    expect(sql).toContain("INSERT INTO bookable_rooms");
    expect(sql).toContain("INSERT INTO room_closures");
    expect(sql).toContain("INSERT INTO room_bookings");
    expect(sql).toContain("INSERT INTO expense_claims");
    expect(sql).toContain("2490"); // 24.90 EUR in cents
    expect(sql).toContain("INSERT INTO expense_receipts");
    expect(sql).toContain("INSERT INTO alumni_email_recipients");
    expect(sql).toContain("INSERT INTO attendance_events");
    expect(sql).toContain("INSERT INTO attendance_changes");
    expect(sql).toContain("INSERT INTO ctf_guesses");
    expect(sql).toContain("INSERT INTO exam_bank_settings");
    expect(sql).toContain("INSERT INTO ctf_events");
    expect(sql).toContain("DATE{hello_world}");
    expect(sql).toContain("INSERT INTO ctf_post_mortems");
    expect(sql).toContain("INSERT INTO klotter_posts");
    expect(sql).toContain("INSERT INTO lucia_candidates");
  });
});
