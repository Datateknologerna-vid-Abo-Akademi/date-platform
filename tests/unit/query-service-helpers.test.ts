import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import {
  AGENT_TOKEN_LAST_USED_THROTTLE_MS,
  shouldTouchAgentTokenLastUsed,
} from "@/features/agentaccess/service";
import {
  type AttendanceTimelineRow,
  attendanceListingWindow,
  deriveAttendanceSnapshotFromChanges,
  selectRecentAttendanceChanges,
} from "@/features/attendance/service";
import { isAttendanceEventListed } from "@/features/attendance/validation";
import {
  buildMemberActivationEmail,
  classifyMemberUniqueConstraintError,
  needsSingleMemberSuperuserGuard,
} from "@/features/members/service";
import { filterPreloadedNavigationForVisitor } from "@/features/pages/service";
import type { PlatformEnv } from "@/platform/env";

describe("Query service helper regressions", () => {
  const baseMs = Date.UTC(2026, 11, 17, 12, 0, 0);
  const at = (offsetMs: number) => new Date(baseMs + offsetMs);

  it("derives the attendance snapshot and bounded changes from one history read", () => {
    const rows: AttendanceTimelineRow[] = [
      {
        id: "c5",
        changeType: 1,
        timestamp: at(5000),
        userId: "u1",
        userName: "Ada",
        nonMemberId: null,
        nonMemberName: null,
      },
      {
        id: "c4",
        changeType: 0,
        timestamp: at(4000),
        userId: "u1",
        userName: "Ada",
        nonMemberId: null,
        nonMemberName: null,
      },
      {
        id: "c6",
        changeType: 1,
        timestamp: at(3500),
        userId: "u3",
        userName: "Bo",
        nonMemberId: null,
        nonMemberName: null,
      },
      {
        id: "c3",
        changeType: 0,
        timestamp: at(3000),
        userId: null,
        userName: null,
        nonMemberId: "g1",
        nonMemberName: "Guest One",
      },
      {
        id: "c2",
        changeType: 1,
        timestamp: at(2000),
        userId: null,
        userName: null,
        nonMemberId: "g1",
        nonMemberName: "Guest One",
      },
      {
        id: "c1",
        changeType: 0,
        timestamp: at(1000),
        userId: "u2",
        userName: null,
        nonMemberId: null,
        nonMemberName: null,
      },
      {
        id: "c7",
        changeType: 0,
        timestamp: at(500),
        userId: "u3",
        userName: "Bo",
        nonMemberId: null,
        nonMemberName: null,
      },
    ];

    const cutOffSnapshot = deriveAttendanceSnapshotFromChanges(rows, at(4500));
    expect(cutOffSnapshot.map((entry) => [entry.key, entry.name, entry.type])).toEqual([
      ["user-u1", "Ada", "ENTER"],
      ["user-u3", "Bo", "LEAVE"],
      ["non-member-g1", "Guest One", "ENTER"],
      ["user-u2", "u2", "ENTER"],
    ]);
    expect(cutOffSnapshot.filter((entry) => entry.present).map((entry) => entry.key)).toEqual([
      "user-u1",
      "non-member-g1",
      "user-u2",
    ]);

    const fullSnapshot = deriveAttendanceSnapshotFromChanges(rows);
    expect(fullSnapshot.find((entry) => entry.key === "user-u1")?.present).toBe(false);

    const recent = selectRecentAttendanceChanges(rows, 3);
    expect(recent.map((row) => row.id)).toEqual(["c5", "c4", "c6"]);

    const sampleRow: AttendanceTimelineRow = {
      id: "sample",
      changeType: 0,
      timestamp: at(0),
      userId: "u1",
      userName: "Ada",
      nonMemberId: null,
      nonMemberName: null,
    };
    const oversized: AttendanceTimelineRow[] = Array.from({ length: 150 }, (_, index) => ({
      ...sampleRow,
      id: `row-${150 - index}`,
    }));
    const bounded = selectRecentAttendanceChanges(oversized);
    expect(bounded).toHaveLength(100);
    expect(bounded[0]?.id).toBe("row-150");
    expect(bounded[99]?.id).toBe("row-51");
  });

  it("matches the attendance listing SQL bounds to the shared listing predicate", () => {
    const now = new Date("2026-12-17T12:00:00.000Z");
    const { cutoff } = attendanceListingWindow(now);
    expect(cutoff.toISOString()).toBe("2026-12-16T12:00:00.000Z");
    expect(isAttendanceEventListed({ startAt: cutoff, endAt: null }, now)).toBe(false);
    expect(
      isAttendanceEventListed({ startAt: new Date(cutoff.getTime() + 1), endAt: null }, now),
    ).toBe(true);
    expect(isAttendanceEventListed({ startAt: new Date(0), endAt: now }, now)).toBe(true);
    expect(
      isAttendanceEventListed({ startAt: new Date(0), endAt: new Date(now.getTime() - 1) }, now),
    ).toBe(false);
  });

  it("throttles bearer token last_used_at writes to the five minute window", () => {
    const now = new Date("2026-12-17T12:00:00.000Z");
    expect(AGENT_TOKEN_LAST_USED_THROTTLE_MS).toBe(5 * 60_000);
    expect(shouldTouchAgentTokenLastUsed(null, now)).toBe(true);
    expect(shouldTouchAgentTokenLastUsed(undefined, now)).toBe(true);
    expect(shouldTouchAgentTokenLastUsed(new Date(now.getTime() - 5 * 60_000), now)).toBe(false);
    expect(shouldTouchAgentTokenLastUsed(new Date(now.getTime() - 5 * 60_000 - 1), now)).toBe(true);
    expect(shouldTouchAgentTokenLastUsed(new Date(now.getTime() - 60_000), now)).toBe(false);
  });

  it("builds one shared member activation email body and subject", () => {
    expect(
      buildMemberActivationEmail(
        { shortName: "DaTe", siteUrl: "https://datateknologerna.org/", defaultLocale: "sv" },
        { email: "member@example.org", name: "Ada Lovelace" },
      ),
    ).toEqual({
      type: "email.send",
      to: "member@example.org",
      subject: "[DaTe] Ditt medlemskonto är aktiverat",
      textBody:
        "Hej Ada Lovelace,\n\nDitt medlemskonto har aktiverats. Du kan logga in här:\n\nhttps://datateknologerna.org/login\n",
      locale: "sv",
    });
  });

  it("classifies member email and username unique races into duplicate codes", () => {
    expect(
      classifyMemberUniqueConstraintError(
        new Error("D1_ERROR: UNIQUE constraint failed: user.email"),
      ),
    ).toBe("duplicate_email");
    expect(
      classifyMemberUniqueConstraintError(
        new Error("Failed query", {
          cause: new Error("UNIQUE constraint failed: user.username"),
        }),
      ),
    ).toBe("duplicate_username");
    expect(
      classifyMemberUniqueConstraintError(new Error("UNIQUE constraint failed: user_email_unique")),
    ).toBe("duplicate_email");
    expect(classifyMemberUniqueConstraintError(new Error("SQLITE_BUSY"))).toBeNull();
  });

  it("requires the single-member superuser guard unless the row stays an active superuser", () => {
    expect(needsSingleMemberSuperuserGuard({ isActive: true, isSuperuser: true })).toBe(false);
    expect(needsSingleMemberSuperuserGuard({ isActive: true, isSuperuser: false })).toBe(true);
    expect(needsSingleMemberSuperuserGuard({ isActive: false, isSuperuser: true })).toBe(true);
    expect(needsSingleMemberSuperuserGuard({ isActive: false, isSuperuser: false })).toBe(true);
  });

  it("filters preloaded navigation items for visitors without refetching them", () => {
    const items = [
      {
        id: "nav_news",
        legacyId: null,
        parentKey: null,
        labelSv: "Nyheter",
        labelEn: null,
        labelFi: null,
        href: "/news",
        sortOrder: 1,
        membersOnly: false,
      },
      {
        id: "nav_members",
        legacyId: null,
        parentKey: null,
        labelSv: "Medlemmar",
        labelEn: null,
        labelFi: null,
        href: "/members",
        sortOrder: 2,
        membersOnly: true,
      },
      {
        id: "nav_group",
        legacyId: null,
        parentKey: null,
        labelSv: "Grupp",
        labelEn: null,
        labelFi: null,
        href: "/info",
        sortOrder: 3,
        membersOnly: true,
      },
      {
        id: "nav_child",
        legacyId: null,
        parentKey: "nav_group",
        labelSv: "Barn",
        labelEn: null,
        labelFi: null,
        href: "/info/child",
        sortOrder: 1,
        membersOnly: false,
      },
    ];
    const env = { ASSOCIATION_ID: "date" } as Pick<PlatformEnv, "ASSOCIATION_ID">;
    expect(filterPreloadedNavigationForVisitor(env, items, false).map((item) => item.id)).toEqual([
      "nav_news",
    ]);
    expect(filterPreloadedNavigationForVisitor(env, items, true).map((item) => item.id)).toEqual([
      "nav_news",
      "nav_members",
      "nav_group",
      "nav_child",
    ]);
  });
});
