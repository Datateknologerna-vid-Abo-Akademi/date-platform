import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { getAdminEventAttendeeSheet } from "./service";

export const getAdminEventAttendeeSheetFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("events.registration.view", ({ env, data }) =>
      getAdminEventAttendeeSheet(env, data.eventId),
    ),
  );
