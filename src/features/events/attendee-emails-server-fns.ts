import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { getAdminEventAttendeeEmails } from "./service";

export const getAdminEventAttendeeEmailsFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("events.registration.view", ({ env, data }) =>
      getAdminEventAttendeeEmails(env, data.eventId),
    ),
  );
