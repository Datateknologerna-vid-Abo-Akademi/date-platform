import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const bookableRooms = sqliteTable("bookable_rooms", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  slug: text("slug").notNull().unique(),
  nameSv: text("name_sv").notNull(),
  nameEn: text("name_en"),
  nameFi: text("name_fi"),
  descriptionSv: text("description_sv").notNull().default(""),
  descriptionEn: text("description_en"),
  descriptionFi: text("description_fi"),
  /** Generation counter used to deterministically derive the 6-digit per-room code via HMAC-SHA256. */
  codeGeneration: integer("code_generation").notNull().default(1),
  rotatedAt: integer("rotated_at", { mode: "timestamp_ms" }),
  bookableFromMinutes: integer("bookable_from_minutes"),
  bookableUntilMinutes: integer("bookable_until_minutes"),
  bookingCodeHash: text("booking_code_hash").notNull().default(""),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const roomClosures = sqliteTable(
  "room_closures",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    roomId: text("room_id")
      .notNull()
      .references(() => bookableRooms.id, { onDelete: "cascade" }),
    startsAt: integer("starts_at", { mode: "timestamp_ms" }).notNull(),
    endsAt: integer("ends_at", { mode: "timestamp_ms" }).notNull(),
    description: text("description").notNull().default(""),
  },
  (table) => [
    index("idx_room_closures_room_window").on(table.roomId, table.startsAt, table.endsAt),
  ],
);

export const roomBookings = sqliteTable(
  "room_bookings",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    roomId: text("room_id")
      .notNull()
      .references(() => bookableRooms.id, { onDelete: "cascade" }),
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    title: text("title").notNull().default(""),
    bookerName: text("booker_name").notNull(),
    bookerEmail: text("booker_email").notNull(),
    purpose: text("purpose").notNull().default(""),
    startsAt: integer("starts_at", { mode: "timestamp_ms" }).notNull(),
    endsAt: integer("ends_at", { mode: "timestamp_ms" }).notNull(),
    /** pending | confirmed | cancelled */
    status: text("status").notNull().default("confirmed"),
    /** SHA-256 of the derived anonymous cancel/edit code for indexed lookup. */
    cancelCodeHash: text("cancel_code_hash"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_room_bookings_room_window").on(table.roomId, table.startsAt, table.endsAt),
    index("idx_room_bookings_starts_created").on(table.startsAt, table.createdAt),
    index("idx_room_bookings_author").on(table.authorId),
    index("idx_room_bookings_booker_email").on(table.bookerEmail),
    index("idx_room_bookings_ends_at").on(table.endsAt),
    uniqueIndex("uniq_room_bookings_cancel_code_hash").on(table.cancelCodeHash),
  ],
);

export const bookingSettings = sqliteTable("booking_settings", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  codeInstructions: text("code_instructions").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
