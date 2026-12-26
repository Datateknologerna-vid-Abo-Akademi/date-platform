import { and, eq, gt, lt, ne } from "drizzle-orm";
import type { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email";
import { buildBookingConfirmationEmail } from "@/platform/email/templates";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { prepareOutboxEntry } from "@/platform/jobs/outbox";
import { bookableRooms, roomBookings, roomClosures } from "../schema";
import { deriveRoomBookingCode, generateBookingIcs } from "../validation";

export type RoomAccessState = Pick<
  typeof bookableRooms.$inferSelect,
  "id" | "rotatedAt" | "codeGeneration"
>;

export const ROOM_PUBLIC_COLUMNS = {
  id: bookableRooms.id,
  legacyId: bookableRooms.legacyId,
  slug: bookableRooms.slug,
  nameSv: bookableRooms.nameSv,
  nameEn: bookableRooms.nameEn,
  nameFi: bookableRooms.nameFi,
  descriptionSv: bookableRooms.descriptionSv,
  descriptionEn: bookableRooms.descriptionEn,
  descriptionFi: bookableRooms.descriptionFi,
  bookableFromMinutes: bookableRooms.bookableFromMinutes,
  bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
  isActive: bookableRooms.isActive,
  createdAt: bookableRooms.createdAt,
};

export function getBookingSecret(env: PlatformEnv): string {
  const secret = env.SIGNING_SECRET ?? env.BETTER_AUTH_SECRET ?? "";
  if (!secret) {
    throw new Error("SIGNING_SECRET or BETTER_AUTH_SECRET must be configured for room bookings.");
  }
  return secret;
}

export async function deriveCurrentRoomCodeOrNull(
  env: PlatformEnv,
  room: { id: string; codeGeneration: number },
): Promise<string | null> {
  const secret = env.SIGNING_SECRET ?? env.BETTER_AUTH_SECRET ?? "";
  if (!secret) return null;
  return deriveRoomBookingCode(secret, room.id, room.codeGeneration);
}

export function buildBookingCancelUrl(
  env: PlatformEnv,
  cancelCode: string | undefined,
): string | undefined {
  if (!cancelCode) return undefined;
  const baseUrl = env.PUBLIC_SITE_URL || getAssociationConfig(env).siteUrl;
  try {
    return new URL(`/booking/cancel?code=${encodeURIComponent(cancelCode)}`, baseUrl).href;
  } catch {
    return undefined;
  }
}

export function getBookingHost(env: PlatformEnv): string {
  try {
    return new URL(env.PUBLIC_SITE_URL || "https://date-platform.local").host;
  } catch {
    return "date-platform.local";
  }
}

export function lockoutKey(roomId: string, sessionKey: string): string {
  return `booking:lockout:${roomId}:${sessionKey}`;
}

export function prepareBookingConfirmationOutboxEntry(
  env: PlatformEnv,
  association: ReturnType<typeof getAssociationConfig>,
  params: {
    bookingId: string;
    roomName: string;
    bookerEmail: string;
    title: string;
    purpose?: string;
    startsAt: Date;
    endsAt: Date;
    cancelCode?: string;
    isMemberBooking: boolean;
    now: Date;
  },
) {
  const normalizedEmail = params.bookerEmail.trim().toLowerCase();
  if (!normalizedEmail || isPlaceholderEmail(normalizedEmail)) {
    return null;
  }
  const icsContent = generateBookingIcs({
    bookingId: params.bookingId,
    roomName: params.roomName,
    title: params.title,
    description: params.purpose ?? "",
    cancelUrl: buildBookingCancelUrl(env, params.cancelCode),
    startsAt: params.startsAt,
    endsAt: params.endsAt,
    host: getBookingHost(env),
    dtstamp: params.now,
  });
  const confirmationEmail = buildBookingConfirmationEmail({
    association,
    locale: association.defaultLocale,
    roomName: params.roomName,
    title: params.title,
    purpose: params.purpose || undefined,
    startsAt: params.startsAt,
    endsAt: params.endsAt,
    cancelCode: params.cancelCode,
    isMemberBooking: params.isMemberBooking,
  });
  return prepareOutboxEntry(
    {
      type: "email.send",
      to: normalizedEmail,
      calendar: { bookingId: params.bookingId, content: icsContent },
      subject: confirmationEmail.subject,
      textBody: confirmationEmail.textBody,
      htmlBody: confirmationEmail.htmlBody,
      locale: confirmationEmail.locale,
    },
    { now: params.now },
  );
}

export async function loadCreateRoomBookingContext(
  db: ReturnType<typeof createDb>,
  input: { roomId: string; startsAt: Date; endsAt: Date },
) {
  const [roomRows, closures, overlapping] = await db.batch([
    db.select().from(bookableRooms).where(eq(bookableRooms.id, input.roomId)).limit(1),
    db
      .select({ startsAt: roomClosures.startsAt, endsAt: roomClosures.endsAt })
      .from(roomClosures)
      .where(
        and(
          eq(roomClosures.roomId, input.roomId),
          lt(roomClosures.startsAt, input.endsAt),
          gt(roomClosures.endsAt, input.startsAt),
        ),
      )
      .limit(200),
    db
      .select({ startsAt: roomBookings.startsAt, endsAt: roomBookings.endsAt })
      .from(roomBookings)
      .where(
        and(
          eq(roomBookings.roomId, input.roomId),
          ne(roomBookings.status, "cancelled"),
          lt(roomBookings.startsAt, input.endsAt),
          gt(roomBookings.endsAt, input.startsAt),
        ),
      ),
  ]);
  return {
    room: roomRows[0] ?? null,
    closures,
    overlapping,
  };
}
