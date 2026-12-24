import { asc, desc, eq } from "drizzle-orm";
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
import { type AgentHandleMappingEntry, recordAgentHandleMappings } from "../shared";
import {
  createHandleGetHandler,
  createTableGetHandler,
  createTableListHandler,
  type McpToolHandler,
  toIsoOrNull,
} from "./context";

const EVENT_LIST_SELECT = {
  id: events.id,
  slug: events.slug,
  titleSv: events.titleSv,
  eventDateStart: events.eventDateStart,
  eventDateEnd: events.eventDateEnd,
  signUpEnabled: events.signUpEnabled,
  signUpMaxParticipants: events.signUpMaxParticipants,
};

const BOOKING_SELECT = {
  id: roomBookings.id,
  roomId: roomBookings.roomId,
  authorId: roomBookings.authorId,
  startsAt: roomBookings.startsAt,
  endsAt: roomBookings.endsAt,
  status: roomBookings.status,
};

const ROOM_SELECT = {
  id: bookableRooms.id,
  slug: bookableRooms.slug,
  nameSv: bookableRooms.nameSv,
  nameEn: bookableRooms.nameEn,
  bookableFromMinutes: bookableRooms.bookableFromMinutes,
  bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
  isActive: bookableRooms.isActive,
};

const ATTENDANCE_SELECT = {
  id: attendanceEvents.id,
  slug: attendanceEvents.slug,
  title: attendanceEvents.title,
  startAt: attendanceEvents.startAt,
  endAt: attendanceEvents.endAt,
  allowNonMembers: attendanceEvents.allowNonMembers,
};

export const communityToolHandlers: Record<string, McpToolHandler> = {
  events_event_list: createTableListHandler({
    table: events,
    select: EVENT_LIST_SELECT,
    searchCols: [events.titleSv, events.slug, events.titleEn],
    orderBy: [desc(events.eventDateStart), asc(events.id)],
    mapRow: serializeEventForAgent,
  }),

  events_event_get: createTableGetHandler({
    table: events,
    select: {
      ...EVENT_LIST_SELECT,
      titleEn: events.titleEn,
      titleFi: events.titleFi,
      contentSv: events.contentSv,
      contentEn: events.contentEn,
      contentFi: events.contentFi,
      signUpMembersOnly: events.signUpMembersOnly,
      signUpDeadline: events.signUpDeadline,
      avecAllowed: events.avecAllowed,
      publishedAt: events.publishedAt,
    },
    idCol: events.id,
    secondary: { col: events.slug },
    missingMessage: "Missing event id or slug",
    notFoundMessage: "Event not found",
    serialize: (row) => ({
      ...serializeEventForAgent(row),
      title_en: row.titleEn,
      title_fi: row.titleFi,
      content_sv: row.contentSv,
      content_en: row.contentEn,
      content_fi: row.contentFi,
      sign_up_members_only: row.signUpMembersOnly,
      sign_up_deadline: toIsoOrNull(row.signUpDeadline),
      avec_allowed: row.avecAllowed,
      published_at: toIsoOrNull(row.publishedAt),
    }),
  }),

  polls_question_list: createTableListHandler({
    table: pollQuestions,
    select: {
      id: pollQuestions.id,
      questionSv: pollQuestions.questionSv,
      restriction: pollQuestions.restriction,
      ended: pollQuestions.ended,
    },
    searchCols: [pollQuestions.questionSv, pollQuestions.questionEn],
    orderBy: [desc(pollQuestions.createdAt), asc(pollQuestions.id)],
    mapRow: (q) => ({
      id: q.id,
      question: q.questionSv,
      restriction: q.restriction,
      ended: q.ended,
    }),
  }),

  polls_poll_get: createTableGetHandler({
    table: pollQuestions,
    select: {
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
    },
    idCol: pollQuestions.id,
    missingMessage: "Missing poll id",
    notFoundMessage: "Poll not found",
    serialize: async (row, { db }) => {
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
      return {
        id: row.id,
        question_sv: row.questionSv,
        question_en: row.questionEn,
        question_fi: row.questionFi,
        restriction: row.restriction,
        allow_multiple: row.allowMultiple,
        show_results: row.showResults,
        ended: row.ended,
        published_at: toIsoOrNull(row.publishedAt),
        closes_at: toIsoOrNull(row.closesAt),
        choices: choices.map((c) => ({
          id: c.id,
          label_sv: c.labelSv,
          label_en: c.labelEn,
          label_fi: c.labelFi,
          votes: c.votes,
          sort_order: c.sortOrder,
        })),
      };
    },
  }),

  booking_booking_list: createTableListHandler({
    table: roomBookings,
    select: BOOKING_SELECT,
    searchCols: [roomBookings.status, roomBookings.roomId],
    orderBy: [desc(roomBookings.startsAt), asc(roomBookings.id)],
    mapRow: (row, { resolved }) => serializeBookingForAgent(row, resolved.handleKey),
    afterMap: async (pageRows, items, { env, resolved }) => {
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
    },
  }),

  booking_booking_get: createHandleGetHandler({
    table: roomBookings,
    select: BOOKING_SELECT,
    idCol: roomBookings.id,
    appLabel: "booking",
    modelName: "booking",
    missingMessage: "Missing booking handle",
    notFoundMessage: "Booking not found",
    serialize: (row, { resolved }) => serializeBookingForAgent(row, resolved.handleKey),
    extraHandles: (row, item) =>
      item.author_handle && row.authorId
        ? [
            {
              handle: item.author_handle,
              appLabel: "members",
              modelName: "member",
              targetId: row.authorId,
            },
          ]
        : [],
  }),

  booking_room_list: createTableListHandler({
    table: bookableRooms,
    select: ROOM_SELECT,
    searchCols: [bookableRooms.nameSv, bookableRooms.nameEn, bookableRooms.slug],
    orderBy: [asc(bookableRooms.slug), asc(bookableRooms.id)],
    mapRow: serializeBookableRoomForAgent,
  }),

  booking_room_get: createTableGetHandler({
    table: bookableRooms,
    select: {
      ...ROOM_SELECT,
      descriptionSv: bookableRooms.descriptionSv,
      descriptionEn: bookableRooms.descriptionEn,
      descriptionFi: bookableRooms.descriptionFi,
    },
    idCol: bookableRooms.id,
    secondary: { col: bookableRooms.slug },
    missingMessage: "Missing room id or slug",
    notFoundMessage: "Bookable room not found",
    serialize: (row) => ({
      ...serializeBookableRoomForAgent(row),
      description_sv: row.descriptionSv,
      description_en: row.descriptionEn,
      description_fi: row.descriptionFi,
    }),
  }),

  attendance_event_list: createTableListHandler({
    table: attendanceEvents,
    select: ATTENDANCE_SELECT,
    searchCols: [attendanceEvents.title, attendanceEvents.slug],
    orderBy: [desc(attendanceEvents.startAt), asc(attendanceEvents.id)],
    mapRow: serializeAttendanceEventForAgent,
  }),

  attendance_event_get: createTableGetHandler({
    table: attendanceEvents,
    select: { ...ATTENDANCE_SELECT, description: attendanceEvents.description },
    idCol: attendanceEvents.id,
    secondary: { col: attendanceEvents.slug },
    missingMessage: "Missing attendance event id or slug",
    notFoundMessage: "Attendance event not found",
    serialize: (row) => ({
      ...serializeAttendanceEventForAgent(row),
      description: row.description,
    }),
  }),
};
