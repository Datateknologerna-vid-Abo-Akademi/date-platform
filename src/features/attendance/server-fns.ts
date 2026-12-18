import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import {
  ForbiddenError,
  getCurrentActor,
  requireAnyPermission,
  requirePermission,
} from "@/platform/auth/session";
import { getAssociationConfig, getEnv } from "@/platform/env";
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
  getAttendanceDetailForVisitor,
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
    const current = await getCurrentActor(env, headers).catch(() => null);
    return getAttendanceDetailForVisitor(env, slug, current?.actor ?? null);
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
    const current = await getCurrentActor(env, headers).catch(() => null);
    const clientIp =
      headers.get("cf-connecting-ip")?.trim() ||
      headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const sessionKey = current?.actor.id ? `user:${current.actor.id}` : `ip:${clientIp}`;
    return recordAttendanceChange(env, {
      eventSlug: data.eventSlug,
      code: data.code,
      type: data.type,
      userId: current?.actor.id ?? null,
      nonMemberName: data.nonMemberName,
      sessionKey,
    });
  });

export const getAttendanceOverviewFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.attendance) return null;
    const { actor } = await requirePermission(env, getRequestHeaders(), "attendance.event.view");
    const result = await getAttendanceOverviewForStaff(env, slug);
    return result
      ? {
          ...result,
          canEdit: hasPermission(actor, "attendance.change.change"),
          canDelete: hasPermission(actor, "attendance.change.delete"),
        }
      : null;
  });

export const getAttendanceCurrentCodeFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.view");
    return getAttendanceCurrentCodeForStaff(env, slug);
  });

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
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "attendance.change.change");
    return addManualAttendanceChangeAdmin(env, {
      eventId: data.eventId,
      type: data.type,
      userId: data.userId,
      memberIdentifier: data.memberIdentifier,
      nonMemberName: data.nonMemberName,
      timestamp: data.timestamp ? new Date(data.timestamp) : undefined,
      allowEmailLookup: hasPermission(actor, "members.member.view"),
    });
  });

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
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.change.change");
    return correctAttendanceChange(env, data.changeId, {
      changeType: data.changeType,
      timestamp: data.timestamp ? new Date(data.timestamp) : undefined,
    });
  });

export const deleteAttendanceChangeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ changeId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.change.delete");
    return deleteAttendanceChange(env, data.changeId);
  });

export const getAttendanceCsvFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.view");
    const event = await getAttendanceEventBySlug(env, slug);
    if (!event) return null;
    return generateAttendanceReportCsv(env, event.id);
  });

export const exportAttendanceTimelineCsvAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.view");
    return generateAttendanceReportCsv(env, data.eventId);
  });

export const exportAttendancePollsCsvAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    await requirePermission(env, headers, "attendance.event.view");
    await requirePermission(env, headers, "polls.poll.view");
    return generateAttendancePollsReportCsv(env, data.eventId);
  });

export const getAttendanceMeetingReportAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "attendance.event.view");
    return getAttendanceMeetingReportAdmin(env, data.eventId, {
      includePolls: hasPermission(actor, "polls.poll.view"),
    });
  });

const AttendanceEventAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  guests: z.enum(["all", "allowed", "members_only"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAttendanceEventsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AttendanceEventAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.view");
    return listAttendanceEventsAdminPage(env, data);
  });

export const getAttendanceEventAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.view");
    return getAttendanceEventAdmin(env, data.id);
  });

const AttendanceNonMemberAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAttendanceNonMembersAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AttendanceNonMemberAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.non_member.view");
    return listAttendanceNonMembersAdminPage(env, data);
  });

export const listAttendanceEventsAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "attendance.event.view");
  return listAttendanceEventsAdmin(env);
});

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
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.add");
    return createAttendanceEventAdmin(env, {
      ...data,
      startAt: new Date(data.startAt),
      endAt: data.endAt ? new Date(data.endAt) : null,
    });
  });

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
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.change");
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
  });

export const rotateAttendanceCodeSecretAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.change");
    return rotateAttendanceCodeSecretAdmin(env, data.id);
  });

export const deleteAttendanceEventAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.event.delete");
    return deleteAttendanceEventAdmin(env, data.id);
  });

export const deleteAttendanceNonMemberAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.non_member.delete");
    return deleteAttendanceNonMemberAdmin(env, data.id);
  });

const AttendancePollLinksAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAttendancePollLinksAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AttendancePollLinksAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.poll.view");
    return listAttendancePollLinksAdminPage(env, data);
  });

export const listAvailableAttendancePollsAdminFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "attendance.poll.add",
      "attendance.poll.change",
    ]);
    return listAvailableAttendancePollsAdmin(env);
  },
);

export const linkAttendancePollAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ eventId: z.string().min(1), questionId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "attendance.poll.add",
      "attendance.poll.change",
    ]);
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
  });

export const unlinkAttendancePollAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "attendance.poll.delete");
    return unlinkAttendancePollAdmin(env, data.id);
  });
