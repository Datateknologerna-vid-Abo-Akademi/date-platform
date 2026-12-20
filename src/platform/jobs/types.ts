import { z } from "zod";

const HttpOriginUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }, "Origin URL must use http or https.");

const OutboxMetaFields = {
  /** Stable ID from `job_outbox` so re-dispatched messages share one consumer idempotency key. */
  outboxId: z.string().min(1).optional(),
};

export const SendEmailJobSchema = z.object({
  type: z.literal("email.send"),
  to: z.string().email(),
  subject: z.string().min(1),
  textBody: z.string(),
  htmlBody: z.string().optional(),
  calendar: z
    .object({ bookingId: z.string().regex(/^[a-zA-Z0-9_-]+$/), content: z.string().min(1) })
    .optional(),
  locale: z.enum(["sv", "en", "fi"]).default("sv"),
  ...OutboxMetaFields,
});

export const EventManagementLinkJobSchema = z.object({
  type: z.literal("event.send_management_link"),
  eventId: z.string(),
  eventSlug: z.string(),
  email: z.string().email(),
  originUrl: HttpOriginUrlSchema,
  locale: z.enum(["sv", "en", "fi"]).default("sv"),
  ...OutboxMetaFields,
});

export const EventBillingJobSchema = z.object({
  type: z.literal("billing.create_event_invoice"),
  eventId: z.string(),
  attendeeId: z.string(),
  locale: z.enum(["sv", "en", "fi"]).default("sv"),
  ...OutboxMetaFields,
});

export const EventReconcileRoomJobSchema = z.object({
  type: z.literal("event.reconcile_room"),
  storageEventId: z.string().min(1),
  dropAttendeeNrs: z.array(z.number().int()).optional(),
  dropReservationId: z.string().min(1).optional(),
  ...OutboxMetaFields,
});

export const AlumniSyncJobSchema = z.object({
  type: z.literal("alumni.sync_sheet"),
  alumniRecordId: z.string(),
  ...OutboxMetaFields,
});

export const AlumniUpdateTokenJobSchema = z.object({
  type: z.literal("alumni.send_update_token"),
  token: z.string().min(1),
  email: z.string().email(),
  locale: z.enum(["sv", "en", "fi"]).default("sv"),
  ...OutboxMetaFields,
});

export const BookingConfirmationJobSchema = z.object({
  type: z.literal("booking.confirmation"),
  bookingId: z.string(),
  roomName: z.string(),
  bookerEmail: z.string().email(),
  title: z.string(),
  purpose: z.string().optional(),
  startsAtIso: z.string(),
  endsAtIso: z.string(),
  cancelCode: z.string().optional(),
  isMemberBooking: z.boolean().optional(),
  locale: z.enum(["sv", "en", "fi"]).default("sv"),
  icsContent: z.string(),
  ...OutboxMetaFields,
});

export const ExpenseBoardNotificationJobSchema = z.object({
  type: z.literal("expense.notify_board"),
  claimId: z.string().min(1),
  originUrl: HttpOriginUrlSchema.optional(),
  ...OutboxMetaFields,
});

export const PlatformJobSchema = z.discriminatedUnion("type", [
  SendEmailJobSchema,
  EventManagementLinkJobSchema,
  EventBillingJobSchema,
  EventReconcileRoomJobSchema,
  AlumniSyncJobSchema,
  AlumniUpdateTokenJobSchema,
  BookingConfirmationJobSchema,
  ExpenseBoardNotificationJobSchema,
]);

export type SendEmailJob = z.infer<typeof SendEmailJobSchema>;
export type EventManagementLinkJob = z.infer<typeof EventManagementLinkJobSchema>;
export type EventBillingJob = z.infer<typeof EventBillingJobSchema>;
export type EventReconcileRoomJob = z.infer<typeof EventReconcileRoomJobSchema>;
export type AlumniSyncJob = z.infer<typeof AlumniSyncJobSchema>;
export type AlumniUpdateTokenJob = z.infer<typeof AlumniUpdateTokenJobSchema>;
export type BookingConfirmationJob = z.infer<typeof BookingConfirmationJobSchema>;
export type ExpenseBoardNotificationJob = z.infer<typeof ExpenseBoardNotificationJobSchema>;
export type PlatformJob = z.infer<typeof PlatformJobSchema>;
