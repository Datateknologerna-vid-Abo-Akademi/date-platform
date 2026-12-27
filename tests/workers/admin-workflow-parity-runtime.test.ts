import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import {
  adminCreateRoomBooking,
  adminDeleteRoomBooking,
  createRoomClosure,
  listRoomClosuresAdminPage,
} from "@/features/booking/service";
import { eventAttendees, eventRegistrationFields, events } from "@/features/events/schema";
import { getAdminEventAttendeeSheet } from "@/features/events/service";
import { expenseClaims, expenseReceipts } from "@/features/expenses/schema";
import { adminAddExpenseReceipts, adminDeleteExpenseReceipt } from "@/features/expenses/service";
import {
  getMemberTwoFactorSummaryAdmin,
  removeMemberPasskeyAdmin,
  removeMemberTotpAdmin,
} from "@/features/members/service";
import { passkey, twoFactor, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { adminAuditLog } from "@/platform/permissions/schema";
import { testEnv } from "./setup";

describe("Admin workflow parity Workers runtime checks (D1)", () => {
  it("loads printable event check-in sheet with fields, avec pairings, and reserve markers", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date("2026-12-01T12:00:00.000Z");
    const eventId = crypto.randomUUID();
    const primaryId = crypto.randomUUID();
    const avecId = crypto.randomUUID();

    await db.insert(events).values({
      id: eventId,
      slug: `sheet-event-${crypto.randomUUID().slice(0, 8)}`,
      titleSv: "Årsfest",
      titleEn: "Annual Ball",
      contentSv: "",
      eventDateStart: new Date("2026-12-10T18:00:00.000Z"),
      eventDateEnd: new Date("2026-12-10T23:00:00.000Z"),
      signUpEnabled: true,
      avecAllowed: true,
      signUpMaxParticipants: 1,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(eventRegistrationFields).values({
      id: crypto.randomUUID(),
      eventId,
      name: "diet",
      labelSv: "Specialkost",
      labelEn: "Diet",
      fieldType: "text",
      required: false,
      choiceNumber: 1,
    });

    await db.insert(eventAttendees).values([
      {
        id: primaryId,
        eventId,
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
        anonymous: false,
        attendeeNr: 10,
        preferencesJson: JSON.stringify({ diet: "Vegan", legacyNote: true }),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: avecId,
        eventId,
        email: "charles@example.com",
        firstName: "Charles",
        lastName: "Babbage",
        anonymous: true,
        attendeeNr: 20,
        avecForId: primaryId,
        preferencesJson: JSON.stringify({ diet: "None" }),
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
    ]);

    const sheet = await getAdminEventAttendeeSheet(testEnv, eventId);
    expect(sheet).not.toBeNull();
    expect(sheet?.fields.map((f) => f.key)).toEqual(["diet", "legacyNote"]);
    expect(sheet?.attendees).toHaveLength(2);
    expect(sheet?.attendees[0]).toMatchObject({
      firstName: "Ada",
      isReserve: false,
      avecForName: null,
      preferences: { diet: "Vegan", legacyNote: true },
    });
    expect(sheet?.attendees[1]).toMatchObject({
      firstName: "Charles",
      anonymous: true,
      isReserve: true,
      avecForName: "Ada Lovelace",
    });

    // Child event scoping: child attendees live on the parent with originalEventId = childId
    const childEventId = crypto.randomUUID();
    const siblingChildEventId = crypto.randomUUID();
    await db.insert(events).values([
      {
        id: childEventId,
        slug: `sheet-child-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Årsfest (Gulisar)",
        contentSv: "",
        eventDateStart: new Date("2026-12-10T18:00:00.000Z"),
        eventDateEnd: new Date("2026-12-10T23:00:00.000Z"),
        parentEventId: eventId,
        signUpEnabled: true,
        avecAllowed: true,
        signUpMaxParticipants: 5,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: siblingChildEventId,
        slug: `sheet-sibling-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Årsfest (Alumner)",
        contentSv: "",
        eventDateStart: new Date("2026-12-10T18:00:00.000Z"),
        eventDateEnd: new Date("2026-12-10T23:00:00.000Z"),
        parentEventId: eventId,
        signUpEnabled: true,
        avecAllowed: false,
        signUpMaxParticipants: 5,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(eventAttendees).values([
      {
        id: crypto.randomUUID(),
        eventId,
        originalEventId: childEventId,
        email: "child-avec@example.com",
        firstName: "Grace",
        lastName: "Hopper",
        anonymous: false,
        attendeeNr: 30,
        avecForId: primaryId,
        preferencesJson: JSON.stringify({ diet: "Gluten-free" }),
        createdAt: new Date(now.getTime() + 2000),
        updatedAt: new Date(now.getTime() + 2000),
      },
      {
        id: crypto.randomUUID(),
        eventId,
        originalEventId: siblingChildEventId,
        email: "sibling@example.com",
        firstName: "Alan",
        lastName: "Turing",
        anonymous: false,
        attendeeNr: 40,
        preferencesJson: "{}",
        createdAt: new Date(now.getTime() + 3000),
        updatedAt: new Date(now.getTime() + 3000),
      },
    ]);

    const childSheet = await getAdminEventAttendeeSheet(testEnv, childEventId);
    expect(childSheet?.attendees.map((a) => a.firstName)).toEqual(["Grace"]);
    expect(childSheet?.attendees[0]?.avecForName).toBe("Ada Lovelace");
  });

  it("supports admin manual booking create/delete and global room closures filtering", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date("2026-12-01T10:00:00.000Z");
    const roomA = crypto.randomUUID();
    const roomB = crypto.randomUUID();
    await db.insert(bookableRooms).values([
      {
        id: roomA,
        slug: `room-a-${crypto.randomUUID().slice(0, 6)}`,
        nameSv: "Klubblokalen",
        isActive: true,
        createdAt: now,
      },
      {
        id: roomB,
        slug: `room-b-${crypto.randomUUID().slice(0, 6)}`,
        nameSv: "Bastun",
        isActive: true,
        createdAt: now,
      },
    ]);

    // Add closures across both rooms (one past, one upcoming)
    const pastStart = new Date("2026-11-10T08:00:00.000Z");
    const pastEnd = new Date("2026-11-10T12:00:00.000Z");
    const futureStart = new Date("2026-12-05T10:00:00.000Z");
    const futureEnd = new Date("2026-12-05T18:00:00.000Z");
    expect(
      await createRoomClosure(testEnv, {
        roomId: roomA,
        startsAt: pastStart,
        endsAt: pastEnd,
        description: "Cleaning",
      }),
    ).toEqual({ ok: true });
    expect(
      await createRoomClosure(testEnv, {
        roomId: roomB,
        startsAt: futureStart,
        endsAt: futureEnd,
        description: "Renovation",
      }),
    ).toEqual({ ok: true });

    const upcomingPage = await listRoomClosuresAdminPage(testEnv, { scope: "upcoming", now });
    expect(
      upcomingPage.items.some((c) => c.roomId === roomB && c.description === "Renovation"),
    ).toBe(true);
    expect(upcomingPage.items.some((c) => c.roomId === roomA && c.description === "Cleaning")).toBe(
      false,
    );

    const filteredByRoom = await listRoomClosuresAdminPage(testEnv, {
      roomId: roomA,
      query: "clean",
      now,
    });
    expect(filteredByRoom.items).toHaveLength(1);
    expect(filteredByRoom.items[0]?.roomName).toBe("Klubblokalen");

    // Past scope includes closures ending on or before `now`
    const pastPage = await listRoomClosuresAdminPage(testEnv, { scope: "past", now });
    expect(pastPage.items.some((c) => c.roomId === roomA && c.description === "Cleaning")).toBe(
      true,
    );
    expect(pastPage.items.some((c) => c.roomId === roomB && c.description === "Renovation")).toBe(
      false,
    );

    // Invalid time window rejected
    expect(
      await adminCreateRoomBooking(testEnv, {
        roomId: roomA,
        title: "Invalid window",
        bookerName: "Board",
        bookerEmail: "board@example.com",
        startsAt: new Date("2026-12-06T18:00:00.000Z"),
        endsAt: new Date("2026-12-06T16:00:00.000Z"),
        status: "confirmed",
      }),
    ).toEqual({ ok: false, code: "invalid_window" });

    // Cancelled booking is allowed even during a closure
    const cancelledDuringClosure = await adminCreateRoomBooking(testEnv, {
      roomId: roomB,
      title: "Historical cancelled",
      bookerName: "Board",
      bookerEmail: "board@example.com",
      startsAt: new Date("2026-12-05T12:00:00.000Z"),
      endsAt: new Date("2026-12-05T14:00:00.000Z"),
      status: "cancelled",
    });
    expect(cancelledDuringClosure.ok).toBe(true);

    // Admin booking blocked by closure
    const blockedByClosure = await adminCreateRoomBooking(testEnv, {
      roomId: roomB,
      title: "Blocked",
      bookerName: "Board",
      bookerEmail: "board@example.com",
      startsAt: new Date("2026-12-05T12:00:00.000Z"),
      endsAt: new Date("2026-12-05T14:00:00.000Z"),
      status: "confirmed",
    });
    expect(blockedByClosure).toEqual({ ok: false, code: "room_closed" });

    // Admin booking succeeds on open slot
    const created = await adminCreateRoomBooking(testEnv, {
      roomId: roomA,
      title: "Board meeting",
      bookerName: "Board",
      bookerEmail: "board@example.com",
      purpose: "Weekly meeting",
      startsAt: new Date("2026-12-06T16:00:00.000Z"),
      endsAt: new Date("2026-12-06T18:00:00.000Z"),
      status: "confirmed",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Overlapping confirmed booking rejected
    const overlap = await adminCreateRoomBooking(testEnv, {
      roomId: roomA,
      title: "Overlap",
      bookerName: "Other",
      bookerEmail: "other@example.com",
      startsAt: new Date("2026-12-06T17:00:00.000Z"),
      endsAt: new Date("2026-12-06T19:00:00.000Z"),
      status: "confirmed",
    });
    expect(overlap).toEqual({ ok: false, code: "overlap_conflict" });

    // Hard delete succeeds and removes row
    const deleted = await adminDeleteRoomBooking(testEnv, created.id);
    expect(deleted).toEqual({ ok: true });
    const remaining = await db
      .select({ id: roomBookings.id })
      .from(roomBookings)
      .where(eq(roomBookings.id, created.id));
    expect(remaining).toHaveLength(0);
    expect(await adminDeleteRoomBooking(testEnv, created.id)).toEqual({
      ok: false,
      code: "not_found",
    });
  });

  it("removes individual passkeys and TOTP devices independently with audit logging", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const staffId = crypto.randomUUID();
    const superuserId = crypto.randomUUID();
    const memberId = crypto.randomUUID();

    await db.insert(user).values([
      {
        id: staffId,
        name: "Staff",
        email: `staff-${staffId.slice(0, 6)}@example.com`,
        emailVerified: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: superuserId,
        name: "Super",
        email: `super-${superuserId.slice(0, 6)}@example.com`,
        emailVerified: true,
        isSuperuser: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: memberId,
        name: "Member",
        email: `member-${memberId.slice(0, 6)}@example.com`,
        emailVerified: true,
        twoFactorEnabled: true,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const pk1 = crypto.randomUUID();
    const pk2 = crypto.randomUUID();
    await db.insert(twoFactor).values({
      id: crypto.randomUUID(),
      userId: memberId,
      secret: "secret",
      backupCodes: "encrypted",
      verified: true,
    });
    await db.insert(passkey).values([
      {
        id: pk1,
        userId: memberId,
        name: "YubiKey",
        publicKey: "pub1",
        credentialID: `cred-${pk1}`,
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
        createdAt: now,
      },
      {
        id: pk2,
        userId: memberId,
        name: "Laptop",
        publicKey: "pub2",
        credentialID: `cred-${pk2}`,
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
        createdAt: now,
      },
    ]);

    // Non-superuser cannot remove superuser's devices (TOTP or passkey)
    await expect(removeMemberTotpAdmin(testEnv, staffId, superuserId)).rejects.toThrow(
      /superuser/i,
    );
    await expect(removeMemberPasskeyAdmin(testEnv, staffId, superuserId, pk1)).rejects.toThrow(
      /superuser/i,
    );

    // Cross-user passkey isolation: cannot remove member's passkey using another target userId
    expect(await removeMemberPasskeyAdmin(testEnv, superuserId, staffId, pk1)).toEqual({
      ok: false,
      code: "not_found",
    });

    // Removing single passkey preserves the other passkey and TOTP
    expect(await removeMemberPasskeyAdmin(testEnv, staffId, memberId, pk1)).toEqual({ ok: true });
    expect(await removeMemberPasskeyAdmin(testEnv, staffId, memberId, pk1)).toEqual({
      ok: false,
      code: "not_found",
    });

    const afterPkRemove = await getMemberTwoFactorSummaryAdmin(testEnv, memberId);
    expect(afterPkRemove.totpDevices).toHaveLength(1);
    expect(afterPkRemove.passkeys.map((p) => p.id)).toEqual([pk2]);

    // Removing TOTP preserves remaining passkey
    expect(await removeMemberTotpAdmin(testEnv, staffId, memberId)).toEqual({ ok: true });
    const afterTotpRemove = await getMemberTwoFactorSummaryAdmin(testEnv, memberId);
    expect(afterTotpRemove.totpDevices).toHaveLength(0);
    expect(afterTotpRemove.passkeys.map((p) => p.id)).toEqual([pk2]);

    const [updatedUser] = await db
      .select({ twoFactorEnabled: user.twoFactorEnabled })
      .from(user)
      .where(eq(user.id, memberId));
    expect(updatedUser?.twoFactorEnabled).toBe(false);

    const logs = await db
      .select({ action: adminAuditLog.action })
      .from(adminAuditLog)
      .where(eq(adminAuditLog.targetId, memberId));
    expect(logs.map((l) => l.action)).toEqual(
      expect.arrayContaining(["member.passkey.remove", "member.2fa.remove_totp"]),
    );
  });

  it("allows admin receipt add/delete on unsigned expense claims and blocks signed/paid claims", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const actorId = crypto.randomUUID();
    const unsignedClaimId = crypto.randomUUID();
    const signedClaimId = crypto.randomUUID();
    const paidClaimId = crypto.randomUUID();

    await db.insert(user).values({
      id: actorId,
      name: "Treasurer",
      email: `treasurer-${actorId.slice(0, 6)}@example.com`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(expenseClaims).values([
      {
        id: unsignedClaimId,
        recipientName: "Ada",
        description: "Coffee",
        amountCents: 1500,
        paymentMethod: "cash",
        bankAccount: "",
        status: "pending",
        decisionNote: "",
        createdAt: now,
      },
      {
        id: signedClaimId,
        recipientName: "Ada",
        description: "Signed claim",
        amountCents: 2000,
        paymentMethod: "cash",
        bankAccount: "",
        status: "approved",
        decisionNote: "",
        treasurerSignatureDate: now,
        signedById: actorId,
        createdAt: now,
      },
      {
        id: paidClaimId,
        recipientName: "Ada",
        description: "Paid claim",
        amountCents: 2500,
        paymentMethod: "cash",
        bankAccount: "",
        status: "approved",
        decisionNote: "",
        treasurerSignatureDate: now,
        signedById: actorId,
        paidAt: now,
        createdAt: now,
      },
    ]);

    const key1 = `expenses/receipts/${crypto.randomUUID()}.pdf`;
    const key2 = `expenses/receipts/${crypto.randomUUID()}.jpg`;
    const signedReceiptId = crypto.randomUUID();
    const paidReceiptId = crypto.randomUUID();
    await db.insert(expenseReceipts).values([
      {
        id: signedReceiptId,
        claimId: signedClaimId,
        storageKey: `expenses/receipts/${crypto.randomUUID()}.pdf`,
        sizeBytes: 1024,
        createdAt: now,
      },
      {
        id: paidReceiptId,
        claimId: paidClaimId,
        storageKey: `expenses/receipts/${crypto.randomUUID()}.pdf`,
        sizeBytes: 1024,
        createdAt: now,
      },
    ]);

    // Reject invalid storage key prefix
    expect(
      await adminAddExpenseReceipts(testEnv, unsignedClaimId, actorId, [
        { storageKey: "gallery/hack.jpg", sizeBytes: 500 },
      ]),
    ).toEqual({ ok: false, code: "invalid_receipt_key" });

    // Attach 2 receipts on unsigned claim
    const added = await adminAddExpenseReceipts(testEnv, unsignedClaimId, actorId, [
      { storageKey: key1, sizeBytes: 2048 },
      { storageKey: key2, sizeBytes: 4096 },
    ]);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.addedIds).toHaveLength(2);

    // Reject duplicate storage key
    expect(
      await adminAddExpenseReceipts(testEnv, unsignedClaimId, actorId, [
        { storageKey: key1, sizeBytes: 2048 },
      ]),
    ).toEqual({ ok: false, code: "duplicate_receipt_key" });

    // Delete one receipt on unsigned claim
    const removed = await adminDeleteExpenseReceipt(
      testEnv,
      unsignedClaimId,
      added.addedIds[0] ?? "",
      actorId,
    );
    expect(removed).toEqual({ ok: true });
    const left = await db
      .select({ id: expenseReceipts.id })
      .from(expenseReceipts)
      .where(eq(expenseReceipts.claimId, unsignedClaimId));
    expect(left.map((r) => r.id)).toEqual([added.addedIds[1]]);

    // Block add/delete on signed and paid claims
    expect(
      await adminAddExpenseReceipts(testEnv, signedClaimId, actorId, [
        { storageKey: `expenses/receipts/${crypto.randomUUID()}.pdf`, sizeBytes: 1000 },
      ]),
    ).toEqual({ ok: false, code: "signed_claim_locked" });
    expect(
      await adminDeleteExpenseReceipt(testEnv, signedClaimId, signedReceiptId, actorId),
    ).toEqual({ ok: false, code: "signed_claim_locked" });
    expect(
      await adminAddExpenseReceipts(testEnv, paidClaimId, actorId, [
        { storageKey: `expenses/receipts/${crypto.randomUUID()}.pdf`, sizeBytes: 1000 },
      ]),
    ).toEqual({ ok: false, code: "paid_claim_locked" });
    expect(await adminDeleteExpenseReceipt(testEnv, paidClaimId, paidReceiptId, actorId)).toEqual({
      ok: false,
      code: "paid_claim_locked",
    });

    // Reject exceeding MAX_RECEIPTS_PER_CLAIM (10 total; claim currently has 1)
    const tooMany = Array.from({ length: 10 }, () => ({
      storageKey: `expenses/receipts/${crypto.randomUUID()}.pdf`,
      sizeBytes: 512,
    }));
    expect(await adminAddExpenseReceipts(testEnv, unsignedClaimId, actorId, tooMany)).toEqual({
      ok: false,
      code: "too_many_receipts",
    });

    // Audit log written for unsigned claim add/delete, and NOT written for locked claims
    const unsignedLogs = await db
      .select({ action: adminAuditLog.action })
      .from(adminAuditLog)
      .where(eq(adminAuditLog.targetId, unsignedClaimId));
    expect(unsignedLogs.map((l) => l.action)).toEqual(
      expect.arrayContaining(["expenses.receipt.added", "expenses.receipt.deleted"]),
    );
    const lockedLogs = await db
      .select({ action: adminAuditLog.action })
      .from(adminAuditLog)
      .where(eq(adminAuditLog.targetId, signedClaimId));
    expect(lockedLogs).toHaveLength(0);
  });
});
