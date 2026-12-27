import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminAnyHandler, adminHandler } from "@/platform/auth/admin-server-fn";
import { AdminListPageSchema } from "@/platform/database/pagination";
import {
  adminCreateRoomBooking,
  adminDeleteRoomBooking,
  listBookingRoomOptionsAdmin,
  listRoomClosuresAdminPage,
} from "./service";

export const adminCreateRoomBookingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        roomId: z.string().min(1),
        title: z.string().trim().max(120).default(""),
        bookerName: z.string().trim().min(1).max(255),
        bookerEmail: z.string().trim().email(),
        purpose: z.string().trim().max(400).optional(),
        startsAt: z.string().datetime(),
        endsAt: z.string().datetime(),
        status: z.enum(["confirmed", "cancelled"]).default("confirmed"),
      })
      .parse(input),
  )
  .handler(
    adminHandler("booking.booking.change", ({ env, actor, data }) =>
      adminCreateRoomBooking(env, {
        roomId: data.roomId,
        title: data.title,
        bookerName: data.bookerName,
        bookerEmail: data.bookerEmail,
        purpose: data.purpose,
        startsAt: new Date(data.startsAt),
        endsAt: new Date(data.endsAt),
        status: data.status,
        authorId: actor.id,
      }),
    ),
  );

export const adminDeleteRoomBookingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ bookingId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("booking.booking.change", ({ env, data }) =>
      adminDeleteRoomBooking(env, data.bookingId),
    ),
  );

const RoomClosureAdminListSchema = AdminListPageSchema.extend({
  roomId: z.string().min(1).optional(),
  scope: z.enum(["all", "upcoming", "past"]).optional(),
});

export const listRoomClosuresAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => RoomClosureAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("booking.closure.view", ({ env, data }) => listRoomClosuresAdminPage(env, data)),
  );

export const listClosureRoomOptionsAdminFn = createServerFn({ method: "GET" }).handler(
  adminAnyHandler(
    ["booking.closure.view", "booking.booking.view", "booking.booking.change"],
    ({ env }) => listBookingRoomOptionsAdmin(env),
  ),
);
