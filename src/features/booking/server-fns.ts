import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import {
  getCurrentActor,
  requireAnyPermission,
  requirePermission,
  UnauthorizedError,
} from "@/platform/auth/session";
import { getDisplayEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, getEnv, type PlatformEnv } from "@/platform/env";
import { helsinkiDateKey } from "@/platform/i18n/helsinki-time";
import { hasPermission } from "@/platform/permissions";
import { verifyTurnstile } from "@/platform/security/turnstile";
import {
  adminSetBookingStatus,
  adminUpdateRoomBooking,
  cancelRoomBooking,
  createBookableRoom,
  createRoomBooking,
  createRoomClosure,
  deleteRoomClosure,
  editRoomBooking,
  getBookableRoomAdmin,
  getBookableRoomById,
  getBookingByCancelCodePublic,
  getBookingSettingsAdmin,
  getRoomBookingAdmin,
  hasRoomAccessById,
  listBookableRooms,
  listBookableRoomsAdminPage,
  listBookingRoomOptionsAdmin,
  listRoomBookingsAdminPage,
  listUpcomingBookingsForAuthor,
  listUpcomingPublicBookings,
  rotateRoomBookingCodeAdmin,
  unlockRoom,
  updateBookableRoomChecked,
  updateBookingSettingsAdmin,
} from "./service";

const CANCEL_CODE_RATE_LIMIT = 20;
const CANCEL_CODE_RATE_WINDOW_SECONDS = 15 * 60;
const AUTHENTICATED_BOOKING_RATE_LIMIT = 20;
const AUTHENTICATED_BOOKING_RATE_WINDOW_SECONDS = 10 * 60;

function getClientIp(): string {
  const headers = getRequestHeaders();
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function consumeCancelCodeRateLimit(env: PlatformEnv) {
  return consumeD1RateLimit(env, {
    key: `booking:cancel-code:${getClientIp()}`,
    limit: CANCEL_CODE_RATE_LIMIT,
    windowSeconds: CANCEL_CODE_RATE_WINDOW_SECONDS,
  });
}

export const listBookableRoomsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return { enabled: false as const, rooms: [], upcomingBookings: [] };
  }
  const headers = getRequestHeaders();
  const [current, rooms, upcomingBookings] = await Promise.all([
    getCurrentActor(env, headers).catch(() => null),
    listBookableRooms(env),
    listUpcomingPublicBookings(env, 20),
  ]);
  return {
    enabled: true as const,
    rooms,
    upcomingBookings,
    authenticated: Boolean(current),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
  };
});

function roomCookie(roomId: string) {
  return `booking_unlock_${encodeURIComponent(roomId)}`;
}

export const unlockRoomFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        roomId: z.string().min(1),
        bookingCode: z.string().trim().max(64),
        turnstileToken: z.string().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const ip = getRequestHeaders().get("cf-connecting-ip");
    const captcha = await verifyTurnstile(env, data.turnstileToken, ip);
    if (!captcha.ok) return { ok: false as const, code: "captcha_failed" as const };
    if (!getAssociationConfig(env).features.booking) {
      return { ok: false as const, code: "booking_disabled" as const };
    }
    const result = await unlockRoom(env, data.roomId, data.bookingCode, ip ?? "unknown");
    if (!result.ok) return result;
    setCookie(roomCookie(data.roomId), result.token, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
    return { ok: true as const };
  });

export const getRoomBookingPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ roomId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const today = helsinkiDateKey(new Date());
    const current = await getCurrentActor(env, headers).catch(() => null);
    if (!getAssociationConfig(env).features.booking) {
      return {
        room: null,
        closures: [],
        bookings: [],
        codeInstructions: "",
        today,
        unlocked: Boolean(current),
        authenticated: Boolean(current),
        currentEmail: current ? getDisplayEmail(current.summary.email) : "",
        turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
      };
    }
    const page = await getBookableRoomById(env, data.roomId);
    return {
      ...page,
      today,
      unlocked:
        Boolean(current) ||
        Boolean(
          page &&
            (await hasRoomAccessById(env, page.room.id, getCookie(roomCookie(page.room.id)) ?? "")),
        ),
      authenticated: Boolean(current),
      currentEmail: current ? getDisplayEmail(current.summary.email) : "",
      turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
    };
  });

const CreateBookingInputSchema = z.object({
  roomId: z.string().min(1),
  title: z.string().trim().min(1).max(120),
  bookerName: z.string().trim().max(255).default(""),
  bookerEmail: z.string().trim().email().optional(),
  purpose: z.string().trim().max(400).optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  turnstileToken: z.string().optional(),
});

export const createRoomBookingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => CreateBookingInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);

    if (!current) {
      const captcha = await verifyTurnstile(
        env,
        data.turnstileToken,
        headers.get("cf-connecting-ip"),
      );
      if (!captcha.ok) return { ok: false as const, code: "captcha_failed" as const };
      if (!data.bookerEmail) return { ok: false as const, code: "email_required" as const };
    }
    if (!getAssociationConfig(env).features.booking) {
      return { ok: false as const, code: "booking_disabled" as const };
    }

    if (current) {
      const rate = await consumeD1RateLimit(env, {
        key: `booking:create:user:${current.actor.id}`,
        limit: AUTHENTICATED_BOOKING_RATE_LIMIT,
        windowSeconds: AUTHENTICATED_BOOKING_RATE_WINDOW_SECONDS,
      });
      if (!rate.allowed) {
        return {
          ok: false as const,
          code: "rate_limited" as const,
          remainingSeconds: Math.max(1, rate.retryAfterSeconds),
        };
      }
    }

    return createRoomBooking(env, {
      roomId: data.roomId,
      title: data.title,
      bookerName: data.bookerName || current?.summary.name || "",
      bookerEmail: (current ? getDisplayEmail(current.summary.email) : data.bookerEmail) ?? "",
      purpose: data.purpose,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      authorId: current?.actor.id ?? null,
      sessionToken: getCookie(roomCookie(data.roomId)) ?? "",
    });
  });

export const listMyBookingsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  if (!getAssociationConfig(env).features.booking) {
    return { enabled: false as const, bookings: [] };
  }
  const headers = getRequestHeaders();
  const current = await getCurrentActor(env, headers);
  if (!current) {
    throw new UnauthorizedError();
  }
  return {
    enabled: true as const,
    bookings: await listUpcomingBookingsForAuthor(env, current.actor.id),
  };
});

const UpdateBookingInputSchema = z.object({
  bookingId: z.string().min(1),
  title: z.string().trim().max(120),
  purpose: z.string().trim().max(400).optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
});

export const updateMyBookingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => UpdateBookingInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      throw new UnauthorizedError();
    }
    if (!getAssociationConfig(env).features.booking) {
      return { ok: false as const, code: "booking_disabled" as const };
    }
    return editRoomBooking(env, {
      bookingId: data.bookingId,
      authorId: current.actor.id,
      title: data.title,
      purpose: data.purpose,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
    });
  });

export const cancelMyBookingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ bookingId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      throw new UnauthorizedError();
    }
    if (!getAssociationConfig(env).features.booking) {
      return { ok: false as const, code: "booking_disabled" as const };
    }
    return cancelRoomBooking(env, {
      bookingId: data.bookingId,
      authorId: current.actor.id,
    });
  });

export const lookupBookingByCancelCodeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ cancelCode: z.string().trim().min(1).max(64) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.booking) return null;
    const rateLimit = await consumeCancelCodeRateLimit(env);
    if (!rateLimit.allowed) return null;
    return getBookingByCancelCodePublic(env, data.cancelCode);
  });

export const updateBookingByCancelCodeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        cancelCode: z.string().trim().min(1).max(64),
        title: z.string().trim().max(120),
        purpose: z.string().trim().max(400).optional(),
        startsAt: z.string().datetime(),
        endsAt: z.string().datetime(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.booking) {
      return { ok: false as const, code: "booking_disabled" as const };
    }
    const rateLimit = await consumeCancelCodeRateLimit(env);
    if (!rateLimit.allowed) {
      return {
        ok: false as const,
        code: "rate_limited" as const,
        remainingSeconds: Math.max(1, Math.ceil((rateLimit.resetAtMs - Date.now()) / 1000)),
      };
    }
    return editRoomBooking(env, {
      cancelCode: data.cancelCode,
      title: data.title,
      purpose: data.purpose,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
    });
  });

export const cancelBookingByCancelCodeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ cancelCode: z.string().trim().min(1).max(64) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.booking) {
      return { ok: false as const, code: "booking_disabled" as const };
    }
    const rateLimit = await consumeCancelCodeRateLimit(env);
    if (!rateLimit.allowed) {
      return {
        ok: false as const,
        code: "rate_limited" as const,
        remainingSeconds: Math.max(1, Math.ceil((rateLimit.resetAtMs - Date.now()) / 1000)),
      };
    }
    return cancelRoomBooking(env, { cancelCode: data.cancelCode });
  });

const BookableRoomAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  active: z.enum(["all", "active", "inactive"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listBookableRoomsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => BookableRoomAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "booking.room.view",
      "booking.closure.view",
    ]);
    const canViewRooms = hasPermission(actor, "booking.room.view");
    const directory = await listBookableRoomsAdminPage(env, data);
    return {
      directory: canViewRooms
        ? directory
        : {
            ...directory,
            items: directory.items.map((room) => ({ ...room, currentCode: null })),
          },
      canViewClosures: hasPermission(actor, "booking.closure.view"),
    };
  });

export const getBookableRoomAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ roomId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "booking.room.view",
      "booking.closure.view",
    ]);
    const canViewRooms = hasPermission(actor, "booking.room.view");
    const detail = await getBookableRoomAdmin(env, data.roomId, {
      includeClosures: hasPermission(actor, "booking.closure.view"),
    });
    if (!detail) return null;
    return canViewRooms ? detail : { ...detail, room: { ...detail.room, currentCode: null } };
  });

const RoomBookingAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "confirmed", "cancelled"]).optional(),
  roomId: z.string().min(1).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listRoomBookingsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => RoomBookingAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.booking.view");
    return listRoomBookingsAdminPage(env, data);
  });

export const listBookingRoomOptionsAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "booking.booking.view");
  return listBookingRoomOptionsAdmin(env);
});

export const getRoomBookingAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ bookingId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.booking.view");
    return getRoomBookingAdmin(env, data.bookingId);
  });

export const getBookingSettingsAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "booking.settings.view");
  return getBookingSettingsAdmin(env);
});

export const updateBookingSettingsAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ codeInstructions: z.string().trim().max(2000) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.settings.change");
    await updateBookingSettingsAdmin(env, data.codeInstructions);
    return { ok: true as const };
  });

export const createBookableRoomFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        slug: z.string().trim().min(1).max(100),
        nameSv: z.string().trim().min(1).max(200),
        nameEn: z.string().trim().max(200).optional(),
        nameFi: z.string().trim().max(200).optional(),
        descriptionSv: z.string().trim().max(500).optional(),
        descriptionEn: z.string().trim().max(500).optional(),
        descriptionFi: z.string().trim().max(500).optional(),
        bookableFromMinutes: z.number().int().min(0).max(1440).nullable().optional(),
        bookableUntilMinutes: z.number().int().min(0).max(1440).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.room.add");
    return createBookableRoom(env, data);
  });

export const updateBookableRoomFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        roomId: z.string().min(1),
        isActive: z.boolean().optional(),
        nameSv: z.string().trim().min(1).max(200).optional(),
        nameEn: z.string().trim().max(200).optional(),
        nameFi: z.string().trim().max(200).optional(),
        descriptionSv: z.string().trim().max(500).optional(),
        descriptionEn: z.string().trim().max(500).optional(),
        descriptionFi: z.string().trim().max(500).optional(),
        bookableFromMinutes: z.number().int().min(0).max(1440).nullable().optional(),
        bookableUntilMinutes: z.number().int().min(0).max(1440).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.room.change");
    const { roomId, ...patch } = data;
    return updateBookableRoomChecked(env, roomId, patch);
  });

export const createRoomClosureFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        roomId: z.string().min(1),
        startsAt: z.string().datetime(),
        endsAt: z.string().datetime(),
        description: z.string().trim().max(255).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.closure.add");
    return createRoomClosure(env, {
      roomId: data.roomId,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      description: data.description,
    });
  });

export const deleteRoomClosureFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ closureId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.closure.delete");
    const deleted = await deleteRoomClosure(env, data.closureId);
    return deleted ? { ok: true as const } : { ok: false as const };
  });

export const adminSetBookingStatusFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        bookingId: z.string().min(1),
        status: z.enum(["confirmed", "cancelled"]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.booking.change");
    return adminSetBookingStatus(env, data.bookingId, data.status);
  });

export const adminUpdateRoomBookingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        bookingId: z.string().min(1),
        roomId: z.string().min(1),
        title: z.string().trim().max(120),
        bookerName: z.string().trim().min(1).max(255),
        bookerEmail: z.string().trim().email(),
        purpose: z.string().trim().max(400).optional(),
        startsAt: z.string().datetime(),
        endsAt: z.string().datetime(),
        status: z.enum(["confirmed", "cancelled"]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.booking.change");
    return adminUpdateRoomBooking(env, {
      bookingId: data.bookingId,
      roomId: data.roomId,
      title: data.title,
      bookerName: data.bookerName,
      bookerEmail: data.bookerEmail,
      purpose: data.purpose,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      status: data.status,
    });
  });

export const rotateRoomBookingCodeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ roomId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "booking.room.change");
    return rotateRoomBookingCodeAdmin(env, data.roomId);
  });
