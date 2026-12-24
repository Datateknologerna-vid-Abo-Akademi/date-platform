import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  addAlumniRecipient,
  deleteAlumniRecipient,
  listAlumniRecipientsAdmin,
} from "@/features/alumni/service";
import {
  addArchiveDocument,
  createArchiveCollection,
  deleteArchiveCollection,
  deleteArchiveDocument,
  listArchiveCollectionsAdmin,
  listArchiveDocumentsAdmin,
  updateArchiveCollection,
} from "@/features/archive/service";
import {
  createAttendanceEventAdmin,
  deleteAttendanceEventAdmin,
  linkAttendancePollAdmin,
  listAttendancePollLinksAdminPage,
  listAvailableAttendancePollsAdmin,
  unlinkAttendancePollAdmin,
} from "@/features/attendance/service";
import { eventBillingConfigurations } from "@/features/billing/schema";
import {
  createInvoiceForAttendee,
  exportEventInvoicesCsv,
  isValidFinnishReferenceNumber,
} from "@/features/billing/service";
import {
  adminUpdateRoomBooking,
  createBookableRoom,
  createRoomBooking,
  createRoomClosure,
  deleteRoomClosure,
  getBookableRoomAdmin,
  listRoomBookingsAdminPage,
  updateBookableRoomChecked,
} from "@/features/booking/service";
import {
  addCtfFlag,
  createCtfEvent,
  deleteCtfEvent,
  deleteCtfFlag,
  deleteCtfPostMortem,
  getCtfEventAdmin,
  updateCtfFlag,
  upsertCtfPostMortem,
} from "@/features/ctf/service";
import { eventAttendees, events } from "@/features/events/schema";
import {
  addEventRegistrationField,
  adminAddEventAttendee,
  adminDeleteEventAttendee,
  adminUpdateEventAttendee,
  buildManagementExpiry,
  bulkSetEventsPublished,
  cancelManagedRegistration,
  createAdminEvent,
  deleteAdminEvent,
  getAdminEventById,
  getManagedRegistration,
  getPublishedEventBySlug,
  listAdminEventAttendeesPage,
  listEventRegistrationFieldsAdmin,
  listPublishedEvents,
  registerEventSignup,
  reorderEventRegistrationFields,
  signSignupManagementToken,
  updateAdminEvent,
  updateManagedRegistration,
  verifyEventPasscode,
} from "@/features/events/service";
import {
  addExamFile,
  createExamArchive,
  deleteExamArchive,
  deleteExamFile,
  getExamBankPolicy,
  listExamArchivesAdmin,
  listExamFilesAdmin,
  updateExamArchive,
  updateExamBankPolicy,
} from "@/features/exambank/service";
import { expenseSignatures } from "@/features/expenses/schema";
import {
  decideExpenseClaim,
  listExpenseClaimsForReviewAdminPage,
  signExpenseClaim,
  submitExpenseClaim,
  unsignExpenseClaim,
  updateExpenseClaimAdmin,
} from "@/features/expenses/service";
import {
  addFeedbackRecipient,
  deleteFeedbackRecipient,
  getFeedbackIntroSettings,
  getFeedbackSubmissionByIdAdmin,
  listFeedbackRecipientsAdmin,
  setFeedbackRecipientActive,
  submitFeedback,
  updateFeedbackIntroSettings,
} from "@/features/feedback/service";
import {
  addGalleryPhoto,
  createGalleryAlbum,
  deleteGalleryAlbum,
  deleteGalleryPhoto,
  listGalleryAlbumsAdminPage,
  listGalleryAlbumsPage,
  listGalleryPhotosAdminPage,
  setGalleryAlbumCover,
} from "@/features/gallery/service";
import {
  addHarassmentRecipient,
  deleteHarassmentRecipient,
  getHarassmentReportByIdAdmin,
  listHarassmentRecipientsAdmin,
  setHarassmentRecipientActive,
  submitHarassmentReport,
} from "@/features/harassment/service";
import {
  createKlotterPost,
  deleteKlotterPost,
  listKlotterPostsAdmin,
  updateKlotterPost,
} from "@/features/klotterplanket/service";
import {
  deleteLuciaCandidate,
  listLuciaCandidatesAdmin,
  saveLuciaCandidate,
} from "@/features/lucia/service";
import { membershipTypes } from "@/features/members/schema";
import {
  anonymizeGdprDataByEmail,
  bulkSetMemberStaffGroup,
  createAdminMember,
  exportGdprDataByEmail,
  getAdminMemberDetail,
  getMemberProfileByUserId,
  getSignupOptions,
  registerPublicMember,
  searchAdminMembers,
  setAdminMemberPassword,
  setMemberActiveStatus,
  updateAdminMember,
} from "@/features/members/service";
import {
  createNewsCategory,
  createNewsPost,
  deleteAdBanner,
  deleteInstagramEmbed,
  deleteNewsCategory,
  deleteNewsPost,
  deleteStaticPage,
  getEqualityPlanDocument,
  getStaticPageBySlug,
  listAdBannersAdminPage,
  listInstagramEmbedsAdminPage,
  listNavigationAdmin,
  listNewsCategoriesAdmin,
  listPublishedNewsByAuthor,
  listPublishedNewsDirectory,
  listStaticPagesAdmin,
  reorderNavigationItems,
  saveAdBanner,
  saveInstagramEmbed,
  saveNavigationItem,
  updateNewsCategory,
  upsertStaticPage,
} from "@/features/pages/service";
import { pollChoices, pollVotes } from "@/features/polls/schema";
import {
  castPollVote,
  createPollQuestion,
  getPollDetail,
  listPollsAdminPage,
  updatePollStatus,
} from "@/features/polls/service";
import {
  addPublicationAdmin,
  createPublicationCollectionAdmin,
  listPublicationCollectionsAdminPage,
  listPublicationsInCollectionAdminPage,
  updatePublicationAdmin,
  updatePublicationCollectionAdmin,
} from "@/features/publications/service";
import { account, session } from "@/platform/auth/schema";
import { requirePermission, UnauthorizedError } from "@/platform/auth/session";
import { setD1CacheText } from "@/platform/cache/d1-cache";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { adminAuditLog } from "@/platform/permissions/schema";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function withB2UploadStub<T>(
  run: () => Promise<T>,
  onRequest?: (request: Request) => Promise<Response | null> | Response | null,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request =
      input instanceof Request
        ? input
        : new Request(input instanceof URL ? input.toString() : String(input), init);
    if (new URL(request.url).hostname === "s3.eu-central-003.backblazeb2.com") {
      if (onRequest) {
        const response = await onRequest(request);
        if (response) return response;
      }
      return new Response(null, { status: 200, headers: { etag: '"test-etag"' } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe("Cloudflare Workers runtime integration (D1 + Durable Object + Hono)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("serves Hono /api/v1/health with active association metadata", async () => {
    const response = await SELF.fetch("http://localhost/api/v1/health");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; association: string; name: string };
    expect(body.status).toBe("ok");
    expect(body.association).toBe("date");
    expect(body.name).toBe(ASSOCIATIONS.date.shortName);
  });

  it("creates an admin member and updates capabilities", async () => {
    const created = await createAdminMember(testEnv, {
      name: "Admin Created",
      email: "admin-created@example.org",
      username: "admincreated",
      password: "test-password-2026",
      firstName: "Admin",
      lastName: "Created",
      membershipTypeId: null,
      isActive: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const updated = await updateAdminMember(testEnv, created.id, {
      name: "Admin Created",
      email: "admin-created@example.org",
      username: "admincreated",
      isActive: true,
      membershipTypeId: null,
      yearOfAdmission: 2024,
      archiveAccessEligible: true,
    });
    expect(updated).toEqual({ ok: true });
    const saved = await getAdminMemberDetail(testEnv, created.id);
    expect(saved?.yearOfAdmission).toBe(2024);
    expect(saved?.archiveAccessEligible).toBe(true);

    const bulk = await bulkSetMemberStaffGroup(testEnv, [created.id], "admin", true);
    expect(bulk.updated).toBe(1);
    const withAdmin = await getAdminMemberDetail(testEnv, created.id);
    expect(withAdmin?.staffGroups).toContain("admin");
  });

  it("creates a bookable room, closure, and deactivates the room", async () => {
    const room = await createBookableRoom(testEnv, {
      slug: "admin-room",
      nameSv: "Admin Room",
      descriptionSv: "Test room",
    });
    await createRoomClosure(testEnv, {
      roomId: room.id,
      startsAt: new Date("2026-12-24T00:00:00Z"),
      endsAt: new Date("2026-12-26T00:00:00Z"),
      description: "Christmas",
    });
    let entry = await getBookableRoomAdmin(testEnv, room.id);
    expect(entry?.closures).toHaveLength(1);
    expect(await deleteRoomClosure(testEnv, entry?.closures[0]?.id ?? "")).toBe(true);
    expect(await updateBookableRoomChecked(testEnv, room.id, { isActive: false })).toEqual({
      ok: true,
    });
    entry = await getBookableRoomAdmin(testEnv, room.id);
    expect(entry?.room.isActive).toBe(false);
  });

  it("adds and removes an alumni mailing-list address", async () => {
    await addAlumniRecipient(testEnv, "Alumni@Example.org");
    const recipients = await listAlumniRecipientsAdmin(testEnv);
    const saved = recipients.find((row) => row.email === "alumni@example.org");
    expect(saved).toBeDefined();
    expect(await deleteAlumniRecipient(testEnv, saved?.id ?? "")).toBe(true);
  });

  it("creates a CTF event with a flag and published post-mortem", async () => {
    const event = await createCtfEvent(testEnv, {
      slug: "admin-ctf",
      titleSv: "Admin CTF",
      contentSv: "Test event",
      startDate: new Date("2026-12-01T12:00:00Z"),
      endDate: new Date("2026-12-02T12:00:00Z"),
      publishImmediately: true,
    });
    await addCtfFlag(testEnv, {
      ctfId: event.id,
      slug: "warmup",
      title: "Warmup",
      flagValue: "DATE{test}",
      clues: "Look",
      solution: "Look at the source",
    });
    await upsertCtfPostMortem(testEnv, event.id, {
      overview: "Post-mortem text",
      published: true,
    });

    const saved = await getCtfEventAdmin(testEnv, event.id, {
      includeFlags: true,
      includePostMortem: true,
    });
    expect(saved?.flags).toHaveLength(1);
    expect(saved?.postMortem?.overview).toBe("Post-mortem text");
    expect(await deleteCtfFlag(testEnv, saved?.flags[0]?.id ?? "")).toBe(true);
  });

  it("updates and clears the exam bank access policy", async () => {
    await updateExamBankPolicy(testEnv, { requireSignIn: false, password: "shared-secret" });
    let policy = await getExamBankPolicy(testEnv);
    expect(policy.requireSignIn).toBe(false);
    expect(policy.passwordHash).not.toBeNull();

    await updateExamBankPolicy(testEnv, { requireSignIn: true, password: null });
    policy = await getExamBankPolicy(testEnv);
    expect(policy.requireSignIn).toBe(true);
    expect(policy.passwordHash).toBeNull();
  });

  it("creates archive and exam collections with files", async () => {
    const collection = await createArchiveCollection(testEnv, {
      slug: "styrelsen-2026",
      titleSv: "Styrelsedokument 2026",
      collectionType: "documents",
      hideForGulis: false,
      publishImmediately: true,
    });
    expect(collection.ok).toBe(true);
    if (!collection.ok) throw new Error("archive collection create failed");
    await addArchiveDocument(testEnv, {
      collectionId: collection.id,
      title: "Protokoll 1",
      storageKey: "archive/styrelsen-2026/protokoll.pdf",
      isPublicFile: false,
    });
    const collections = await listArchiveCollectionsAdmin(testEnv);
    expect(collections.find((row) => row.id === collection.id)?.documentCount).toBe(1);
    const documents = await listArchiveDocumentsAdmin(testEnv, collection.id);
    expect(await deleteArchiveDocument(testEnv, documents[0]?.id ?? "")).toBe(true);

    const archive = await createExamArchive(testEnv, {
      slug: "datastrukturer",
      title: "Datastrukturer",
      courseCode: "IT101",
      hideForGulis: false,
      publishImmediately: true,
    });
    expect(archive.ok).toBe(true);
    if (!archive.ok) throw new Error("exam archive create failed");
    await addExamFile(testEnv, {
      archiveId: archive.id,
      title: "Tenta 2026",
      storageKey: "exambank/datastrukturer/tenta.pdf",
    });
    const archives = await listExamArchivesAdmin(testEnv);
    expect(archives.find((row) => row.id === archive.id)?.fileCount).toBe(1);
    const files = await listExamFilesAdmin(testEnv, archive.id);
    expect(await deleteExamFile(testEnv, files[0]?.id ?? "")).toBe(true);
  });

  it("creates a gallery album and adds and removes a photo", async () => {
    const album = await createGalleryAlbum(testEnv, {
      slug: "hostsitz-2026",
      titleSv: "Höstsitz 2026",
      year: 2026,
      membersOnly: true,
      hideForGulis: false,
      publishImmediately: true,
    });
    expect(album.ok).toBe(true);
    if (!album.ok) throw new Error("gallery album create failed");
    await addGalleryPhoto(testEnv, {
      albumId: album.id,
      storageKey: "gallery/2026/hostsitz-2026/photo.jpg",
    });
    const albums = (await listGalleryAlbumsAdminPage(testEnv, { pageSize: 100 })).items;
    const saved = albums.find((entry) => entry.id === album.id);
    expect(saved?.photoCount).toBe(1);

    const photos =
      (await listGalleryPhotosAdminPage(testEnv, album.id, { pageSize: 100 }))?.items ?? [];
    expect(photos).toHaveLength(1);
    expect(await setGalleryAlbumCover(testEnv, album.id, photos[0]?.id ?? "")).toBe(true);
    expect(
      (await listGalleryAlbumsAdminPage(testEnv, { pageSize: 100 })).items.find(
        (row) => row.id === album.id,
      )?.coverPhotoKey,
    ).toBe("gallery/2026/hostsitz-2026/photo.jpg");
    expect(await deleteGalleryPhoto(testEnv, album.id, photos[0]?.id ?? "")).toBe(true);
    expect((await listGalleryPhotosAdminPage(testEnv, album.id))?.items ?? []).toEqual([]);
  });

  it("creates and closes an admin poll with persisted choices", async () => {
    const created = await createPollQuestion(testEnv, {
      questionSv: "Vilken sitz?",
      restriction: "members",
      allowMultiple: false,
      requiredMultipleChoices: null,
      publishImmediately: true,
      choices: [{ labelSv: "Vårsitz" }, { labelSv: "Höstsitz" }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const polls = (await listPollsAdminPage(testEnv, { pageSize: 100 })).items;
    const poll = polls.find((entry) => entry.question.id === created.questionId);
    expect(poll?.choices.map((choice) => choice.labelSv)).toEqual(["Vårsitz", "Höstsitz"]);
    expect(await updatePollStatus(testEnv, created.questionId, { ended: true })).toBe(true);
    expect(
      (await listPollsAdminPage(testEnv, { pageSize: 100 })).items.find(
        (entry) => entry.question.id === created.questionId,
      )?.question.ended,
    ).toBe(true);
  });

  it("serves the event calendar feed", async () => {
    const response = await SELF.fetch("http://localhost/api/v1/events/feed.ics");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/calendar");
    expect(await response.text()).toContain("BEGIN:VCALENDAR");
  });

  it("serializes concurrent burst reservations across sibling child events via pure-D1 atomic batches without oversubscribing", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const parentId = "burst-parent-event";
    const childAId = "burst-child-a";
    const childBId = "burst-child-b";

    const baseEventFields = {
      contentSv: "Burst concurrency test event",
      eventDateStart: new Date(now.getTime() + 86_400_000),
      eventDateEnd: new Date(now.getTime() + 90_000_000),
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: new Date(now.getTime() + 80_000_000),
      signUpCancelling: true,
      avecAllowed: false,
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
      updatedAt: now,
    };

    await db.insert(events).values([
      {
        ...baseEventFields,
        id: parentId,
        slug: "burst-parent-event",
        titleSv: "Burst Parent",
        signUpMaxParticipants: 100,
        attendeeNrCounter: 100,
      },
      {
        ...baseEventFields,
        id: childAId,
        slug: "burst-child-a",
        titleSv: "Burst Child A",
        parentEventId: parentId,
        signUpMaxParticipants: 5,
        attendeeNrCounter: 0,
      },
      {
        ...baseEventFields,
        id: childBId,
        slug: "burst-child-b",
        titleSv: "Burst Child B",
        parentEventId: parentId,
        signUpMaxParticipants: 3,
        attendeeNrCounter: 0,
      },
    ]);

    // Seed 10 existing parent attendees so parent total (10) exceeds both child caps.
    const seedStmts = Array.from({ length: 10 }, (_, idx) =>
      db.insert(eventAttendees).values({
        id: `burst-parent-seed-${idx}`,
        eventId: parentId,
        originalEventId: null,
        email: `parent-seed-${idx}@abo.fi`,
        firstName: "Parent",
        lastName: `Seed${idx}`,
        anonymous: false,
        attendeeNr: (idx + 1) * 10,
        preferencesJson: "{}",
        createdAt: now,
        updatedAt: now,
      }),
    );
    if (seedStmts[0]) {
      await db.batch([seedStmts[0], ...seedStmts.slice(1)]);
    }

    const [childAResults, childBResults] = await Promise.all([
      Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          registerEventSignup(
            testEnv,
            {
              eventSlug: "burst-child-a",
              email: `child-a-student-${index}@abo.fi`,
              firstName: "ChildA",
              lastName: `Student${index}`,
              anonymous: false,
              preferences: {},
            },
            { isMember: true },
          ),
        ),
      ),
      Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          registerEventSignup(
            testEnv,
            {
              eventSlug: "burst-child-b",
              email: `child-b-student-${index}@abo.fi`,
              firstName: "ChildB",
              lastName: `Student${index}`,
              anonymous: false,
              preferences: {},
            },
            { isMember: true },
          ),
        ),
      ),
    ]);

    const childAAccepted = childAResults.filter((r) => r.ok);
    const childARejected = childAResults.filter((r) => !r.ok);
    const childBAccepted = childBResults.filter((r) => r.ok);
    const childBRejected = childBResults.filter((r) => !r.ok);

    expect(childAAccepted).toHaveLength(5);
    expect(childARejected).toHaveLength(15);
    expect(childARejected.every((r) => !r.ok && r.code === "child_event_full")).toBe(true);

    expect(childBAccepted).toHaveLength(3);
    expect(childBRejected).toHaveLength(7);
    expect(childBRejected.every((r) => !r.ok && r.code === "child_event_full")).toBe(true);

    const assignedNumbers = [...childAAccepted, ...childBAccepted]
      .map((r) => r.attendeeNr)
      .sort((a, b) => a - b);
    expect(assignedNumbers).toEqual([110, 120, 130, 140, 150, 160, 170, 180]);

    const room = testEnv.EVENT_ROOM.getByName(parentId);
    expect((await room.getRoomSnapshot(parentId)).attendeeCount).toBe(18);
    expect((await room.getRoomSnapshot(parentId, childAId)).attendeeCount).toBe(5);
    expect((await room.getRoomSnapshot(parentId, childBId)).attendeeCount).toBe(3);

    // Deleting one seat on child A reopens capacity only for child A, not sibling child B.
    const firstChildA = childAAccepted[0];
    expect(firstChildA).toBeTruthy();
    if (!firstChildA) return;
    await db.delete(eventAttendees).where(eq(eventAttendees.id, firstChildA.attendeeId));

    const siblingStillFull = await registerEventSignup(
      testEnv,
      {
        eventSlug: "burst-child-b",
        email: "child-b-late@abo.fi",
        firstName: "ChildB",
        lastName: "Late",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(siblingStillFull).toEqual({ ok: false, code: "child_event_full" });

    const reopenedChildA = await registerEventSignup(
      testEnv,
      {
        eventSlug: "burst-child-a",
        email: "child-a-late@abo.fi",
        firstName: "ChildA",
        lastName: "Late",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(reopenedChildA).toMatchObject({
      ok: true,
      attendeeNr: 190,
      isReserveOverflow: false,
    });
  });

  it("registers an attendee end-to-end across Durable Object + D1, creates a Finnish 7-3-1 invoice, and supports signed change/cancel links", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const eventId = "evt_runtime_test";

    await db.insert(events).values({
      id: eventId,
      slug: "runtime-sitz-2026",
      titleSv: "Runtime Sitz",
      titleEn: "Runtime Sitz",
      contentSv: "Test event",
      eventDateStart: new Date(now.getTime() + 86_400_000),
      eventDateEnd: new Date(now.getTime() + 90_000_000),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpCancelling: true,
      signUpMaxParticipants: 2,
      attendeeNrCounter: 0,
      avecAllowed: false,
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(eventBillingConfigurations).values({
      id: "billcfg_runtime_test",
      eventId,
      integrationType: "invoice",
      dueDate: new Date(now.getTime() + 14 * 86_400_000),
      basePriceCents: 2000,
      currency: "EUR",
      createdAt: now,
    });

    const first = await registerEventSignup(
      testEnv,
      {
        eventSlug: "runtime-sitz-2026",
        email: "alice@abo.fi",
        firstName: "Alice",
        lastName: "Teknolog",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.attendeeNr).toBe(10);

    const duplicate = await registerEventSignup(
      testEnv,
      {
        eventSlug: "runtime-sitz-2026",
        email: "alice@abo.fi",
        firstName: "Alice",
        lastName: "Teknolog",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(duplicate).toEqual({ ok: false, code: "duplicate_email" });

    // Billing invoice generation + Finnish 7-3-1 reference checksum + CSV export (tested on KK where billing is enabled)
    const billingEnv = { ...testEnv, ASSOCIATION_ID: "kk" } as unknown as PlatformEnv;
    const invoice = await createInvoiceForAttendee(billingEnv, eventId, first.attendeeId);
    expect(invoice.status).toBe("invoice_created");
    if (invoice.status === "invoice_created") {
      expect(invoice.amountCents).toBe(2000);
      expect(isValidFinnishReferenceNumber(invoice.referenceNumber)).toBe(true);
    }

    const csv = await exportEventInvoicesCsv(billingEnv, eventId);
    expect(csv).toContain("invoice_number,reference_number,amount");
    expect(csv).toContain("20.00,EUR");
    expect(csv).toContain("alice@abo.fi");

    // Signed management link: edit -> verify -> cancel (only works after removing invoice FK in real ops; test edit here)
    const token = await signSignupManagementToken(
      {
        eventId,
        attendeeId: first.attendeeId,
        email: "alice@abo.fi",
        expiresAtMs: buildManagementExpiry({
          signUpDeadline: null,
          eventDateEnd: new Date(now.getTime() + 90_000_000),
        }),
      },
      testEnv.SIGNING_SECRET ?? "",
    );

    const managed = await getManagedRegistration(testEnv, "runtime-sitz-2026", token);
    expect(managed?.canEdit).toBe(true);
    expect(managed?.hasInvoice).toBe(true);
    expect(managed?.canCancel).toBe(false);
    expect(await cancelManagedRegistration(testEnv, "runtime-sitz-2026", token)).toEqual({
      ok: false,
      code: "invoiced_cannot_cancel",
    });

    const updated = await updateManagedRegistration(testEnv, "runtime-sitz-2026", token, {
      firstName: "Alicia",
      lastName: "Teknolog",
      anonymous: true,
    });
    expect(updated).toEqual({ ok: true });

    const apiResponse = await SELF.fetch("http://localhost/api/v1/events/runtime-sitz-2026");
    expect(apiResponse.status).toBe(200);
    const detail = (await apiResponse.json()) as { attendees: Array<{ displayName: string }> };
    expect(detail.attendees).toHaveLength(1);
    expect(detail.attendees[0]?.displayName).toBe("Anonym");

    // Test cancelling on a fresh attendee without invoice FK
    const second = await registerEventSignup(
      testEnv,
      {
        eventSlug: "runtime-sitz-2026",
        email: "bob@abo.fi",
        firstName: "Bob",
        lastName: "Teknolog",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    const bobToken = await signSignupManagementToken(
      {
        eventId,
        attendeeId: second.attendeeId,
        email: "bob@abo.fi",
        expiresAtMs: now.getTime() + 60_000,
      },
      testEnv.SIGNING_SECRET ?? "",
    );
    const cancelRes = await cancelManagedRegistration(testEnv, "runtime-sitz-2026", bobToken);
    expect(cancelRes).toEqual({ ok: true });

    const remaining = await db
      .select()
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, eventId));
    expect(remaining).toHaveLength(1);
  });

  it("handles public member signup, board activation, and GDPR export/anonymization in D1", async () => {
    await createDb(testEnv.DB).insert(membershipTypes).values({
      id: "support-test",
      name: "Stödjande medlem",
      permissionProfile: "supporting",
      createdAt: new Date(),
    });
    expect((await getSignupOptions(testEnv)).membershipTypes).toContainEqual({
      name: "Stödjande medlem",
    });
    const applicant = {
      consent: true as const,
      phone: "12345",
      address: "Test 1",
      postalCode: "20500",
      country: "Finland",
      membershipTypeName: "Stödjande medlem",
      username: "gulis_2026",
      email: "Gulis@Abo.FI",
      firstName: "Gulis",
      lastName: "Student",
      city: "Åbo",
      yearOfAdmission: 2026,
      password: "secure-password-123",
    };
    expect(
      await registerPublicMember(testEnv, { ...applicant, membershipTypeName: "Unknown type" }),
    ).toEqual({ ok: false, code: "invalid_membership_type" });
    const signup = await registerPublicMember(testEnv, applicant);
    expect(signup.ok).toBe(true);
    if (!signup.ok) return;

    expect(await getMemberProfileByUserId(testEnv, signup.userId)).toMatchObject({
      phone: "12345",
      address: "Test 1",
      postalCode: "20500",
      country: "Finland",
      permissionProfile: "supporting",
    });
    const exportedBefore = await exportGdprDataByEmail(testEnv, "gulis@abo.fi");
    expect(exportedBefore.users).toHaveLength(1);
    expect(exportedBefore.users[0]?.isActive).toBe(false);

    await setMemberActiveStatus(testEnv, signup.userId, true);
    const exportedActive = await exportGdprDataByEmail(testEnv, "gulis@abo.fi");
    expect(exportedActive.users[0]?.isActive).toBe(true);

    const dryRun = await anonymizeGdprDataByEmail(testEnv, "gulis@abo.fi", { dryRun: true });
    expect(dryRun.usersAffected).toBe(1);

    const erased = await anonymizeGdprDataByEmail(testEnv, "gulis@abo.fi", { dryRun: false });
    expect(erased.usersAffected).toBe(1);

    const exportedAfter = await exportGdprDataByEmail(testEnv, "gulis@abo.fi");
    expect(exportedAfter.users).toHaveLength(0);
  });

  it("rejects unauthenticated staff access via requirePermission", async () => {
    await expect(
      requirePermission(testEnv, new Headers(), "events.event.view"),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("bulk publishes and unpublishes events", async () => {
    await testEnv.DB.prepare(
      `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
       VALUES ('event_bulk_admin', 'Bulk Admin', 'bulkadmin', 'bulkadmin@example.org', 1, 1, 1, 0, 0)`,
    ).run();
    const event = await createAdminEvent(testEnv, {
      slug: "bulk-event",
      titleSv: "Bulk event",
      contentSv: "",
      eventDateStart: new Date("2026-12-20T18:00:00Z"),
      eventDateEnd: new Date("2026-12-20T22:00:00Z"),
      signUpEnabled: false,
      signUpMembersOnly: false,
      signUpOpenMembers: null,
      signUpOpenOthers: null,
      signUpDeadline: null,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 0,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: null,
      authorId: "event_bulk_admin",
    });
    expect(await bulkSetEventsPublished(testEnv, [event.id], true)).toEqual({ updated: 1 });
    expect((await getAdminEventById(testEnv, event.id))?.publishedAt).not.toBeNull();
    expect(await bulkSetEventsPublished(testEnv, [event.id], false)).toEqual({ updated: 1 });
    expect((await getAdminEventById(testEnv, event.id))?.publishedAt).toBeNull();
  });

  it("creates and updates a full admin event record", async () => {
    await testEnv.DB.prepare(
      `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
       VALUES ('event_admin_test', 'Event Admin', 'eventadmin', 'eventadmin@example.org', 1, 1, 1, 0, 0)`,
    ).run();
    const created = await createAdminEvent(testEnv, {
      slug: "full-admin-event",
      titleSv: "Full event",
      titleEn: "Full event EN",
      titleFi: "Full event FI",
      contentSv: "Content",
      contentEn: "Content EN",
      contentFi: "Content FI",
      eventDateStart: new Date("2026-12-20T18:00:00Z"),
      eventDateEnd: new Date("2026-12-20T22:00:00Z"),
      signUpEnabled: true,
      signUpMembersOnly: true,
      signUpOpenMembers: new Date("2026-12-01T12:00:00Z"),
      signUpOpenOthers: new Date("2026-12-02T12:00:00Z"),
      signUpDeadline: new Date("2026-12-19T12:00:00Z"),
      signUpCancelling: true,
      signUpCancellingDeadline: new Date("2026-12-18T12:00:00Z"),
      signUpMaxParticipants: 80,
      avecAllowed: true,
      passcode: "secret",
      captchaRequired: true,
      titleShine: true,
      backgroundImageKey: "events/2026/full.jpg",
      backgroundImageLayout: "sides",
      parentEventId: null,
      publishedAt: new Date("2026-12-01T12:00:00Z"),
      authorId: "event_admin_test",
    });
    const updated = await updateAdminEvent(testEnv, created.id, {
      slug: "full-admin-event",
      titleSv: "Full event updated",
      titleEn: null,
      titleFi: null,
      contentSv: "Updated",
      contentEn: null,
      contentFi: null,
      eventDateStart: new Date("2026-12-21T18:00:00Z"),
      eventDateEnd: new Date("2026-12-21T23:00:00Z"),
      signUpEnabled: false,
      signUpMembersOnly: false,
      signUpOpenMembers: null,
      signUpOpenOthers: null,
      signUpDeadline: null,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 40,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: null,
    });
    expect(updated?.slug).toBe("full-admin-event");
    const saved = await getAdminEventById(testEnv, created.id);
    expect(saved?.titleSv).toBe("Full event updated");
    expect(saved?.signUpMaxParticipants).toBe(40);
    expect(saved?.signUpEnabled).toBe(false);
    expect(saved?.publishedAt).toBeNull();
  });

  it("imports Django dumpdata SQL statements end-to-end into D1 cleanly", async () => {
    const report = mapDjangoDumpToD1Sql(
      [
        { model: "auth.group", pk: 1, fields: { name: "styrelse" } },
        {
          model: "members.membershiptype",
          pk: 10,
          fields: { name: "Ordinarie medlem", permission_profile: "ORDINARY" },
        },
        {
          model: "members.subscription",
          pk: 20,
          fields: {
            membership_type: 10,
            name: "Årsavgift",
            price: "15.00",
            does_expire: true,
            renewal_scale: "year",
            renewal_period: 1,
          },
        },
        {
          model: "members.member",
          pk: 30,
          fields: {
            username: "imported_user",
            email: "imported@abo.fi",
            first_name: "Imported",
            last_name: "Member",
            password: "pbkdf2_sha256$10000$salt$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            is_active: true,
            is_superuser: false,
            groups: [1],
            membership_type: 10,
          },
        },
        {
          model: "members.subscriptionpayment",
          pk: 40,
          fields: {
            member: 30,
            subscription: 20,
            date_paid: "2026-09-01T10:00:00Z",
            date_expires: "2027-09-01T10:00:00Z",
          },
        },
        {
          model: "events.event",
          pk: 50,
          fields: {
            slug: "imported-gala-2026",
            title_sv: "Importerad gala",
            event_date_start: "2026-11-15T18:00:00Z",
            event_date_end: "2026-11-16T02:00:00Z",
            sign_up: true,
            published_time: "2026-09-01T10:00:00Z",
            author: 30,
          },
        },
      ],
      "date",
    );

    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));

    const apiResponse = await SELF.fetch("http://localhost/api/v1/events/imported-gala-2026");
    expect(apiResponse.status).toBe(200);
    const body = (await apiResponse.json()) as { event: { slug: string; titleSv: string } };
    expect(body.event.slug).toBe("imported-gala-2026");
    expect(body.event.titleSv).toBe("Importerad gala");
  });

  it("gates passcode-protected events on detail, API, feed, and WebSocket without leaking passcode", async () => {
    const now = new Date();
    const created = await createAdminEvent(testEnv, {
      slug: "secret-passcode-sitz",
      titleSv: "Hemlig sitz",
      contentSv: "Secret location: Basement 42",
      eventDateStart: new Date(now.getTime() + 24 * 60 * 60_000),
      eventDateEnd: new Date(now.getTime() + 28 * 60 * 60_000),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: new Date(now.getTime() + 12 * 60 * 60_000),
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 20,
      avecAllowed: false,
      passcode: "sitz-secret-99",
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "event_admin_test",
    });

    // Without passcode, detail hides body, fields, attendees, and passcode itself
    const locked = await getPublishedEventBySlug(testEnv, "secret-passcode-sitz");
    expect(locked?.status).toBe("passcode_required");
    expect(locked?.attendees).toEqual([]);
    expect("passcode" in (locked?.event ?? {})).toBe(false);
    expect("contentSv" in (locked?.event ?? {})).toBe(false);

    // Public API returns 403 without leaking passcode or secret body
    const lockedApi = await SELF.fetch("http://localhost/api/v1/events/secret-passcode-sitz");
    expect(lockedApi.status).toBe(403);
    const lockedText = await lockedApi.text();
    expect(lockedText).not.toContain("sitz-secret-99");
    expect(lockedText).not.toContain("Basement 42");

    // Feed omits protected event body
    const feedRes = await SELF.fetch("http://localhost/api/v1/events");
    expect(feedRes.status).toBe(200);
    const feedText = await feedRes.text();
    expect(feedText).not.toContain("sitz-secret-99");
    expect(feedText).not.toContain("Basement 42");

    // Public events list omits protected event excerpt
    const listedEvents = await listPublishedEvents(testEnv);
    const listedSecret = listedEvents.find((item) => item.slug === "secret-passcode-sitz");
    expect(listedSecret).toBeDefined();
    expect(listedSecret?.excerptSv).toBe("");

    // Live WebSocket rejects unauthenticated connections to passcode-gated events
    const wsRes = await SELF.fetch(`http://localhost/ws/events/${created.id}`);
    expect(wsRes.status).toBe(403);

    // Wrong passcode rejected; valid passcode returns hash that unlocks detail (still without leaking passcode)
    expect(
      await verifyEventPasscode(testEnv, "secret-passcode-sitz", "wrong", "127.0.0.1"),
    ).toEqual({ ok: false, code: "invalid_passcode" });

    const verified = await verifyEventPasscode(
      testEnv,
      "secret-passcode-sitz",
      "sitz-secret-99",
      "127.0.0.1",
    );
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    const unlocked = await getPublishedEventBySlug(testEnv, "secret-passcode-sitz", {
      sessionPasscodeHash: verified.passcodeHash,
    });
    expect(unlocked?.status).toBe("ok");
    if (unlocked?.status !== "ok") return;
    expect(unlocked.event.contentSv).toContain("Basement 42");
    expect(unlocked.event.requiresPasscode).toBe(true);
    expect("passcode" in unlocked.event).toBe(false);
  });

  it("supports server-side member search, pagination, and live DB group filters", async () => {
    const prefix = "paginated-search";
    for (let i = 1; i <= 5; i++) {
      await createAdminMember(testEnv, {
        name: `Paginated Member ${i}`,
        email: `${prefix}-${i}@example.org`,
        username: `${prefix}_${i}`,
        password: "secure-password-123",
        firstName: "Paginated",
        lastName: `Member ${i}`,
        membershipTypeId: null,
        isActive: i <= 3,
      });
    }

    const page1 = await searchAdminMembers(testEnv, {
      query: prefix,
      page: 1,
      pageSize: 2,
    });
    expect(page1.totalCount).toBe(5);
    expect(page1.totalPages).toBe(3);
    expect(page1.items.length).toBe(2);

    const page3 = await searchAdminMembers(testEnv, {
      query: prefix,
      page: 3,
      pageSize: 2,
    });
    expect(page3.items.length).toBe(1);

    const pendingOnly = await searchAdminMembers(testEnv, {
      query: prefix,
      status: "pending",
      pageSize: 10,
    });
    expect(pendingOnly.totalCount).toBe(2);
  });

  it("manages event attendees, reconciles DO seats, survives post-commit queue outages, and deletes events", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const start = new Date(now.getTime() + 48 * 3600_000);
    const end = new Date(start.getTime() + 3 * 3600_000);

    const created = await createAdminEvent(testEnv, {
      slug: "admin-attendee-durability-sitz",
      titleSv: "Durability Sitz",
      contentSv: "<p>Welcome to the sitz</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 3600_000),
      signUpOpenOthers: new Date(now.getTime() - 3600_000),
      signUpDeadline: start,
      signUpCancelling: true,
      signUpCancellingDeadline: start,
      signUpMaxParticipants: 2,
      avecAllowed: true,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: "editor/banner.jpg",
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "event_admin_test",
    });

    await db.insert(eventBillingConfigurations).values({
      id: "durability_sitz_billing_cfg",
      eventId: created.id,
      integrationType: "invoice",
      dueDate: new Date(now.getTime() + 14 * 86_400_000),
      basePriceCents: 1500,
      currency: "EUR",
      createdAt: now,
    });

    // Simulate Queue outage AFTER D1 commit: registration must still succeed cleanly
    const brokenQueueEnv = {
      ...testEnv,
      ASSOCIATION_ID: "kk",
      JOBS: {
        send: async () => {
          throw new Error("Queue temporarily unavailable");
        },
      },
    } as unknown as PlatformEnv;

    const reg = await registerEventSignup(
      brokenQueueEnv,
      {
        eventSlug: "admin-attendee-durability-sitz",
        firstName: "Grace",
        lastName: "Hopper",
        email: "grace-durable@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true, locale: "sv" },
    );
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    expect(reg.postCommitWarning).toBe("invoice_queue_failed");

    // Admin adds a second attendee, edits their email, then removes Grace (freeing DO seat & email)
    const added = await adminAddEventAttendee(
      testEnv,
      created.id,
      {
        firstName: "Alan",
        lastName: "Turing",
        email: "alan-admin@example.org",
        anonymous: false,
      },
      "event_admin_test",
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const listed = (await listAdminEventAttendeesPage(testEnv, created.id, { pageSize: 100 }))
      .items;
    expect(listed.length).toBe(2);

    const updated = await adminUpdateEventAttendee(
      testEnv,
      created.id,
      added.id,
      {
        firstName: "Alan",
        lastName: "Turing",
        email: "alan-updated@example.org",
        anonymous: true,
      },
      "event_admin_test",
    );
    expect(updated).toEqual({ ok: true });

    const removed = await adminDeleteEventAttendee(
      testEnv,
      created.id,
      reg.attendeeId,
      "event_admin_test",
    );
    expect(removed).toEqual({ ok: true, deletedCount: 1 });

    // Because DO state reconciled from D1, Grace can immediately re-register without stuck DO lock
    const reReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "admin-attendee-durability-sitz",
        firstName: "Grace",
        lastName: "Hopper",
        email: "grace-durable@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true, locale: "sv" },
    );
    expect(reReg.ok).toBe(true);

    // Delete event cleans up the row
    const deleted = await deleteAdminEvent(testEnv, created.id, "event_admin_test");
    expect(deleted).toEqual({ ok: true });
    expect(await getAdminEventById(testEnv, created.id)).toBeNull();
    const remaining = await db
      .select({ id: eventAttendees.id })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, created.id));
    expect(remaining).toEqual([]);
  });

  it("supports end-to-end avec signup with preferences, hideForAvec filtering, management updates, and cascade cancel", async () => {
    const db = createDb(testEnv.DB);
    const now = Date.now();

    const created = await createAdminEvent(testEnv, {
      slug: "avec-parity-gala",
      titleSv: "Årsfest med Avec",
      titleEn: null,
      titleFi: null,
      contentSv: "<p>Gala</p>",
      contentEn: null,
      contentFi: null,
      eventDateStart: new Date(now + 20 * 86_400_000),
      eventDateEnd: new Date(now + 21 * 86_400_000),
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now - 3600_000),
      signUpOpenOthers: new Date(now - 3600_000),
      signUpDeadline: new Date(now + 10 * 86_400_000),
      signUpCancelling: true,
      signUpCancellingDeadline: new Date(now + 10 * 86_400_000),
      signUpMaxParticipants: 50,
      avecAllowed: true,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      template: "events/arsfest.html",
      redirectLink: null,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now - 3600_000),
      authorId: "event_admin_test",
    });

    await addEventRegistrationField(testEnv, {
      eventId: created.id,
      name: "diet",
      labelSv: "Specialkost",
      fieldType: "text",
      required: false,
      publicInfo: true,
      hideForAvec: false,
      choiceList: "",
      choiceNumber: 10,
    });
    await addEventRegistrationField(testEnv, {
      eventId: created.id,
      name: "member_badge",
      labelSv: "Medlemsmärke",
      fieldType: "checkbox",
      required: false,
      publicInfo: false,
      hideForAvec: true,
      choiceList: "",
      choiceNumber: 20,
    });

    // Rejects same email for primary and avec cleanly
    const sameEmail = await registerEventSignup(
      testEnv,
      {
        eventSlug: "avec-parity-gala",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.org",
        anonymous: false,
        preferences: { diet: "Vegansk", member_badge: true },
        avec: {
          firstName: "Charles",
          lastName: "Babbage",
          email: "ada@example.org",
          anonymous: false,
          preferences: { diet: "Glutenfri" },
        },
      },
      { isMember: true, locale: "sv" },
    );
    expect(sameEmail).toEqual({ ok: false, code: "avec_same_email" });

    // Registers primary + avec atomically and filters out hideForAvec fields from avec preferences
    const reg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "avec-parity-gala",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.org",
        anonymous: false,
        preferences: { diet: "Vegansk", member_badge: true },
        avec: {
          firstName: "Charles",
          lastName: "Babbage",
          email: "charles@example.org",
          anonymous: false,
          preferences: { diet: "Glutenfri", member_badge: true },
        },
      },
      { isMember: true, locale: "sv" },
    );
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    expect(reg.attendeeNr).toBe(10);
    expect(reg.avecAttendeeNr).toBe(20);

    // Duplicate check catches the claimed avec email as well
    const dupAvecEmail = await registerEventSignup(
      testEnv,
      {
        eventSlug: "avec-parity-gala",
        firstName: "Other",
        lastName: "Guest",
        email: "charles@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true, locale: "sv" },
    );
    expect(dupAvecEmail).toEqual({ ok: false, code: "duplicate_email" });

    // Self-service management loads both primary and linked avec with filtered preferences
    const token = await signSignupManagementToken(
      {
        eventId: created.id,
        attendeeId: reg.attendeeId,
        email: "ada@example.org",
        expiresAtMs: buildManagementExpiry({
          signUpDeadline: new Date(now + 10 * 86_400_000),
          eventDateEnd: new Date(now + 21 * 86_400_000),
        }),
      },
      testEnv.SIGNING_SECRET ?? "test-secret",
    );
    const managed = await getManagedRegistration(testEnv, "avec-parity-gala", token);
    expect(managed).not.toBeNull();
    expect(managed?.avec?.email).toBe("charles@example.org");
    expect(JSON.parse(managed?.avec?.preferencesJson ?? "{}")).toEqual({ diet: "Glutenfri" });
    expect(managed?.fields.map((f) => ({ name: f.name, hideForAvec: f.hideForAvec }))).toEqual([
      { name: "diet", hideForAvec: false },
      { name: "member_badge", hideForAvec: true },
    ]);

    // Updating managed registration persists changes to both primary and avec
    const updated = await updateManagedRegistration(testEnv, "avec-parity-gala", token, {
      firstName: "Ada",
      lastName: "King",
      anonymous: false,
      preferences: { diet: "Vegetarisk" },
      avec: {
        firstName: "Charles",
        lastName: "Babbage Jr",
        anonymous: true,
        preferences: { diet: "Laktosfri", member_badge: true },
      },
    });
    expect(updated).toEqual({ ok: true });

    const reloaded = await getManagedRegistration(testEnv, "avec-parity-gala", token);
    expect(reloaded?.attendee.lastName).toBe("King");
    expect(JSON.parse(reloaded?.attendee.preferencesJson ?? "{}")).toEqual({
      diet: "Vegetarisk",
      member_badge: true,
    });
    expect(reloaded?.avec?.lastName).toBe("Babbage Jr");
    expect(reloaded?.avec?.anonymous).toBe(true);
    expect(JSON.parse(reloaded?.avec?.preferencesJson ?? "{}")).toEqual({ diet: "Laktosfri" });

    // Cancelling primary cascades deletion to linked avec and frees both emails in the DO
    const cancelled = await cancelManagedRegistration(testEnv, "avec-parity-gala", token);
    expect(cancelled).toEqual({ ok: true });

    const remainingRows = await db
      .select({ id: eventAttendees.id })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, created.id));
    expect(remainingRows).toEqual([]);

    const reSignup = await registerEventSignup(
      testEnv,
      {
        eventSlug: "avec-parity-gala",
        firstName: "Charles",
        lastName: "Babbage",
        email: "charles@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true, locale: "sv" },
    );
    expect(reSignup.ok).toBe(true);
  });

  it("manages ads, Instagram embeds, news categories, page/news delete, feedback/harassment settings, Klotterplanket, and Lucia in admin", async () => {
    ASSOCIATIONS.date.features.instagram = true;
    // 1. Sponsor banners & Instagram embeds
    const banner = await saveAdBanner(testEnv, {
      name: "Acme Partner",
      targetUrl: "https://acme.example.org",
      imageUrl: "https://cdn.example.org/acme.png",
      isActive: true,
      sortOrder: 5,
    });
    expect(banner.ok).toBe(true);
    if (!banner.ok) return;
    expect(
      (await listAdBannersAdminPage(testEnv, { pageSize: 100 })).items.some(
        (b) => b.id === banner.id,
      ),
    ).toBe(true);
    expect(await deleteAdBanner(testEnv, banner.id)).toBe(true);

    const ig = await saveInstagramEmbed(testEnv, {
      embedUrl: "https://www.instagram.com/p/test-post-1/",
      caption: "Sitz highlights",
    });
    expect(ig.ok).toBe(true);
    if (!ig.ok) return;
    expect(
      (await listInstagramEmbedsAdminPage(testEnv, { pageSize: 100 })).items.some(
        (item) => item.id === ig.id,
      ),
    ).toBe(true);
    expect(await deleteInstagramEmbed(testEnv, ig.id)).toBe(true);

    // 2. News categories CRUD + news/static page delete
    const cat = await createNewsCategory(testEnv, {
      slug: "board-updates",
      nameSv: "Styrelsen",
      nameEn: "Board",
      nameFi: "Hallitus",
    });
    expect(cat.ok).toBe(true);
    if (!cat.ok) return;
    expect(
      await updateNewsCategory(testEnv, cat.id, {
        slug: "board-updates",
        nameSv: "Styrelseinfo",
        nameEn: "Board info",
        nameFi: "Hallitusinfo",
      }),
    ).toEqual({ ok: true });
    expect((await listNewsCategoriesAdmin(testEnv)).some((c) => c.id === cat.id)).toBe(true);

    const post = await createNewsPost(
      testEnv,
      {
        slug: "deletable-news-post",
        categoryId: cat.id,
        titleSv: "Temp news",
        bodySv: "<p>Temporary</p>",
        titleShine: false,
        publishImmediately: true,
      },
      "event_admin_test",
    );
    expect(await deleteNewsPost(testEnv, post.id)).toBe(true);
    expect(await deleteNewsCategory(testEnv, cat.id)).toBe(true);

    await upsertStaticPage(testEnv, {
      slug: "temp-page-delete",
      titleSv: "Temp page",
      bodySv: "<p>Temp</p>",
      membersOnly: false,
      published: true,
    });
    const tempPage = (await listStaticPagesAdmin(testEnv)).find(
      (p) => p.slug === "temp-page-delete",
    );
    expect(tempPage).toBeTruthy();
    if (tempPage) {
      expect(await deleteStaticPage(testEnv, tempPage.id)).toBe(true);
    }

    // 3. Feedback intro + recipients + focused lookup
    await updateFeedbackIntroSettings(testEnv, {
      introTextSv: "Ny intro SV",
      introTextEn: "New intro EN",
      introTextFi: "Uusi intro FI",
    });
    const intro = await getFeedbackIntroSettings(testEnv);
    expect(intro.introTextFi).toBe("Uusi intro FI");

    const fbRec = await addFeedbackRecipient(testEnv, "feedback-board@example.org");
    expect(fbRec.ok).toBe(true);
    if (!fbRec.ok) return;
    expect(await setFeedbackRecipientActive(testEnv, fbRec.id, false)).toBe(true);
    expect((await listFeedbackRecipientsAdmin(testEnv)).some((r) => r.id === fbRec.id)).toBe(true);
    const fbSub = await submitFeedback(testEnv, {
      email: "sender@example.org",
      message: "Great website!",
      consent: true,
    });
    expect((await getFeedbackSubmissionByIdAdmin(testEnv, fbSub.id))?.id).toBe(fbSub.id);
    expect(await deleteFeedbackRecipient(testEnv, fbRec.id)).toBe(true);

    // 4. Harassment recipients + focused lookup
    const hrRec = await addHarassmentRecipient(testEnv, "ombud-test@example.org");
    expect(hrRec.ok).toBe(true);
    if (!hrRec.ok) return;
    expect(await setHarassmentRecipientActive(testEnv, hrRec.id, true)).toBe(true);
    expect((await listHarassmentRecipientsAdmin(testEnv)).some((r) => r.id === hrRec.id)).toBe(
      true,
    );
    const hrRep = await submitHarassmentReport(testEnv, {
      email: "",
      message: "Confidential test report",
      consent: false,
    });
    expect((await getHarassmentReportByIdAdmin(testEnv, hrRep.id))?.id).toBe(hrRep.id);
    expect(await deleteHarassmentRecipient(testEnv, hrRec.id)).toBe(true);

    // 5. Klotterplanket moderation (using SF feature-enabled env)
    const sfEnv = { ...testEnv, ASSOCIATION_ID: "sf" } as unknown as PlatformEnv;
    const klotter = await createKlotterPost(sfEnv, {
      pseudonym: "Anonyymi",
      content: "Test note for moderation",
    });
    expect(klotter.ok).toBe(true);
    if (!klotter.ok) return;
    expect((await listKlotterPostsAdmin(sfEnv)).some((p) => p.id === klotter.id)).toBe(true);
    expect(await deleteKlotterPost(sfEnv, klotter.id)).toBe(true);

    // 6. Lucia candidate admin CRUD
    const lucia = await saveLuciaCandidate(testEnv, {
      slug: "lucia-kandidat-1",
      title: "Kandidat 1",
      content: "Hej!",
      imgUrl: "https://cdn.example.org/lucia1.jpg",
      pollUrl: "https://example.org/vote",
      published: true,
    });
    expect(lucia.ok).toBe(true);
    if (!lucia.ok) return;
    expect((await listLuciaCandidatesAdmin(testEnv)).some((c) => c.id === lucia.id)).toBe(true);
    expect(await deleteLuciaCandidate(testEnv, lucia.id)).toBe(true);
  });

  it("closes admin CRUD parity gaps across klotterplanket, gallery, archive, exambank, ctf, booking, and attendance polls", async () => {
    // 1. Klotterplanket edit + delete
    const sfEnv = { ...testEnv, ASSOCIATION_ID: "sf" } as unknown as PlatformEnv;
    const klotter = await createKlotterPost(sfEnv, {
      pseudonym: "Original",
      content: "Initial note",
    });
    expect(klotter.ok).toBe(true);
    if (!klotter.ok) return;
    expect(
      await updateKlotterPost(sfEnv, klotter.id, {
        pseudonym: "Edited",
        content: "Moderated note",
      }),
    ).toBe(true);
    const klotterRow = (await listKlotterPostsAdmin(sfEnv)).find((p) => p.id === klotter.id);
    expect(klotterRow?.pseudonym).toBe("Edited");
    expect(klotterRow?.content).toBe("Moderated note");
    expect(await deleteKlotterPost(sfEnv, klotter.id)).toBe(true);

    // 2. Gallery draft visibility + album deletion (cascades photos)
    const draftAlbum = await createGalleryAlbum(testEnv, {
      slug: "draft-album-del",
      titleSv: "Draft Album",
      year: 2026,
      membersOnly: false,
      hideForGulis: false,
      publishImmediately: false,
    });
    expect(draftAlbum.ok).toBe(true);
    if (!draftAlbum.ok) throw new Error("gallery album create failed");
    expect(
      (await listGalleryAlbumsPage(testEnv, null, { pageSize: 100 })).albums.some(
        (a) => a.id === draftAlbum.id,
      ),
    ).toBe(false);
    await addGalleryPhoto(testEnv, {
      albumId: draftAlbum.id,
      storageKey: "gallery/2026/draft-album-del/p1.jpg",
    });
    expect(await deleteGalleryAlbum(testEnv, draftAlbum.id)).toBe(true);
    expect(
      (await listGalleryAlbumsAdminPage(testEnv, { pageSize: 100 })).items.some(
        (a) => a.id === draftAlbum.id,
      ),
    ).toBe(false);
    expect((await listGalleryPhotosAdminPage(testEnv, draftAlbum.id))?.items ?? []).toEqual([]);

    // 3. Archive collection edit + delete
    const arch = await createArchiveCollection(testEnv, {
      slug: "arch-edit-del",
      titleSv: "Old Archive Title",
      collectionType: "documents",
      hideForGulis: false,
      publishImmediately: true,
    });
    expect(arch.ok).toBe(true);
    if (!arch.ok) throw new Error("archive collection create failed");
    await addArchiveDocument(testEnv, {
      collectionId: arch.id,
      title: "Doc 1",
      storageKey: "archive/arch-edit-del/doc1.pdf",
      isPublicFile: false,
    });
    expect(
      await updateArchiveCollection(testEnv, arch.id, {
        titleSv: "Updated Archive Title",
        hideForGulis: true,
      }),
    ).toEqual({ ok: true });
    const updatedArch = (await listArchiveCollectionsAdmin(testEnv)).find((c) => c.id === arch.id);
    expect(updatedArch?.titleSv).toBe("Updated Archive Title");
    expect(updatedArch?.hideForGulis).toBe(true);
    expect(await deleteArchiveCollection(testEnv, arch.id)).toBe(true);
    expect((await listArchiveCollectionsAdmin(testEnv)).some((c) => c.id === arch.id)).toBe(false);
    expect(await listArchiveDocumentsAdmin(testEnv, arch.id)).toEqual([]);

    // 4. Exam archive edit + delete
    const exam = await createExamArchive(testEnv, {
      slug: "exam-edit-del",
      title: "Old Exam",
      courseCode: "CS101",
      hideForGulis: false,
      publishImmediately: true,
    });
    expect(exam.ok).toBe(true);
    if (!exam.ok) throw new Error("exam archive create failed");
    await addExamFile(testEnv, {
      archiveId: exam.id,
      title: "2026.pdf",
      storageKey: "exambank/exam-edit-del/2026.pdf",
    });
    expect(
      await updateExamArchive(testEnv, exam.id, {
        title: "Updated Exam",
        courseCode: "CS202",
        hideForGulis: true,
      }),
    ).toEqual({ ok: true });
    const updatedExam = (await listExamArchivesAdmin(testEnv)).find((a) => a.id === exam.id);
    expect(updatedExam?.title).toBe("Updated Exam");
    expect(updatedExam?.courseCode).toBe("CS202");
    expect(await deleteExamArchive(testEnv, exam.id)).toBe(true);
    expect((await listExamArchivesAdmin(testEnv)).some((a) => a.id === exam.id)).toBe(false);
    expect(await listExamFilesAdmin(testEnv, exam.id)).toEqual([]);

    // 5. CTF flag solver/solvedAt edit + post-mortem deletion
    const solver = await createAdminMember(testEnv, {
      name: "CTF Solver",
      firstName: "CTF",
      lastName: "Solver",
      email: "ctf-solver@example.org",
      username: "ctfsolver",
      password: "Password123!",
      membershipTypeId: null,
      isActive: true,
    });
    expect(solver.ok).toBe(true);
    if (!solver.ok) return;
    const solverId = solver.id;

    const ctf = await createCtfEvent(testEnv, {
      slug: "ctf-parity-check",
      titleSv: "CTF Parity",
      contentSv: "<p>Intro</p>",
      startDate: new Date("2026-06-01T10:00:00Z"),
      endDate: new Date("2026-06-02T10:00:00Z"),
      publishImmediately: true,
    });
    await addCtfFlag(testEnv, {
      ctfId: ctf.id,
      slug: "flag-solver-test",
      title: "Flag 1",
      flagValue: "DATE{test}",
      clues: "",
      solution: "",
    });
    const flags = (await getCtfEventAdmin(testEnv, ctf.id, { includeFlags: true }))?.flags ?? [];
    expect(flags.length).toBe(1);
    const flagId = flags[0]?.id ?? "";
    const solvedAt = new Date("2026-06-01T12:34:00Z");
    expect(
      await updateCtfFlag(testEnv, flagId, {
        slug: "flag-solver-test",
        title: "Flag 1",
        flagValue: "DATE{test}",
        clues: "",
        solution: "",
        solverIdentifier: "ctfsolver",
        solvedAt,
      }),
    ).toEqual({ ok: true });
    const updatedFlag = (await getCtfEventAdmin(testEnv, ctf.id, { includeFlags: true }))?.flags[0];
    expect(updatedFlag?.solverId).toBe(solverId);
    expect(updatedFlag?.solverUsername).toBe("ctfsolver");
    expect(updatedFlag?.solvedAt?.toISOString()).toBe(solvedAt.toISOString());

    expect(
      await updateCtfFlag(testEnv, flagId, {
        slug: "flag-solver-test",
        title: "Flag 1",
        flagValue: "DATE{test}",
        clues: "",
        solution: "",
        solverIdentifier: "nonexistent-user-xyz",
        solvedAt: null,
      }),
    ).toEqual({ ok: false, code: "solver_not_found" });

    await upsertCtfPostMortem(testEnv, ctf.id, { overview: "<p>Writeup</p>", published: true });
    expect(
      (await getCtfEventAdmin(testEnv, ctf.id, { includePostMortem: true }))?.postMortem,
    ).not.toBeNull();
    expect(await deleteCtfPostMortem(testEnv, ctf.id)).toBe(true);
    expect(
      (await getCtfEventAdmin(testEnv, ctf.id, { includePostMortem: true }))?.postMortem,
    ).toBeNull();
    expect(await deleteCtfEvent(testEnv, ctf.id)).toBe(true);

    // 6. Booking admin detail edit with overlap + closure protection
    const room = await createBookableRoom(testEnv, {
      slug: "parity-room-edit",
      nameSv: "Parity Room",
    });
    const b1Start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const b1End = new Date(b1Start.getTime() + 2 * 60 * 60 * 1000);
    const b2Start = new Date(b1Start.getTime() + 4 * 60 * 60 * 1000);
    const b2End = new Date(b2Start.getTime() + 2 * 60 * 60 * 1000);
    const b1 = await createRoomBooking(testEnv, {
      roomId: room.id,
      title: "Booking One",
      bookerName: "Alice",
      bookerEmail: "alice@example.org",
      startsAt: b1Start,
      endsAt: b1End,
      authorId: solverId,
    });
    const b2 = await createRoomBooking(testEnv, {
      roomId: room.id,
      title: "Booking Two",
      bookerName: "Bob",
      bookerEmail: "bob@example.org",
      startsAt: b2Start,
      endsAt: b2End,
      authorId: solverId,
    });
    expect(b1.ok && b2.ok).toBe(true);
    if (!b1.ok || !b2.ok) return;

    // Overlap with booking 2 rejected
    expect(
      await adminUpdateRoomBooking(testEnv, {
        bookingId: b1.id,
        roomId: room.id,
        title: "Overlap Attempt",
        bookerName: "Alice",
        bookerEmail: "alice@example.org",
        startsAt: b2Start,
        endsAt: b2End,
        status: "confirmed",
      }),
    ).toEqual({ ok: false, code: "overlap_conflict" });

    // Valid edit succeeds
    expect(
      await adminUpdateRoomBooking(testEnv, {
        bookingId: b1.id,
        roomId: room.id,
        title: "Booking One Updated",
        bookerName: "Alice Updated",
        bookerEmail: "alice2@example.org",
        purpose: "Board meeting",
        startsAt: b1Start,
        endsAt: b1End,
        status: "confirmed",
      }),
    ).toEqual({ ok: true });
    const editedBooking = (await listRoomBookingsAdminPage(testEnv, { pageSize: 100 })).items.find(
      (b) => b.id === b1.id,
    );
    expect(editedBooking?.title).toBe("Booking One Updated");
    expect(editedBooking?.bookerEmail).toBe("alice2@example.org");

    // 7. Attendance polls link & unlink
    const att = await createAttendanceEventAdmin(testEnv, {
      slug: "parity-meeting-polls",
      title: "Parity Meeting",
      startAt: new Date("2026-07-01T15:00:00Z"),
      allowNonMembers: false,
    });
    const poll = await createPollQuestion(testEnv, {
      questionSv: "Approve budget?",
      restriction: "voting_members",
      allowMultiple: false,
      requiredMultipleChoices: null,
      publishImmediately: true,
      choices: [{ labelSv: "Yes" }, { labelSv: "No" }],
    });
    expect(poll.ok).toBe(true);
    if (!poll.ok) return;
    const linked = await linkAttendancePollAdmin(testEnv, {
      eventId: att.id,
      questionId: poll.questionId,
    });
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    const pollLinks = (await listAttendancePollLinksAdminPage(testEnv, { pageSize: 100 })).items;
    expect(pollLinks.some((l) => l.id === linked.id && l.questionId === poll.questionId)).toBe(
      true,
    );
    const availablePolls = await listAvailableAttendancePollsAdmin(testEnv);
    expect(availablePolls.some((p) => p.id === poll.questionId)).toBe(false);
    expect(await unlinkAttendancePollAdmin(testEnv, linked.id)).toEqual({ ok: true });
    expect(
      (await listAttendancePollLinksAdminPage(testEnv, { pageSize: 100 })).items.some(
        (l) => l.id === linked.id,
      ),
    ).toBe(false);
    expect(await deleteAttendanceEventAdmin(testEnv, att.id)).toEqual({ ok: true });
  });

  it("supports event template, redirect link, field reordering, news author archives, Finnish content, and equality plan", async () => {
    const newsAuthor = await createAdminMember(testEnv, {
      name: "Nora Writer",
      username: "news_writer_fi",
      email: "news-writer@example.org",
      firstName: "Nora",
      lastName: "Writer",
      password: "Password123!",
      membershipTypeId: null,
      isActive: true,
    });
    expect(newsAuthor.ok).toBe(true);
    if (!newsAuthor.ok) return;

    // 1. Events: template, redirectLink, and atomic field reordering
    const now = new Date();
    const createdEvent = await createAdminEvent(testEnv, {
      slug: "parity-gala-2027",
      titleSv: "Gala 2027",
      titleEn: "Gala 2027 EN",
      titleFi: "Gaala 2027",
      contentSv: "<p>Gala info</p>",
      eventDateStart: new Date(now.getTime() + 86_400_000),
      eventDateEnd: new Date(now.getTime() + 90_000_000),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: null,
      signUpOpenOthers: null,
      signUpDeadline: null,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 0,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: true,
      template: "events/arsfest.html",
      redirectLink: "https://external.example.org/gala",
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: now,
      authorId: newsAuthor.id,
    });

    const publicDetail = await getPublishedEventBySlug(testEnv, createdEvent.slug);
    expect(publicDetail?.status).toBe("ok");
    if (publicDetail?.status === "ok") {
      expect(publicDetail.event.template).toBe("events/arsfest.html");
      expect(publicDetail.event.redirectLink).toBe("https://external.example.org/gala");
    }
    const listedEvents = await listPublishedEvents(testEnv);
    expect(listedEvents.find((event) => event.slug === createdEvent.slug)?.redirectLink).toBe(
      "https://external.example.org/gala",
    );

    await addEventRegistrationField(testEnv, {
      eventId: createdEvent.id,
      name: "diet",
      labelSv: "Specialdiet",
      fieldType: "text",
      required: false,
      publicInfo: false,
      choiceList: "",
      choiceNumber: 10,
    });
    await addEventRegistrationField(testEnv, {
      eventId: createdEvent.id,
      name: "table",
      labelSv: "Bordssällskap",
      fieldType: "text",
      required: false,
      publicInfo: true,
      choiceList: "",
      choiceNumber: 20,
    });
    const beforeFields = await listEventRegistrationFieldsAdmin(testEnv, createdEvent.id);
    expect(beforeFields.map((f) => f.name)).toEqual(["diet", "table"]);

    const reversedIds = beforeFields.map((f) => f.id).reverse();
    expect(await reorderEventRegistrationFields(testEnv, createdEvent.id, reversedIds)).toEqual({
      ok: true,
      count: 2,
    });
    const afterFields = await listEventRegistrationFieldsAdmin(testEnv, createdEvent.id);
    expect(afterFields.map((f) => ({ name: f.name, choiceNumber: f.choiceNumber }))).toEqual([
      { name: "table", choiceNumber: 10 },
      { name: "diet", choiceNumber: 20 },
    ]);

    await updateAdminEvent(testEnv, createdEvent.id, {
      slug: createdEvent.slug,
      titleSv: "Gala 2027",
      contentSv: "<p>Gala info</p>",
      eventDateStart: new Date(now.getTime() + 86_400_000),
      eventDateEnd: new Date(now.getTime() + 90_000_000),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: null,
      signUpOpenOthers: null,
      signUpDeadline: null,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 0,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: true,
      template: null,
      redirectLink: null,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: now,
    });
    const updatedDetail = await getPublishedEventBySlug(testEnv, createdEvent.slug);
    expect(updatedDetail?.status).toBe("ok");
    if (updatedDetail?.status === "ok") {
      expect(updatedDetail.event.template).toBeNull();
      expect(updatedDetail.event.redirectLink).toBeNull();
    }

    // 2. News author archives + Finnish title/body on news & static pages
    await createNewsPost(
      testEnv,
      {
        slug: "author-archive-fi-post",
        titleSv: "Svensk nyhet",
        titleEn: "English news",
        titleFi: "Suomenkielinen uutinen",
        bodySv: "<p>Svensk text</p>",
        bodyEn: "<p>English text</p>",
        bodyFi: "<p>Suomenkielinen teksti</p>",
        titleShine: false,
        publishImmediately: true,
      },
      newsAuthor.id,
    );
    await createNewsPost(
      testEnv,
      {
        slug: "author-archive-draft-post",
        titleSv: "Utkast",
        bodySv: "<p>Hidden</p>",
        titleShine: false,
        publishImmediately: false,
      },
      newsAuthor.id,
    );

    const byAuthor = await listPublishedNewsByAuthor(testEnv, "news_writer_fi");
    expect(byAuthor.author.username).toBe("news_writer_fi");
    expect(byAuthor.posts.map((p) => p.slug)).toEqual(["author-archive-fi-post"]);
    expect(byAuthor.posts[0]?.titleFi).toBe("Suomenkielinen uutinen");
    expect(byAuthor.posts[0]?.bodyFi).toBe("<p>Suomenkielinen teksti</p>");

    const category = await createNewsCategory(testEnv, {
      slug: "test-category",
      nameSv: "Kategori",
    });
    if (!category.ok) throw new Error("Missing test category");
    await createNewsPost(
      testEnv,
      {
        slug: "categorized-post",
        titleSv: "Kategori",
        bodySv: "<p>Text</p>",
        categoryId: category.id,
        publishImmediately: true,
        titleShine: false,
      },
      newsAuthor.id,
    );
    const categoryPage = await listPublishedNewsDirectory(testEnv, {
      categorySlug: "test-category",
    });
    expect(categoryPage.posts.map((post) => post.slug)).toEqual(["categorized-post"]);
    const directory = await listPublishedNewsDirectory(testEnv);
    expect(directory.posts.every((post) => post.categoryId === null)).toBe(true);
    expect(directory.totalCount).toBe(directory.posts.length);
    const listedPost = directory.posts.find((p) => p.slug === "author-archive-fi-post");
    expect(listedPost?.authorUsername).toBe("news_writer_fi");

    await upsertStaticPage(testEnv, {
      slug: "parity-fi-page",
      titleSv: "Svensk sida",
      titleEn: "English page",
      titleFi: "Suomenkielinen sivu",
      bodySv: "<p>SV</p>",
      bodyEn: "<p>EN</p>",
      bodyFi: "<p>FI</p>",
      membersOnly: false,
      published: true,
    });
    const savedPage = await getStaticPageBySlug(testEnv, "parity-fi-page");
    expect(savedPage?.titleFi).toBe("Suomenkielinen sivu");
    expect(savedPage?.bodyFi).toBe("<p>FI</p>");

    // 3. Hosted equality plan renders cached markdown for DaTe and disables for other associations
    await setD1CacheText(
      testEnv,
      "policy:equality-plan:v1",
      "# Jämlikhetsplan\n\nAlla ska känna sig välkomna.",
      900,
    );
    const eqDate = await getEqualityPlanDocument(testEnv);
    expect(eqDate.enabled).toBe(true);
    expect(eqDate.fetchError).toBeNull();
    expect(eqDate.html).toContain("<h1>Jämlikhetsplan</h1>");
    expect(eqDate.html).toContain("Alla ska känna sig välkomna.");

    const eqKk = await getEqualityPlanDocument({ ...testEnv, ASSOCIATION_ID: "kk" });
    expect(eqKk.enabled).toBe(false);
  });

  it("supports expense edit/unsign, publication covers, navigation reordering, poll voter stats, and admin password reset", async () => {
    const db = createDb(testEnv.DB);
    const member = await createAdminMember(testEnv, {
      name: "P2 Tester",
      username: "p2_tester_user",
      email: "p2-tester@example.org",
      firstName: "P2",
      lastName: "Tester",
      password: "OldPassword123!",
      membershipTypeId: null,
      isActive: true,
    });
    expect(member.ok).toBe(true);
    if (!member.ok) return;
    const reviewer = await createAdminMember(testEnv, {
      name: "P2 Reviewer",
      username: "p2_reviewer_user",
      email: "p2-reviewer@example.org",
      firstName: "P2",
      lastName: "Reviewer",
      password: "ReviewerPassword123!",
      membershipTypeId: null,
      isActive: true,
    });
    expect(reviewer.ok).toBe(true);
    if (!reviewer.ok) return;

    // 1. Expenses: edit unsigned -> approve -> sign -> edit blocked -> unsign -> edit allowed
    const submitted = await submitExpenseClaim(
      testEnv,
      member.id,
      {
        recipientName: "P2 Tester",
        description: "Coffee for board",
        amountCents: 1250,
        paymentMethod: "cash",
        bankAccount: "",
      },
      [{ storageKey: "expenses/receipts/r1.jpg", sizeBytes: 1024 }],
    );
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    expect(
      await updateExpenseClaimAdmin(testEnv, submitted.claimId, {
        recipientName: "P2 Tester Edited",
        description: "Coffee & buns",
        amountCents: 1850,
        paymentMethod: "cash",
        bankAccount: "",
      }),
    ).toEqual({ ok: true });

    expect(
      await decideExpenseClaim(testEnv, submitted.claimId, reviewer.id, {
        decision: "approved",
        decisionDate: new Date().toISOString().slice(0, 10),
        decisionNote: "",
      }),
    ).toEqual({ ok: true });
    const b2Env: PlatformEnv = {
      ...testEnv,
      B2_ACCESS_KEY_ID: "test-key-id",
      B2_SECRET_ACCESS_KEY: "test-secret-key",
    };
    const tinyPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
      0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    await db
      .insert(expenseSignatures)
      .values({
        id: "p2_active_sig",
        name: "P2 Active Signature",
        storageKey: "expenses/signatures/2026/p2-sig.png",
        scale: 100,
        isActive: true,
        createdById: reviewer.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
    const signed = await withB2UploadStub(
      () => signExpenseClaim(b2Env, submitted.claimId, reviewer.id),
      (request) =>
        request.method === "GET" && request.url.endsWith(".png")
          ? new Response(tinyPng.slice(), {
              status: 200,
              headers: { "content-type": "image/png" },
            })
          : null,
    );
    expect(signed.ok).toBe(true);

    expect(
      await updateExpenseClaimAdmin(testEnv, submitted.claimId, {
        recipientName: "Should Fail",
        description: "Blocked while signed",
        amountCents: 2000,
        paymentMethod: "cash",
        bankAccount: "",
      }),
    ).toEqual({ ok: false, code: "signed_claim_locked" });

    expect(await unsignExpenseClaim(testEnv, submitted.claimId)).toEqual({ ok: true });
    expect(
      await updateExpenseClaimAdmin(testEnv, submitted.claimId, {
        recipientName: "Unlocked After Unsign",
        description: "Corrected amount",
        amountCents: 1990,
        paymentMethod: "cash",
        bankAccount: "",
      }),
    ).toEqual({ ok: true });
    const claims = (
      await listExpenseClaimsForReviewAdminPage(testEnv, { archive: "all", pageSize: 100 })
    ).items;
    const claimRow = claims.find((c) => c.id === submitted.claimId);
    expect(claimRow?.recipientName).toBe("Unlocked After Unsign");
    expect(claimRow?.amountCents).toBe(1990);
    expect(claimRow?.treasurerSignatureDate).toBeNull();

    // 2. Publications: cover image keys & localized issue editing
    const col = await createPublicationCollectionAdmin(testEnv, {
      slug: "p2-cover-col",
      titleSv: "Tidning",
      coverImageKey: "editor/pub-cover-1.jpg",
      accessMode: "public",
    });
    expect(col.ok).toBe(true);
    if (!col.ok) throw new Error("publication collection create failed");
    expect(
      await updatePublicationCollectionAdmin(testEnv, col.id, {
        coverImageKey: "editor/pub-cover-2.jpg",
      }),
    ).toEqual({ ok: true });
    const cols = await listPublicationCollectionsAdminPage(testEnv, { pageSize: 100 });
    expect(cols.items.find((c) => c.id === col.id)?.coverImageKey).toBe("editor/pub-cover-2.jpg");

    const issue = await addPublicationAdmin(testEnv, {
      collectionId: col.id,
      slug: "p2-issue-1",
      titleSv: "Nr 1",
      titleEn: "No 1",
      titleFi: "Nro 1",
      storageKey: "publications/issue-1.pdf",
      coverImageKey: "editor/pub-cover-issue-1.jpg",
      requiresLogin: true,
    });
    expect(issue.ok).toBe(true);
    if (!issue.ok) throw new Error("publication issue create failed");
    expect(
      await updatePublicationAdmin(testEnv, issue.id, {
        coverImageKey: "editor/pub-cover-issue-2.jpg",
        requiresLogin: false,
      }),
    ).toEqual({ ok: true });
    const issues = (await listPublicationsInCollectionAdminPage(testEnv, col.id, { pageSize: 100 }))
      .items;
    expect(issues.find((i) => i.id === issue.id)?.coverImageKey).toBe(
      "editor/pub-cover-issue-2.jpg",
    );
    expect(issues.find((i) => i.id === issue.id)?.requiresLogin).toBe(false);

    // 3. Navigation: atomic sibling reordering
    await saveNavigationItem(testEnv, {
      parentKey: null,
      labelSv: "Nav First",
      href: "/first",
      sortOrder: 10,
      membersOnly: false,
    });
    await saveNavigationItem(testEnv, {
      parentKey: null,
      labelSv: "Nav Second",
      href: "/second",
      sortOrder: 20,
      membersOnly: false,
    });
    const navBefore = (await listNavigationAdmin(testEnv)).filter((n) => n.parentKey === null);
    const firstNav = navBefore.find((n) => n.labelSv === "Nav First");
    const secondNav = navBefore.find((n) => n.labelSv === "Nav Second");
    expect(firstNav && secondNav).toBeTruthy();
    if (firstNav && secondNav) {
      await reorderNavigationItems(testEnv, null, [secondNav.id, firstNav.id]);
      const navAfter = (await listNavigationAdmin(testEnv)).filter((n) => n.parentKey === null);
      const secondIdx = navAfter.findIndex((n) => n.id === secondNav.id);
      const firstIdx = navAfter.findIndex((n) => n.id === firstNav.id);
      expect(secondIdx).toBeLessThan(firstIdx);
    }

    // 4. Polls: legacy voter lock count vs aggregate totals
    const poll = await createPollQuestion(testEnv, {
      questionSv: "Legacy Lock Poll",
      restriction: "members",
      allowMultiple: false,
      requiredMultipleChoices: null,
      publishImmediately: true,
      choices: [{ labelSv: "A" }, { labelSv: "B" }],
    });
    expect(poll.ok).toBe(true);
    if (poll.ok) {
      await db.insert(pollVotes).values({
        id: crypto.randomUUID(),
        questionId: poll.questionId,
        userId: member.id,
        choiceId: null,
        createdAt: new Date(),
      });
      const adminPolls = (await listPollsAdminPage(testEnv, { pageSize: 100 })).items;
      const pRow = adminPolls.find((p) => p.question.id === poll.questionId);
      expect(pRow?.recordedVoters).toBe(1);
      expect(pRow?.legacyVoterLocks).toBe(1);

      const hiddenDetail = await getPollDetail(testEnv, poll.questionId, {
        id: member.id,
        isActive: true,
        isSuperuser: false,
        staffGroups: [],
        permissionProfile: "ordinary",
        hasActiveSubscription: true,
        archiveAccessEligible: true,
        twoFactorVerified: false,
      });
      expect(hiddenDetail?.hasVoted).toBe(true);
      expect("actorChoiceId" in (hiddenDetail ?? {})).toBe(false);
      expect(hiddenDetail?.resultsVisible).toBe(false);
      expect(hiddenDetail?.recordedVoters).toBe(0);

      // Ballot secrecy: casting a fresh vote stores choice_id = NULL while incrementing choice count
      const choicesForPoll = await db
        .select()
        .from(pollChoices)
        .where(eq(pollChoices.questionId, poll.questionId));
      const firstChoice = choicesForPoll[0];
      expect(firstChoice).toBeDefined();
      if (firstChoice) {
        const castRes = await castPollVote(testEnv, poll.questionId, [firstChoice.id], {
          id: reviewer.id,
          isActive: true,
          isSuperuser: false,
          staffGroups: [],
          permissionProfile: "ordinary",
          hasActiveSubscription: true,
          archiveAccessEligible: true,
          twoFactorVerified: false,
        });
        expect(castRes).toEqual({ ok: true });
        const recordedVote = await testEnv.DB.prepare(
          "SELECT choice_id FROM poll_votes WHERE question_id = ? AND user_id = ?",
        )
          .bind(poll.questionId, reviewer.id)
          .first<{ choice_id: string | null }>();
        expect(recordedVote).toEqual({ choice_id: null });
      }

      await updatePollStatus(testEnv, poll.questionId, { showResults: true });
      const visibleDetail = await getPollDetail(testEnv, poll.questionId, {
        id: member.id,
        isActive: true,
        isSuperuser: false,
        staffGroups: [],
        permissionProfile: "ordinary",
        hasActiveSubscription: true,
        archiveAccessEligible: true,
        twoFactorVerified: false,
      });
      expect(visibleDetail?.resultsVisible).toBe(true);
      expect(visibleDetail?.recordedVoters).toBe(2);
    }

    // 5. Members: admin password reset updates hash, revokes sessions, and writes audit log
    const now = new Date();
    await db.insert(session).values({
      id: crypto.randomUUID(),
      expiresAt: new Date(now.getTime() + 3600_000),
      token: `sess_${crypto.randomUUID()}`,
      createdAt: now,
      updatedAt: now,
      userId: member.id,
    });
    const beforeCred = await db
      .select({ password: account.password })
      .from(account)
      .where(eq(account.userId, member.id))
      .limit(1);

    expect(
      await setAdminMemberPassword(testEnv, member.id, member.id, "NewStrongPassword123!"),
    ).toEqual({ ok: true });

    const afterCred = await db
      .select({ password: account.password })
      .from(account)
      .where(eq(account.userId, member.id))
      .limit(1);
    expect(afterCred[0]?.password).toBeTruthy();
    expect(afterCred[0]?.password).not.toBe(beforeCred[0]?.password);

    const remainingSessions = await db
      .select({ id: session.id })
      .from(session)
      .where(eq(session.userId, member.id));
    expect(remainingSessions.length).toBe(0);

    const audits = await db
      .select()
      .from(adminAuditLog)
      .where(eq(adminAuditLog.targetId, member.id));
    expect(audits.some((a) => a.action === "member.password.reset")).toBe(true);
  });
});
