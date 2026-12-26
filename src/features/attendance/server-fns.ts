import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminAnyHandler, adminHandler } from "@/platform/auth/admin-server-fn";
import { ForbiddenError, requirePermission } from "@/platform/auth/session";
import { AdminIdSchema, AdminListPageSchema } from "@/platform/database/pagination";
import { getAssociationConfig, getEnv, getRequestWaitUntil } from "@/platform/env";
import { hasPermission } from "@/platform/permissions";
import {
  addManualAttendanceChangeAdmin,
  correctAttendanceChange,
  createAttendanceEventAdmin,
  deleteAttendanceChange,
  deleteAttendanceEventAdmin,
  deleteAttendanceNonMemberAdmin,
  generateAttendancePollsReportCsv,
  generateAttendanceReportCsv,
  getAttendanceCurrentCodeForStaff,
  getAttendanceDetailForRequest,
  getAttendanceEventAdmin,
  getAttendanceEventBySlug,
  getAttendanceMeetingReportAdmin,
  getAttendanceOverviewForStaff,
  hasAttendancePollLink,
  linkAttendancePollAdmin,
  listAttendanceEventsAdmin,
  listAttendanceEventsAdminPage,
  listAttendanceNonMembersAdminPage,
  listAttendancePollLinksAdminPage,
  listAvailableAttendancePollsAdmin,
  listListedAttendanceEvents,
  preloadAttendanceCheckinContext,
  recordAttendanceChange,
  rotateAttendanceCodeSecretAdmin,
  unlinkAttendancePollAdmin,
  updateAttendanceEventAdmin,
} from "./service";

export const listAttendanceEventsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  if (!getAssociationConfig(env).features.attendance) return null;
  return listListedAttendanceEvents(env);
});

export const getAttendanceEventFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    return getAttendanceDetailForRequest(env, headers, slug);
  });

export const recordAttendanceChangeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventSlug: z.string().min(1),
        code: z.string().trim().min(1).max(10),
        type: z.enum(["ENTER", "LEAVE"]),
        nonMemberName: z.string().trim().max(120).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const clientIp =
      headers.get("cf-connecting-ip")?.trim() ||
      headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const preloaded = await preloadAttendanceCheckinContext(env, headers, data.eventSlug, {
      clientIp,
      nonMemberName: data.nonMemberName,
    });
    const sessionKey = preloaded.actor?.id ? `user:${preloaded.actor.id}` : `ip:${clientIp}`;
    return recordAttendanceChange(env, {
      eventSlug: data.eventSlug,
      code: data.code,
      type: data.type,
      userId: preloaded.actor?.id ?? null,
      nonMemberName: data.nonMemberName,
      sessionKey,
      now: new Date(preloaded.evaluatedAtMs),
      prefetchedContext: preloaded.prefetched,
      waitUntil: getRequestWaitUntil(),
    });
  });

export const getAttendanceOverviewFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(
    adminHandler(
      "attendance.event.view",
      { feature: "attendance", disabledResult: null },
      async ({ env, actor, data: slug }) => {
        const result = await getAttendanceOverviewForStaff(env, slug);
        return result
          ? {
              ...result,
              canEdit: hasPermission(actor, "attendance.change.change"),
              canDelete: hasPermission(actor, "attendance.change.delete"),
            }
          : null;
      },
    ),
  );

export const getAttendanceCurrentCodeFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(
    adminHandler("attendance.event.view", ({ env, data: slug }) =>
      getAttendanceCurrentCodeForStaff(env, slug),
    ),
  );

export const addManualAttendanceChangeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        type: z.enum(["ENTER", "LEAVE"]),
        userId: z.string().trim().min(1).optional(),
        memberIdentifier: z.string().trim().min(1).max(200).optional(),
        nonMemberName: z.string().trim().min(1).max(120).optional(),
        timestamp: z.string().datetime().optional(),
      })
      .parse(input),
  )
  .handler(
    adminHandler("attendance.change.change", ({ env, actor, data }) =>
      addManualAttendanceChangeAdmin(env, {
        eventId: data.eventId,
        type: data.type,
        userId: data.userId,
        memberIdentifier: data.memberIdentifier,
        nonMemberName: data.nonMemberName,
        timestamp: data.timestamp ? new Date(data.timestamp) : undefined,
        allowEmailLookup: hasPermission(actor, "members.member.view"),
      }),
    ),
  );

export const correctAttendanceChangeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        changeId: z.string().min(1),
        changeType: z.union([z.literal(0), z.literal(1)]).optional(),
        timestamp: z.string().datetime().optional(),
      })
      .parse(input),
  )
  .handler(
    adminHandler("attendance.change.change", ({ env, data }) =>
      correctAttendanceChange(env, data.changeId, {
        changeType: data.changeType,
        timestamp: data.timestamp ? new Date(data.timestamp) : undefined,
      }),
    ),
  );

export const deleteAttendanceChangeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ changeId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("attendance.change.delete", ({ env, data }) =>
      deleteAttendanceChange(env, data.changeId),
    ),
  );

export const getAttendanceCsvFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(
    adminHandler("attendance.event.view", async ({ env, data: slug }) => {
      const event = await getAttendanceEventBySlug(env, slug);
      if (!event) return null;
      return generateAttendanceReportCsv(env, event.id);
    }),
  );

export const exportAttendanceTimelineCsvAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("attendance.event.view", ({ env, data }) =>
      generateAttendanceReportCsv(env, data.eventId),
    ),
  );

export const exportAttendancePollsCsvAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("attendance.event.view", async ({ env, headers, data }) => {
      await requirePermission(env, headers, "polls.poll.view");
      return generateAttendancePollsReportCsv(env, data.eventId);
    }),
  );

export const getAttendanceMeetingReportAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("attendance.event.view", ({ env, actor, data }) =>
      getAttendanceMeetingReportAdmin(env, data.eventId, {
        includePolls: hasPermission(actor, "polls.poll.view"),
      }),
    ),
  );

const AttendanceEventAdminListSchema = AdminListPageSchema.extend({
  guests: z.enum(["all", "allowed", "members_only"]).optional(),
});

export const listAttendanceEventsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AttendanceEventAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("attendance.event.view", ({ env, data }) =>
      listAttendanceEventsAdminPage(env, data),
    ),
  );

export const getAttendanceEventAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("attendance.event.view", ({ env, data }) => getAttendanceEventAdmin(env, data.id)),
  );

export const listAttendanceNonMembersAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AdminListPageSchema.parse(input ?? {}))
  .handler(
    adminHandler("attendance.non_member.view", ({ env, data }) =>
      listAttendanceNonMembersAdminPage(env, data),
    ),
  );

export const listAttendanceEventsAdminFn = createServerFn({ method: "GET" }).handler(
  adminHandler("attendance.event.view", ({ env }) => listAttendanceEventsAdmin(env)),
);

export const createAttendanceEventAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        slug: z
          .string()
          .trim()
          .min(2)
          .max(100)
          .regex(/^[a-z0-9-]+$/),
        title: z.string().trim().min(1).max(200),
        description: z.string().trim().max(1000).optional(),
        startAt: z.string().datetime(),
        endAt: z.string().datetime().nullable().optional(),
        allowNonMembers: z.boolean().default(false),
        codeValiditySeconds: z.number().int().min(15).max(300).default(30),
      })
      .parse(input),
  )
  .handler(
    adminHandler("attendance.event.add", ({ env, data }) =>
      createAttendanceEventAdmin(env, {
        ...data,
        startAt: new Date(data.startAt),
        endAt: data.endAt ? new Date(data.endAt) : null,
      }),
    ),
  );

export const updateAttendanceEventAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        title: z.string().trim().min(1).max(200).optional(),
        description: z.string().trim().max(1000).optional(),
        startAt: z.string().datetime().optional(),
        allowNonMembers: z.boolean().optional(),
        endAt: z.string().datetime().nullable().optional(),
        codeValiditySeconds: z.number().int().min(15).max(300).optional(),
        codeValidityMinutes: z.number().min(0.25).max(5).optional(),
      })
      .parse(input),
  )
  .handler(
    adminHandler("attendance.event.change", ({ env, data }) => {
      const codeValiditySeconds =
        data.codeValidityMinutes !== undefined
          ? Math.round(data.codeValidityMinutes * 60)
          : data.codeValiditySeconds;
      return updateAttendanceEventAdmin(env, data.id, {
        title: data.title,
        description: data.description,
        startAt: data.startAt ? new Date(data.startAt) : undefined,
        allowNonMembers: data.allowNonMembers,
        endAt: data.endAt === undefined ? undefined : data.endAt ? new Date(data.endAt) : null,
        codeValiditySeconds,
      });
    }),
  );

export const rotateAttendanceCodeSecretAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("attendance.event.change", ({ env, data }) =>
      rotateAttendanceCodeSecretAdmin(env, data.id),
    ),
  );

export const deleteAttendanceEventAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("attendance.event.delete", ({ env, data }) =>
      deleteAttendanceEventAdmin(env, data.id),
    ),
  );

export const deleteAttendanceNonMemberAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("attendance.non_member.delete", ({ env, data }) =>
      deleteAttendanceNonMemberAdmin(env, data.id),
    ),
  );

export const listAttendancePollLinksAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AdminListPageSchema.parse(input ?? {}))
  .handler(
    adminHandler("attendance.poll.view", ({ env, data }) =>
      listAttendancePollLinksAdminPage(env, data),
    ),
  );

export const listAvailableAttendancePollsAdminFn = createServerFn({ method: "GET" }).handler(
  adminAnyHandler(["attendance.poll.add", "attendance.poll.change"], ({ env }) =>
    listAvailableAttendancePollsAdmin(env),
  ),
);

export const linkAttendancePollAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ eventId: z.string().min(1), questionId: z.string().min(1) }).parse(input),
  )
  .handler(
    adminAnyHandler(
      ["attendance.poll.add", "attendance.poll.change"],
      async ({ env, actor, data }) => {
        const canAdd = hasPermission(actor, "attendance.poll.add");
        const canChange = hasPermission(actor, "attendance.poll.change");
        const exists = await hasAttendancePollLink(env, data.questionId);
        if (exists && !canChange) {
          throw new ForbiddenError('Missing permission "attendance.poll.change".');
        }
        if (!exists && !canAdd) {
          throw new ForbiddenError('Missing permission "attendance.poll.add".');
        }
        const mode = canAdd && canChange ? "upsert" : canAdd ? "create" : "update";
        const result = await linkAttendancePollAdmin(env, data, { mode });
        if (!result.ok && result.code === "already_linked" && !canChange) {
          throw new ForbiddenError('Missing permission "attendance.poll.change".');
        }
        return result;
      },
    ),
  );

export const unlinkAttendancePollAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("attendance.poll.delete", ({ env, data }) =>
      unlinkAttendancePollAdmin(env, data.id),
    ),
  );
