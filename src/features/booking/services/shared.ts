import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { bookableRooms } from "../schema";
import { deriveRoomBookingCode } from "../validation";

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
