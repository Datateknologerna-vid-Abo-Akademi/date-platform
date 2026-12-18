import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { handleAgentAccessRootRequest } from "@/api/routes/agentaccess";
import {
  createOauthClientAdmin,
  exchangeOauthAuthorizationCode,
  exchangeOauthRefreshToken,
  issueOauthAuthorizationCode,
  mintPersonalAccessToken,
  revokePersonalAccessToken,
} from "@/features/agentaccess/service";
import { attendanceEvents } from "@/features/attendance/schema";
import { addManualAttendanceChangeAdmin } from "@/features/attendance/service";
import { eventInvoices } from "@/features/billing/schema";
import { ctfEvents, ctfFlags, ctfGuesses } from "@/features/ctf/schema";
import { listCtfGuessesAdminPage } from "@/features/ctf/service";
import { eventAttendees, events } from "@/features/events/schema";
import {
  deleteAdminEvent,
  getPublishedEventBySlug,
  listPublishedEvents,
  verifyEventPasscode,
} from "@/features/events/service";
import { listPublishedNewsByAuthor, upsertStaticPage } from "@/features/pages/service";
import { twoFactor, user, verification } from "@/platform/auth/schema";
import { loadActorByUserId } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { type AuthActor, canAccessAdmin } from "@/platform/permissions";
import {
  memberPermissions,
  staffGroupMembers,
  staffGroupPermissions,
  staffGroups,
} from "@/platform/permissions/schema";
import {
  assertActorDominatesTargetMember,
  PermissionGuardError,
  removeMemberFromGroup,
  setMemberGroups,
  syncPermissionCatalogue,
} from "@/platform/permissions/service";
import { sha256Base64Url } from "@/platform/security/encoding";
import { consumeVerifiedUpload, recordVerifiedUpload } from "@/platform/storage/uploads";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();

describe("Security hardening Workers runtime regressions", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    await syncPermissionCatalogue(testEnv);
    const db = createDb(testEnv.DB);

    await db.insert(user).values([
      {
        id: "sec_low_member_admin",
        name: "Low Member Admin",
        email: "low-admin@example.invalid",
        username: "sec_low_admin",
        isActive: true,
        isSuperuser: false,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "sec_ombudsman",
        name: "Ombudsman Officer",
        email: "ombudsman@example.invalid",
        username: "sec_ombudsman",
        isActive: true,
        isSuperuser: false,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "sec_super",
        name: "Superuser",
        email: "sec-super@example.invalid",
        username: "sec_super",
        isActive: true,
        isSuperuser: true,
        twoFactorEnabled: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "sec_page_adder",
        name: "Page Adder",
        email: "page-adder@example.invalid",
        username: "sec_page_adder",
        isActive: true,
        isSuperuser: false,
        twoFactorEnabled: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    ]);

    await db.insert(staffGroups).values({
      id: "sec_grp_ombudsman",
      name: "Ombudsman Group",
      description: "Handles harassment reports",
      isSystem: false,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });
    await db.insert(staffGroupPermissions).values({
      groupId: "sec_grp_ombudsman",
      permissionKey: "harassment.report.view",
    });
    await db.insert(staffGroupMembers).values({
      userId: "sec_ombudsman",
      groupId: "sec_grp_ombudsman",
      assignedAt: new Date(now),
    });
    await db.insert(memberPermissions).values([
      {
        userId: "sec_low_member_admin",
        permissionKey: "members.member.change",
        grantedAt: new Date(now),
      },
      {
        userId: "sec_low_member_admin",
        permissionKey: "members.member.manage_groups",
        grantedAt: new Date(now),
      },
      {
        userId: "sec_page_adder",
        permissionKey: "pages.page.add",
        grantedAt: new Date(now),
      },
    ]);
    await db.insert(twoFactor).values({
      id: "sec_tf_super",
      secret: "enc-secret",
      backupCodes: "[]",
      verified: true,
      userId: "sec_super",
    });
  });

  it("blocks non-superuser member admins from modifying or stripping groups of higher-privileged staff (H1, M2)", async () => {
    const lowActorLoaded = await loadActorByUserId(testEnv, "sec_low_member_admin");
    expect(lowActorLoaded).not.toBeNull();
    if (!lowActorLoaded) return;
    const lowActor: AuthActor = lowActorLoaded.actor;

    await expect(
      assertActorDominatesTargetMember(testEnv, lowActor, "sec_ombudsman"),
    ).rejects.toBeInstanceOf(PermissionGuardError);

    await expect(
      removeMemberFromGroup(testEnv, lowActor, "sec_ombudsman", "sec_grp_ombudsman"),
    ).rejects.toBeInstanceOf(PermissionGuardError);
  });

  it("tracks session AMR accurately and enforces configurable strict session MFA (H2)", async () => {
    const db = createDb(testEnv.DB);
    await db.insert(verification).values([
      {
        id: "session_amr:sess_oauth_unchallenged",
        identifier: "session_amr:sec_super",
        value: JSON.stringify({ authMethod: "oauth", mfaVerified: false }),
        expiresAt: new Date(now + 3600_000),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "session_amr:sess_passkey_ok",
        identifier: "session_amr:sec_super",
        value: JSON.stringify({ authMethod: "passkey", mfaVerified: true }),
        expiresAt: new Date(now + 3600_000),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    ]);

    const oauthActor = await loadActorByUserId(testEnv, "sec_super", {
      sessionId: "sess_oauth_unchallenged",
    });
    expect(oauthActor?.actor.twoFactorVerified).toBe(false);

    const assoc = ASSOCIATIONS.date;
    const prevReq = assoc.requireStaffMfa;
    const prevStrict = assoc.requireStaffMfaVerifiedSession;
    try {
      assoc.requireStaffMfa = true;
      assoc.requireStaffMfaVerifiedSession = true;

      const blocked = await loadActorByUserId(testEnv, "sec_super", {
        sessionId: "sess_oauth_unchallenged",
      });
      expect(blocked?.actor.staffMfaSatisfied).toBe(false);
      expect(canAccessAdmin(blocked?.actor ?? null)).toBe(false);

      const allowed = await loadActorByUserId(testEnv, "sec_super", {
        sessionId: "sess_passkey_ok",
      });
      expect(allowed?.actor.staffMfaSatisfied).toBe(true);
      expect(canAccessAdmin(allowed?.actor ?? null)).toBe(true);
    } finally {
      assoc.requireStaffMfa = prevReq;
      assoc.requireStaffMfaVerifiedSession = prevStrict;
    }
  });

  it("revokes OAuth refresh tokens when user revokes their OAuth access token (H3)", async () => {
    const clientRes = await createOauthClientAdmin(testEnv, {
      clientId: "sec-h3-client",
      name: "H3 Client",
      redirectUris: ["http://127.0.0.1:8799/cb"],
      allowedScopes: ["read:events"],
      isPublic: true,
    });
    expect(clientRes.ok).toBe(true);

    const verifier = "sec-h3-pkce-verifier-with-sufficient-entropy-0123456789abcdef";
    const challenge = await sha256Base64Url(verifier);
    const codeRes = await issueOauthAuthorizationCode(testEnv, {
      userId: "sec_super",
      clientId: "sec-h3-client",
      redirectUri: "http://127.0.0.1:8799/cb",
      scopes: ["read:events"],
      codeChallenge: challenge,
    });
    expect(codeRes.ok).toBe(true);
    if (!codeRes.ok) return;

    const exchanged = await exchangeOauthAuthorizationCode(testEnv, {
      code: codeRes.code,
      clientId: "sec-h3-client",
      redirectUri: "http://127.0.0.1:8799/cb",
      codeVerifier: verifier,
    });
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok) return;

    const db = createDb(testEnv.DB);
    const tokenRows = await db.query.agentAccessTokens.findMany({
      where: (t, { eq }) => eq(t.clientId, "sec-h3-client"),
    });
    const tokenId = tokenRows[0]?.id;
    expect(tokenId).toBeTruthy();
    if (!tokenId) return;

    const revoked = await revokePersonalAccessToken(testEnv, tokenId, "sec_super");
    expect(revoked).toBe(true);

    const refreshed = await exchangeOauthRefreshToken(testEnv, {
      refreshToken: exchanged.refreshToken,
      clientId: "sec-h3-client",
    });
    expect(refreshed).toEqual({ ok: false, error: "invalid_grant" });
  });

  it("enforces single-use owner-bound verified upload markers (H4)", async () => {
    await recordVerifiedUpload(testEnv, {
      userId: "sec_super",
      scope: "expenses",
      storageKey: "expenses/receipts/2026/r1.pdf",
      contentType: "application/pdf",
      sizeBytes: 2048,
    });

    expect(
      await consumeVerifiedUpload(testEnv, {
        scope: "expenses",
        storageKey: "expenses/receipts/2026/r1.pdf",
        expectedUserId: "sec_ombudsman",
      }),
    ).toEqual({ ok: false, code: "owner_mismatch" });

    expect(
      await consumeVerifiedUpload(testEnv, {
        scope: "expenses",
        storageKey: "expenses/receipts/2026/r1.pdf",
        expectedUserId: "sec_super",
      }),
    ).toMatchObject({ ok: true });

    expect(
      await consumeVerifiedUpload(testEnv, {
        scope: "expenses",
        storageKey: "expenses/receipts/2026/r1.pdf",
        expectedUserId: "sec_super",
      }),
    ).toEqual({ ok: false, code: "not_finalized" });
  });

  it("prevents MCP staticpages_staticpage_create from overwriting existing pages (M3)", async () => {
    await upsertStaticPage(testEnv, {
      slug: "sec-existing-page",
      titleSv: "Original Private",
      bodySv: "<p>Secret members-only body</p>",
      membersOnly: true,
      published: true,
    });
    const minted = await mintPersonalAccessToken(testEnv, {
      userId: "sec_page_adder",
      name: "Page Adder Token",
      scopes: ["write:staticpages"],
    });
    expect(minted.ok).toBe(true);
    if (!minted.ok) return;

    const res = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${minted.rawToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "staticpages_staticpage_create",
            arguments: {
              slug: "sec-existing-page",
              title_sv: "Hijacked",
              body_sv: "<p>Public</p>",
              members_only: false,
            },
          },
        }),
      }),
      testEnv,
    );
    expect(res?.status).toBe(200);
    const body = (await res?.json()) as { result?: { isError?: boolean } };
    expect(body.result?.isError).toBe(true);
  });

  it("hides excerpts and redirectLink on members-only events and blocks invoice deletion without billing permission (M7, M9)", async () => {
    const db = createDb(testEnv.DB);
    const futureStart = new Date(now + 7 * 24 * 60 * 60 * 1000);
    await db.insert(events).values({
      id: "sec_ev_members",
      slug: "sec-members-only-event",
      titleSv: "Members Gala",
      contentSv: "<p>Confidential internal meeting details and venue code.</p>",
      eventDateStart: futureStart,
      eventDateEnd: new Date(futureStart.getTime() + 3600_000),
      signUpEnabled: true,
      signUpMembersOnly: true,
      publishedAt: new Date(now - 60_000),
      redirectLink: "https://tickets.example/secret-link",
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });

    const listed = await listPublishedEvents(testEnv);
    const found = listed.find((e) => e.slug === "sec-members-only-event");
    expect(found).toBeDefined();
    expect(found?.excerptSv).toBe("");
    expect(found?.redirectLink).toBeNull();

    await db.insert(eventAttendees).values({
      id: "sec_att_1",
      eventId: "sec_ev_members",
      firstName: "Test",
      lastName: "Attendee",
      email: "test@example.invalid",
      attendeeNr: 10,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });

    await db.insert(eventInvoices).values({
      id: "sec_inv_1",
      eventId: "sec_ev_members",
      attendeeId: "sec_att_1",
      invoiceNumber: "INV-SEC-001",
      referenceNumber: "1234561",
      amountCents: 1500,
      invoiceDate: new Date(now),
      dueDate: new Date(now + 14 * 24 * 60 * 60 * 1000),
      createdAt: new Date(now),
    });

    expect(
      await deleteAdminEvent(testEnv, "sec_ev_members", "sec_low_member_admin", {
        allowDeleteInvoices: false,
      }),
    ).toEqual({ ok: false, code: "has_invoice" });
  });

  it("blocks MCP members_member_deactivate from targeting higher-privileged non-superuser staff (H-2)", async () => {
    const db = createDb(testEnv.DB);
    await db
      .insert(memberPermissions)
      .values({
        userId: "sec_low_member_admin",
        permissionKey: "members.member.view",
        grantedAt: new Date(now),
      })
      .onConflictDoNothing();
    const minted = await mintPersonalAccessToken(testEnv, {
      userId: "sec_low_member_admin",
      name: "Low Member Admin Token",
      scopes: ["read:members", "write:members"],
    });
    expect(minted.ok).toBe(true);
    if (!minted.ok) return;

    const listRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${minted.rawToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: { name: "members_member_list", arguments: { limit: 50 } },
        }),
      }),
      testEnv,
    );
    expect(listRes?.status).toBe(200);
    const listBody = (await listRes?.json()) as {
      result?: { structuredContent?: { items?: Array<{ handle: string }> } };
    };
    const { agentHandleMappings } = await import("@/features/agentaccess/schema");
    const { eq, and } = await import("drizzle-orm");
    const mappings = await db
      .select({ handle: agentHandleMappings.handle, targetId: agentHandleMappings.targetId })
      .from(agentHandleMappings)
      .where(
        and(
          eq(agentHandleMappings.tokenId, minted.tokenId),
          eq(agentHandleMappings.targetId, "sec_ombudsman"),
        ),
      );
    const ombudsmanHandle = mappings[0]?.handle;
    expect(ombudsmanHandle).toBeTruthy();
    expect(listBody.result?.structuredContent?.items?.length).toBeGreaterThan(0);

    const deactivateRes = await handleAgentAccessRootRequest(
      new Request("https://datateknologerna.org/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${minted.rawToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: {
            name: "members_member_deactivate",
            arguments: { handle: ombudsmanHandle },
          },
        }),
      }),
      testEnv,
    );
    expect(deactivateRes?.status).toBe(200);
    const deactivateBody = (await deactivateRes?.json()) as {
      result?: { isError?: boolean; structuredContent?: { error?: { code?: string } } };
    };
    expect(deactivateBody.result?.isError).toBe(true);
    expect(deactivateBody.result?.structuredContent?.error?.code).toBe("denied");
  });

  it("blocks blind LIKE extraction of solved CTF flags when includeCorrectGuesses is false (M-2)", async () => {
    const db = createDb(testEnv.DB);
    await db.insert(ctfEvents).values({
      id: "sec_ctf_1",
      slug: "sec-ctf-oracle",
      titleSv: "Sec CTF",
      contentSv: "",
      startDate: new Date(now - 60_000),
      endDate: new Date(now + 60_000),
      publishedAt: new Date(now - 60_000),
      createdAt: new Date(now),
    });
    await db.insert(ctfFlags).values({
      id: "sec_flag_1",
      ctfId: "sec_ctf_1",
      slug: "flag-one",
      title: "Challenge One",
      flagValue: "DATE{TOP_SECRET_FLAG}",
      clues: "",
      solution: "",
    });
    await db.insert(ctfGuesses).values({
      id: "sec_guess_1",
      ctfId: "sec_ctf_1",
      flagId: "sec_flag_1",
      userId: "sec_ombudsman",
      guess: "DATE{TOP_SECRET_FLAG}",
      correct: true,
      createdAt: new Date(now),
    });

    const restricted = await listCtfGuessesAdminPage(testEnv, "sec_ctf_1", {
      query: "TOP_SECRET",
      correct: "yes",
      includeCorrectGuesses: false,
    });
    expect(restricted.totalCount).toBe(0);
    expect(restricted.items).toHaveLength(0);

    const privileged = await listCtfGuessesAdminPage(testEnv, "sec_ctf_1", {
      query: "TOP_SECRET",
      correct: "yes",
      includeCorrectGuesses: true,
    });
    expect(privileged.totalCount).toBe(1);
  });

  it("excludes restricted child-event attendees from public parent events and enforces auth before passcode (M-4, L-5)", async () => {
    const db = createDb(testEnv.DB);
    const futureStart = new Date(now + 5 * 24 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 3600_000);
    await db.insert(events).values([
      {
        id: "sec_ev_parent",
        slug: "sec-parent-event",
        titleSv: "Public Parent",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        signUpEnabled: true,
        signUpMembersOnly: false,
        publishedAt: new Date(now - 60_000),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "sec_ev_child_secret",
        slug: "sec-child-secret",
        titleSv: "Secret Child",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        signUpEnabled: true,
        signUpMembersOnly: true,
        passcode: "secret123",
        parentEventId: "sec_ev_parent",
        publishedAt: new Date(now - 60_000),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "sec_ev_child_public",
        slug: "sec-child-public",
        titleSv: "Public Child",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        signUpEnabled: true,
        signUpMembersOnly: false,
        parentEventId: "sec_ev_parent",
        publishedAt: new Date(now - 60_000),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    ]);

    await db.insert(eventAttendees).values([
      {
        id: "sec_att_child_secret",
        eventId: "sec_ev_parent",
        originalEventId: "sec_ev_child_secret",
        firstName: "Secret",
        lastName: "Person",
        email: "secret-child@example.invalid",
        attendeeNr: 10,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "sec_att_child_public",
        eventId: "sec_ev_parent",
        originalEventId: "sec_ev_child_public",
        firstName: "Public",
        lastName: "Person",
        email: "public-child@example.invalid",
        attendeeNr: 20,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    ]);

    const detail = await getPublishedEventBySlug(testEnv, "sec-parent-event", {
      isAuthenticated: false,
    });
    expect(detail?.status).toBe("ok");
    if (detail?.status === "ok") {
      expect(detail.attendees.map((a) => a.displayName)).toEqual(["Public Person"]);
    }

    const unauthPasscode = await verifyEventPasscode(
      testEnv,
      "sec-child-secret",
      "secret123",
      "ip:1.2.3.4",
      new Date(now),
      { isAuthenticated: false },
    );
    expect(unauthPasscode).toEqual({ ok: false, code: "auth_required" });
  });

  it("does not disclose member real names on /news/author when the user has zero published posts (M-6)", async () => {
    const result = await listPublishedNewsByAuthor(testEnv, "sec_ombudsman");
    expect(result.totalCount).toBe(0);
    expect(result.author).toEqual({
      username: "sec_ombudsman",
      name: "sec_ombudsman",
    });
  });

  it("prevents lifetime-scoped admins from removing their own narrowing-scope group (L-1)", async () => {
    const db = createDb(testEnv.DB);
    await db.insert(staffGroups).values({
      id: "sec_grp_lifetime",
      name: "Sec Lifetime Scope",
      description: "Adds manage_lifetime narrowing scope",
      isSystem: false,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });
    await db.insert(staffGroupPermissions).values([
      { groupId: "sec_grp_lifetime", permissionKey: "members.member.manage_lifetime" },
      { groupId: "sec_grp_lifetime", permissionKey: "members.member.manage_groups" },
    ]);
    await db.insert(staffGroupMembers).values({
      userId: "sec_low_member_admin",
      groupId: "sec_grp_lifetime",
      assignedBy: "sec_super",
      assignedAt: new Date(now),
    });

    const loaded = await loadActorByUserId(testEnv, "sec_low_member_admin");
    expect(loaded?.actor).toBeTruthy();
    if (!loaded) return;

    await expect(
      removeMemberFromGroup(testEnv, loaded.actor, "sec_low_member_admin", "sec_grp_lifetime"),
    ).rejects.toBeInstanceOf(PermissionGuardError);

    await expect(
      setMemberGroups(testEnv, loaded.actor, "sec_low_member_admin", []),
    ).rejects.toBeInstanceOf(PermissionGuardError);
  });

  it("disables member email lookup in manual attendance entry without members.member.view (L-2)", async () => {
    const db = createDb(testEnv.DB);
    await db.insert(attendanceEvents).values({
      id: "sec_att_ev_1",
      slug: "sec-att-meeting",
      title: "Sec Meeting",
      startAt: new Date(now - 60_000),
      endAt: new Date(now + 3600_000),
      codeSecret: "JBSWY3DPEHPK3PXP",
      codeValiditySeconds: 30,
      allowNonMembers: true,
      createdAt: new Date(now),
    });

    expect(
      await addManualAttendanceChangeAdmin(testEnv, {
        eventId: "sec_att_ev_1",
        type: "ENTER",
        memberIdentifier: "ombudsman@example.invalid",
        allowEmailLookup: false,
      }),
    ).toEqual({ ok: false, code: "member_not_found" });

    const byUsername = await addManualAttendanceChangeAdmin(testEnv, {
      eventId: "sec_att_ev_1",
      type: "ENTER",
      memberIdentifier: "sec_ombudsman",
      allowEmailLookup: false,
    });
    expect(byUsername.ok).toBe(true);
  });
});
