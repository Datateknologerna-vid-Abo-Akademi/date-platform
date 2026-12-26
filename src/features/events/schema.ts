import {
  type AnySQLiteColumn,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en"),
    titleFi: text("title_fi"),
    contentSv: text("content_sv").notNull().default(""),
    contentEn: text("content_en"),
    contentFi: text("content_fi"),
    eventDateStart: integer("event_date_start", { mode: "timestamp_ms" }).notNull(),
    eventDateEnd: integer("event_date_end", { mode: "timestamp_ms" }).notNull(),
    signUpEnabled: integer("sign_up_enabled", { mode: "boolean" }).notNull().default(false),
    requireRegistrationTerms: integer("require_registration_terms", { mode: "boolean" })
      .notNull()
      .default(true),
    signUpMembersOnly: integer("sign_up_members_only", { mode: "boolean" })
      .notNull()
      .default(false),
    signUpOpenMembers: integer("sign_up_open_members", { mode: "timestamp_ms" }),
    signUpOpenOthers: integer("sign_up_open_others", { mode: "timestamp_ms" }),
    signUpDeadline: integer("sign_up_deadline", { mode: "timestamp_ms" }),
    signUpCancelling: integer("sign_up_cancelling", { mode: "boolean" }).notNull().default(false),
    signUpCancellingDeadline: integer("sign_up_cancelling_deadline", { mode: "timestamp_ms" }),
    /** 0 means unlimited capacity. Parent/standalone events allow reserve overflow; child events hard-cap. */
    signUpMaxParticipants: integer("sign_up_max_participants").notNull().default(0),
    /** Monotonic step-10 allocator mirroring Django's `Event.attendee_nr_counter`. */
    attendeeNrCounter: integer("attendee_nr_counter").notNull().default(0),
    avecAllowed: integer("avec_allowed", { mode: "boolean" }).notNull().default(false),
    passcode: text("passcode"),
    captchaRequired: integer("captcha_required", { mode: "boolean" }).notNull().default(false),
    titleShine: integer("title_shine", { mode: "boolean" }).notNull().default(false),
    template: text("template"),
    redirectLink: text("redirect_link"),
    backgroundImageKey: text("background_image_key"),
    backgroundImageLayout: text("background_image_layout").notNull().default("full"),
    backgroundImageColor: text("background_image_color"),
    parentEventId: text("parent_event_id").references((): AnySQLiteColumn => events.id, {
      onDelete: "set null",
    }),
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    /** NULL = draft/hidden, future = scheduled, past/now = publicly visible. */
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_events_published_start").on(table.publishedAt, table.eventDateStart),
    index("idx_events_published_end").on(table.publishedAt, table.eventDateEnd),
    index("idx_events_start").on(table.eventDateStart),
    index("idx_events_parent").on(table.parentEventId),
    index("idx_events_author").on(table.authorId),
  ],
);

export const eventRegistrationFields = sqliteTable(
  "event_registration_fields",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    labelSv: text("label_sv").notNull(),
    labelEn: text("label_en"),
    labelFi: text("label_fi"),
    /** text | choice | checkbox | number */
    fieldType: text("field_type").notNull().default("text"),
    required: integer("required", { mode: "boolean" }).notNull().default(false),
    /** Show this answer in the public attendee list, matching legacy public_info. */
    publicInfo: integer("public_info", { mode: "boolean" }).notNull().default(false),
    /** Hide this question on the avec sub-form, matching legacy hide_for_avec. */
    hideForAvec: integer("hide_for_avec", { mode: "boolean" }).notNull().default(false),
    /** Comma-separated choices matching Django's `choice_list` semantics. */
    choiceList: text("choice_list"),
    choiceNumber: integer("choice_number").notNull().default(10),
  },
  (table) => [index("idx_event_reg_fields_event_order").on(table.eventId, table.choiceNumber)],
);

export const eventAttendees = sqliteTable(
  "event_attendees",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Tracks child event origin when stored on a parent event. */
    originalEventId: text("original_event_id").references(() => events.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    email: text("email").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    anonymous: integer("anonymous", { mode: "boolean" }).notNull().default(false),
    attendeeNr: integer("attendee_nr").notNull(),
    avecForId: text("avec_for_id").references((): AnySQLiteColumn => eventAttendees.id, {
      onDelete: "set null",
    }),
    /** SHA-256 hex digest of a client-generated idempotency key for safe dropped-connection retries. */
    idempotencyKeyHash: text("idempotency_key_hash"),
    preferencesJson: text("preferences_json").notNull().default("{}"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("uniq_event_attendees_event_email").on(table.eventId, table.email),
    uniqueIndex("uniq_event_attendees_event_nr").on(table.eventId, table.attendeeNr),
    uniqueIndex("uniq_event_attendees_event_idempotency").on(
      table.eventId,
      table.idempotencyKeyHash,
    ),
    index("idx_event_attendees_email").on(table.email),
    index("idx_event_attendees_original_event").on(table.originalEventId),
    index("idx_event_attendees_event_original").on(table.eventId, table.originalEventId),
    index("idx_event_attendees_avec_for").on(table.avecForId),
    index("idx_event_attendees_user").on(table.userId),
  ],
);

export type EventRow = typeof events.$inferSelect;
export type NewEventRow = typeof events.$inferInsert;
export type EventAttendeeRow = typeof eventAttendees.$inferSelect;
