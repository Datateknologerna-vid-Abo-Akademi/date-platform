import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { eventAttendees, eventRegistrationFields } from "@/features/events/schema";
import {
  addEventRegistrationField,
  adminUpdateEventAttendee,
  buildManagementExpiry,
  createAdminEvent,
  deleteEventRegistrationField,
  exportAdminEventAttendeesCsv,
  getManagedRegistration,
  listAdminEventAttendeesPage,
  listEventRegistrationFieldsAdmin,
  registerEventSignup,
  reorderEventAttendeeAdmin,
  signSignupManagementToken,
  updateEventRegistrationField,
  updateManagedRegistration,
} from "@/features/events/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const DAY_MS = 86_400_000;

describe("Events Wave 4B runtime parity (avec, admin editing, reorder, multilingual fields, child CSV)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db
      .insert(user)
      .values({
        id: "wave4b_admin",
        name: "Wave 4B Admin",
        email: "wave4b-admin@example.invalid",
        emailVerified: true,
        isActive: true,
        isSuperuser: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  });

  it("never requires custom fields for avecs, preserves removed-field answers on edit, and returns validation_failed", async () => {
    const now = new Date();
    const start = new Date(now.getTime() + 10 * DAY_MS);
    const end = new Date(start.getTime() + 4 * 60 * 60 * 1000);
    const deadline = new Date(now.getTime() + 8 * DAY_MS);

    const created = await createAdminEvent(testEnv, {
      slug: "wave4b-avec-gala",
      titleSv: "Wave 4B Gala",
      contentSv: "<p>Gala</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: true,
      signUpCancellingDeadline: deadline,
      signUpMaxParticipants: 50,
      avecAllowed: true,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      template: "events/kk100_detail.html",
      redirectLink: null,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave4b_admin",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Add multilingual registration fields (one required choice, one required text, one legacy field to be deleted)
    expect(
      await addEventRegistrationField(testEnv, {
        eventId: created.id,
        name: "menu",
        labelSv: "Meny",
        labelEn: "Menu",
        labelFi: "Menu FI",
        fieldType: "choice",
        required: true,
        publicInfo: true,
        hideForAvec: false,
        choiceList: "Fish, Meat, Vegan",
        choiceNumber: 10,
      }),
    ).toEqual({ ok: true });

    expect(
      await addEventRegistrationField(testEnv, {
        eventId: created.id,
        name: "legacy_song",
        labelSv: "Snapsvisa",
        labelEn: "Drinking song",
        labelFi: "Juomalaulu",
        fieldType: "text",
        required: false,
        publicInfo: false,
        hideForAvec: false,
        choiceList: "",
        choiceNumber: 20,
      }),
    ).toEqual({ ok: true });

    // Primary missing required field fails
    const missingPrimary = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave4b-avec-gala",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada-4b@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: true, isAuthenticated: true },
    );
    expect(missingPrimary).toEqual({ ok: false, code: "invalid_field" });

    // Primary provides required field, avec leaves required field empty -> succeeds!
    const signup = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave4b-avec-gala",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada-4b@example.invalid",
        anonymous: false,
        preferences: { menu: "Fish", legacy_song: "Helan gar" },
        avec: {
          firstName: "Charles",
          lastName: "Babbage",
          email: "charles-4b@example.invalid",
          anonymous: false,
          preferences: { legacy_song: "Halvan" },
        },
      },
      { isMember: true, isAuthenticated: true },
    );
    expect(signup.ok).toBe(true);
    if (!signup.ok || !signup.avecAttendeeId) return;

    // Delete legacy_song field after signup
    const fieldsBeforeDelete = await listEventRegistrationFieldsAdmin(testEnv, created.id);
    const legacyField = fieldsBeforeDelete.find((field) => field.name === "legacy_song");
    expect(legacyField).toBeDefined();
    expect(legacyField?.labelEn).toBe("Drinking song");
    expect(legacyField?.labelFi).toBe("Juomalaulu");
    if (legacyField) {
      await deleteEventRegistrationField(testEnv, legacyField.id);
    }

    const primaryToken = await signSignupManagementToken(
      {
        eventId: created.id,
        attendeeId: signup.attendeeId,
        email: "ada-4b@example.invalid",
        expiresAtMs: buildManagementExpiry({ signUpDeadline: deadline, eventDateEnd: end }),
      },
      testEnv.SIGNING_SECRET ?? "",
    );

    // Invalid choice returns validation_failed with message (NOT invalid_or_expired)
    const badUpdate = await updateManagedRegistration(testEnv, "wave4b-avec-gala", primaryToken, {
      firstName: "Ada",
      lastName: "Lovelace",
      anonymous: false,
      preferences: { menu: "NotOnMenu" },
    });
    expect(badUpdate.ok).toBe(false);
    if (!badUpdate.ok) {
      expect(badUpdate.code).toBe("validation_failed");
      expect("message" in badUpdate ? badUpdate.message : "").toContain("Meny");
    }

    // Valid update preserves legacy_song answer AND allows avec's required field to remain blank
    const goodUpdate = await updateManagedRegistration(testEnv, "wave4b-avec-gala", primaryToken, {
      firstName: "Ada",
      lastName: "Byron",
      anonymous: false,
      preferences: { menu: "Vegan" },
      avec: {
        firstName: "Charles",
        lastName: "Babbage",
        anonymous: true,
        preferences: {},
      },
    });
    expect(goodUpdate).toEqual({ ok: true });

    const managed = await getManagedRegistration(testEnv, "wave4b-avec-gala", primaryToken);
    expect(JSON.parse(managed?.attendee.preferencesJson ?? "{}")).toEqual({
      legacy_song: "Helan gar",
      menu: "Vegan",
    });
    expect(JSON.parse(managed?.avec?.preferencesJson ?? "{}")).toEqual({
      legacy_song: "Halvan",
    });

    // Avec editing their own registration via their own token also does not enforce required fields
    const avecToken = await signSignupManagementToken(
      {
        eventId: created.id,
        attendeeId: signup.avecAttendeeId,
        email: "charles-4b@example.invalid",
        expiresAtMs: buildManagementExpiry({ signUpDeadline: deadline, eventDateEnd: end }),
      },
      testEnv.SIGNING_SECRET ?? "",
    );
    const avecSelfUpdate = await updateManagedRegistration(testEnv, "wave4b-avec-gala", avecToken, {
      firstName: "Charles",
      lastName: "Babbage II",
      anonymous: false,
      preferences: {},
    });
    expect(avecSelfUpdate).toEqual({ ok: true });
    const reloadedAvec = await getManagedRegistration(testEnv, "wave4b-avec-gala", avecToken);
    expect(reloadedAvec?.attendee.lastName).toBe("Babbage II");
    expect(JSON.parse(reloadedAvec?.attendee.preferencesJson ?? "{}")).toEqual({
      legacy_song: "Halvan",
    });
  });

  it("supports admin attendee preferences edit, avec pairing, waitlist reorder, field validation, and child CSV export", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const start = new Date(now.getTime() + 12 * DAY_MS);
    const end = new Date(start.getTime() + 4 * 60 * 60 * 1000);
    const deadline = new Date(now.getTime() + 10 * DAY_MS);

    const parent = await createAdminEvent(testEnv, {
      slug: "wave4b-parent-event",
      titleSv: "Wave 4B Parent",
      contentSv: "<p>Parent</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 2,
      avecAllowed: true,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      template: null,
      redirectLink: null,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave4b_admin",
    });
    expect(parent.ok).toBe(true);
    if (!parent.ok) return;

    const child = await createAdminEvent(testEnv, {
      slug: "wave4b-child-event",
      titleSv: "Wave 4B Child",
      contentSv: "<p>Child</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 10,
      avecAllowed: true,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      template: null,
      redirectLink: null,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: parent.id,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave4b_admin",
    });
    expect(child.ok).toBe(true);
    if (!child.ok) return;

    // Reserved & duplicate field validation in service
    expect(
      await addEventRegistrationField(testEnv, {
        eventId: parent.id,
        name: "email",
        labelSv: "E-post",
        fieldType: "text",
        required: false,
        publicInfo: false,
        choiceList: "",
        choiceNumber: 10,
      }),
    ).toEqual({ ok: false, code: "reserved_field_name" });

    expect(
      await addEventRegistrationField(testEnv, {
        eventId: parent.id,
        name: "avec_diet",
        labelSv: "Avec kost",
        fieldType: "text",
        required: false,
        publicInfo: false,
        choiceList: "",
        choiceNumber: 10,
      }),
    ).toEqual({ ok: false, code: "reserved_field_name" });

    expect(
      await addEventRegistrationField(testEnv, {
        eventId: parent.id,
        name: "parent_q",
        labelSv: "Parent fråga",
        labelEn: "Parent question",
        labelFi: "Parent kysymys",
        fieldType: "choice",
        required: false,
        publicInfo: false,
        choiceList: "A, A",
        choiceNumber: 10,
      }),
    ).toEqual({ ok: false, code: "duplicate_choice" });

    expect(
      await addEventRegistrationField(testEnv, {
        eventId: parent.id,
        name: "parent_q",
        labelSv: "Parent fråga",
        labelEn: "Parent question",
        labelFi: "Parent kysymys",
        fieldType: "choice",
        required: false,
        publicInfo: false,
        choiceList: "A, B",
        choiceNumber: 10,
      }),
    ).toEqual({ ok: true });

    expect(
      await addEventRegistrationField(testEnv, {
        eventId: parent.id,
        name: "PARENT_Q",
        labelSv: "Duplicate",
        fieldType: "text",
        required: false,
        publicInfo: false,
        choiceList: "",
        choiceNumber: 20,
      }),
    ).toEqual({ ok: false, code: "duplicate_field_name" });

    // Update field multilingual labels
    const parentFields = await listEventRegistrationFieldsAdmin(testEnv, parent.id);
    const parentQ = parentFields[0];
    expect(parentQ).toBeDefined();
    if (parentQ) {
      expect(
        await updateEventRegistrationField(testEnv, parentQ.id, {
          name: "parent_q",
          labelSv: "Parent fråga 2",
          labelEn: "Parent question 2",
          labelFi: "Parent kysymys 2",
          fieldType: "choice",
          required: false,
          publicInfo: false,
          choiceList: "A, B, C",
          choiceNumber: 10,
        }),
      ).toEqual({ ok: true });
      const refreshed = await db
        .select()
        .from(eventRegistrationFields)
        .where(eq(eventRegistrationFields.id, parentQ.id));
      expect(refreshed[0]?.labelEn).toBe("Parent question 2");
      expect(refreshed[0]?.labelFi).toBe("Parent kysymys 2");
    }

    // Add a distinct field on the child event
    expect(
      await addEventRegistrationField(testEnv, {
        eventId: child.id,
        name: "child_q",
        labelSv: "Barnfråga",
        fieldType: "text",
        required: false,
        publicInfo: false,
        choiceList: "",
        choiceNumber: 10,
      }),
    ).toEqual({ ok: true });

    // Register 3 attendees on parent (capacity 2 -> 3rd is on reserve list)
    const a1 = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave4b-parent-event",
        firstName: "First",
        lastName: "Person",
        email: "first-4b@example.invalid",
        anonymous: false,
        preferences: { parent_q: "A" },
      },
      { isMember: true, isAuthenticated: true },
    );
    const a2 = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave4b-parent-event",
        firstName: "Second",
        lastName: "Person",
        email: "second-4b@example.invalid",
        anonymous: false,
        preferences: { parent_q: "B" },
      },
      { isMember: true, isAuthenticated: true },
    );
    const a3 = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave4b-parent-event",
        firstName: "Third",
        lastName: "Reserve",
        email: "third-4b@example.invalid",
        anonymous: false,
        preferences: { parent_q: "C" },
      },
      { isMember: true, isAuthenticated: true },
    );
    expect(a1.ok && a2.ok && a3.ok).toBe(true);
    if (!a1.ok || !a2.ok || !a3.ok) return;

    // Admin updates a2's preferences and pairs a2 as avec for a1
    expect(
      await adminUpdateEventAttendee(
        testEnv,
        parent.id,
        a2.attendeeId,
        {
          firstName: "Second",
          lastName: "Person",
          email: "second-4b@example.invalid",
          anonymous: false,
          preferences: { parent_q: "C" },
          avecForId: a1.attendeeId,
        },
        "wave4b_admin",
      ),
    ).toEqual({ ok: true });

    // Self-pairing is rejected
    expect(
      await adminUpdateEventAttendee(
        testEnv,
        parent.id,
        a1.attendeeId,
        {
          firstName: "First",
          lastName: "Person",
          email: "first-4b@example.invalid",
          anonymous: false,
          avecForId: a1.attendeeId,
        },
        "wave4b_admin",
      ),
    ).toEqual({ ok: false, code: "invalid_avec" });

    // Promote reserve attendee a3 (#30) up into seat #20 cleanly in db.batch
    const movedUp = await reorderEventAttendeeAdmin(
      testEnv,
      parent.id,
      a3.attendeeId,
      "up",
      "wave4b_admin",
    );
    expect(movedUp).toEqual({
      ok: true,
      swapped: true,
      attendeeNr: 20,
      swappedWithId: a2.attendeeId,
    });

    const pageAfterReorder = await listAdminEventAttendeesPage(testEnv, parent.id);
    expect(
      pageAfterReorder.items.map((item) => ({
        id: item.id,
        nr: item.attendeeNr,
        pos: item.position,
        avecForName: item.avecForName,
      })),
    ).toEqual([
      { id: a1.attendeeId, nr: 10, pos: 0, avecForName: null },
      { id: a3.attendeeId, nr: 20, pos: 1, avecForName: null },
      { id: a2.attendeeId, nr: 30, pos: 2, avecForName: "First Person" },
    ]);
    const editedA2 = await db.query.eventAttendees.findFirst({
      where: eq(eventAttendees.id, a2.attendeeId),
    });
    expect(JSON.parse(editedA2?.preferencesJson ?? "{}")).toEqual({ parent_q: "C" });

    // Moving first attendee up is a clean no-op
    expect(
      await reorderEventAttendeeAdmin(testEnv, parent.id, a1.attendeeId, "up", "wave4b_admin"),
    ).toEqual({ ok: true, swapped: false, attendeeNr: 10 });

    // Register primary + avec on child event and export child CSV
    const childReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave4b-child-event",
        firstName: "Grace",
        lastName: "Hopper",
        email: "grace-child@example.invalid",
        anonymous: false,
        preferences: { child_q: "Compiler" },
        avec: {
          firstName: "Alan",
          lastName: "Turing",
          email: "alan-child@example.invalid",
          anonymous: false,
          preferences: { child_q: "Enigma" },
        },
      },
      { isMember: true, isAuthenticated: true },
    );
    expect(childReg.ok).toBe(true);

    const childCsv = await exportAdminEventAttendeesCsv(testEnv, child.id);
    expect(childCsv).not.toBeNull();
    const lines = (childCsv ?? "").split("\n");
    expect(lines[0]).toContain("child_q");
    expect(lines[0]).not.toContain("parent_q");
    // Primary row has empty Avec cell (between anonymous "false" and reserve "false")
    const graceLine = lines.find((line) => line.includes("grace-child@example.invalid"));
    const alanLine = lines.find((line) => line.includes("alan-child@example.invalid"));
    expect(graceLine).toBeDefined();
    expect(alanLine).toBeDefined();
    expect(graceLine?.split(",")[5]).toBe("");
    expect(alanLine?.split(",")[5]).toBe("Grace Hopper");
  });
});
