import { asc, desc, eq, like, or } from "drizzle-orm";
import { attendanceEvents } from "@/features/attendance/schema";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import { events } from "@/features/events/schema";
import { pollChoices, pollQuestions } from "@/features/polls/schema";
import {
  serializeAttendanceEventForAgent,
  serializeBookableRoomForAgent,
  serializeBookingForAgent,
  serializeEventForAgent,
} from "../../policy";
import {
  type AgentHandleMappingEntry,
  paginateRows,
  recordAgentHandleMappings,
  resolveAgentHandleForToken,
} from "../shared";
import { failResult, type McpToolHandler, okResult } from "./context";

export const communityToolHandlers: Record<string, McpToolHandler> = {
  events_event_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(events.titleSv, searchPattern),
          like(events.slug, searchPattern),
          like(events.titleEn, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: events.id,
        slug: events.slug,
        titleSv: events.titleSv,
        eventDateStart: events.eventDateStart,
        eventDateEnd: events.eventDateEnd,
        signUpEnabled: events.signUpEnabled,
        signUpMaxParticipants: events.signUpMaxParticipants,
      })
      .from(events)
      .where(whereClause)
      .orderBy(desc(events.eventDateStart), asc(events.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map(serializeEventForAgent),
      nextCursor,
    });
  },

  events_event_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing event id or slug");
    const rows = await db
      .select({
        id: events.id,
        slug: events.slug,
        titleSv: events.titleSv,
        titleEn: events.titleEn,
        titleFi: events.titleFi,
        contentSv: events.contentSv,
        contentEn: events.contentEn,
        contentFi: events.contentFi,
        eventDateStart: events.eventDateStart,
        eventDateEnd: events.eventDateEnd,
        signUpEnabled: events.signUpEnabled,
        signUpMembersOnly: events.signUpMembersOnly,
        signUpDeadline: events.signUpDeadline,
        signUpMaxParticipants: events.signUpMaxParticipants,
        avecAllowed: events.avecAllowed,
        publishedAt: events.publishedAt,
      })
      .from(events)
      .where(idArg ? eq(events.id, idArg) : eq(events.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Event not found");
    return okResult({
      ...serializeEventForAgent(row),
      title_en: row.titleEn,
      title_fi: row.titleFi,
      content_sv: row.contentSv,
      content_en: row.contentEn,
      content_fi: row.contentFi,
      sign_up_members_only: row.signUpMembersOnly,
      sign_up_deadline: row.signUpDeadline ? row.signUpDeadline.toISOString() : null,
      avec_allowed: row.avecAllowed,
      published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
    });
  },

  polls_question_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(pollQuestions.questionSv, searchPattern),
          like(pollQuestions.questionEn, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: pollQuestions.id,
        questionSv: pollQuestions.questionSv,
        restriction: pollQuestions.restriction,
        ended: pollQuestions.ended,
      })
      .from(pollQuestions)
      .where(whereClause)
      .orderBy(desc(pollQuestions.createdAt), asc(pollQuestions.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((q) => ({
        id: q.id,
        question: q.questionSv,
        restriction: q.restriction,
        ended: q.ended,
      })),
      nextCursor,
    });
  },

  polls_poll_get: async ({ db, args }) => {
    const pollId = typeof args.id === "string" ? args.id.trim() : "";
    if (!pollId) return failResult("Missing poll id");
    const rows = await db
      .select({
        id: pollQuestions.id,
        questionSv: pollQuestions.questionSv,
        questionEn: pollQuestions.questionEn,
        questionFi: pollQuestions.questionFi,
        restriction: pollQuestions.restriction,
        allowMultiple: pollQuestions.allowMultiple,
        showResults: pollQuestions.showResults,
        ended: pollQuestions.ended,
        publishedAt: pollQuestions.publishedAt,
        closesAt: pollQuestions.closesAt,
      })
      .from(pollQuestions)
      .where(eq(pollQuestions.id, pollId))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Poll not found");
    const choices = await db
      .select({
        id: pollChoices.id,
        labelSv: pollChoices.labelSv,
        labelEn: pollChoices.labelEn,
        labelFi: pollChoices.labelFi,
        votes: pollChoices.votes,
        sortOrder: pollChoices.sortOrder,
      })
      .from(pollChoices)
      .where(eq(pollChoices.questionId, row.id))
      .orderBy(asc(pollChoices.sortOrder), asc(pollChoices.id));
    return okResult({
      id: row.id,
      question_sv: row.questionSv,
      question_en: row.questionEn,
      question_fi: row.questionFi,
      restriction: row.restriction,
      allow_multiple: row.allowMultiple,
      show_results: row.showResults,
      ended: row.ended,
      published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
      closes_at: row.closesAt ? row.closesAt.toISOString() : null,
      choices: choices.map((c) => ({
        id: c.id,
        label_sv: c.labelSv,
        label_en: c.labelEn,
        label_fi: c.labelFi,
        votes: c.votes,
        sort_order: c.sortOrder,
      })),
    });
  },

  booking_booking_list: async ({ env, db, resolved, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(like(roomBookings.status, searchPattern), like(roomBookings.roomId, searchPattern))
      : undefined;
    const rows = await db
      .select({
        id: roomBookings.id,
        roomId: roomBookings.roomId,
        authorId: roomBookings.authorId,
        startsAt: roomBookings.startsAt,
        endsAt: roomBookings.endsAt,
        status: roomBookings.status,
      })
      .from(roomBookings)
      .where(whereClause)
      .orderBy(desc(roomBookings.startsAt), asc(roomBookings.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    const items = await Promise.all(
      pageRows.map((b) => serializeBookingForAgent(b, resolved.handleKey)),
    );
    await recordAgentHandleMappings(
      env,
      resolved,
      pageRows.flatMap((row, index) => {
        const item = items[index];
        const entries: AgentHandleMappingEntry[] = [];
        if (item?.handle) {
          entries.push({
            handle: item.handle,
            appLabel: "booking",
            modelName: "booking",
            targetId: row.id,
          });
        }
        if (item?.author_handle && row.authorId) {
          entries.push({
            handle: item.author_handle,
            appLabel: "members",
            modelName: "member",
            targetId: row.authorId,
          });
        }
        return entries;
      }),
    );
    return okResult({ count: items.length, items, nextCursor });
  },

  booking_booking_get: async ({ env, db, resolved, args }) => {
    const handle = typeof args.handle === "string" ? args.handle.trim() : "";
    if (!handle) return failResult("Missing booking handle");
    const targetId = await resolveAgentHandleForToken(
      db,
      resolved.tokenId,
      handle,
      "booking",
      "booking",
    );
    if (!targetId) return failResult("Booking not found");
    const rows = await db
      .select({
        id: roomBookings.id,
        roomId: roomBookings.roomId,
        authorId: roomBookings.authorId,
        startsAt: roomBookings.startsAt,
        endsAt: roomBookings.endsAt,
        status: roomBookings.status,
      })
      .from(roomBookings)
      .where(eq(roomBookings.id, targetId))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Booking not found");
    const serialized = await serializeBookingForAgent(row, resolved.handleKey);
    if (serialized.author_handle && row.authorId) {
      await recordAgentHandleMappings(env, resolved, [
        {
          handle: serialized.author_handle,
          appLabel: "members",
          modelName: "member",
          targetId: row.authorId,
        },
      ]);
    }
    return okResult(serialized);
  },

  booking_room_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(bookableRooms.nameSv, searchPattern),
          like(bookableRooms.nameEn, searchPattern),
          like(bookableRooms.slug, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: bookableRooms.id,
        slug: bookableRooms.slug,
        nameSv: bookableRooms.nameSv,
        nameEn: bookableRooms.nameEn,
        bookableFromMinutes: bookableRooms.bookableFromMinutes,
        bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
        isActive: bookableRooms.isActive,
      })
      .from(bookableRooms)
      .where(whereClause)
      .orderBy(asc(bookableRooms.slug), asc(bookableRooms.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map(serializeBookableRoomForAgent),
      nextCursor,
    });
  },

  booking_room_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing room id or slug");
    const rows = await db
      .select({
        id: bookableRooms.id,
        slug: bookableRooms.slug,
        nameSv: bookableRooms.nameSv,
        nameEn: bookableRooms.nameEn,
        descriptionSv: bookableRooms.descriptionSv,
        descriptionEn: bookableRooms.descriptionEn,
        descriptionFi: bookableRooms.descriptionFi,
        bookableFromMinutes: bookableRooms.bookableFromMinutes,
        bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
        isActive: bookableRooms.isActive,
      })
      .from(bookableRooms)
      .where(idArg ? eq(bookableRooms.id, idArg) : eq(bookableRooms.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Bookable room not found");
    return okResult({
      ...serializeBookableRoomForAgent(row),
      description_sv: row.descriptionSv,
      description_en: row.descriptionEn,
      description_fi: row.descriptionFi,
    });
  },

  attendance_event_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(like(attendanceEvents.title, searchPattern), like(attendanceEvents.slug, searchPattern))
      : undefined;
    const rows = await db
      .select({
        id: attendanceEvents.id,
        slug: attendanceEvents.slug,
        title: attendanceEvents.title,
        startAt: attendanceEvents.startAt,
        endAt: attendanceEvents.endAt,
        allowNonMembers: attendanceEvents.allowNonMembers,
      })
      .from(attendanceEvents)
      .where(whereClause)
      .orderBy(desc(attendanceEvents.startAt), asc(attendanceEvents.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map(serializeAttendanceEventForAgent),
      nextCursor,
    });
  },

  attendance_event_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing attendance event id or slug");
    const rows = await db
      .select({
        id: attendanceEvents.id,
        slug: attendanceEvents.slug,
        title: attendanceEvents.title,
        description: attendanceEvents.description,
        startAt: attendanceEvents.startAt,
        endAt: attendanceEvents.endAt,
        allowNonMembers: attendanceEvents.allowNonMembers,
      })
      .from(attendanceEvents)
      .where(idArg ? eq(attendanceEvents.id, idArg) : eq(attendanceEvents.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Attendance event not found");
    return okResult({
      ...serializeAttendanceEventForAgent(row),
      description: row.description,
    });
  },
};
