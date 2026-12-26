import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const membershipTypes = sqliteTable("membership_types", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  name: text("name").notNull().unique(),
  /** freshman | ordinary | supporting | senior | non_voting */
  permissionProfile: text("permission_profile").notNull().default("ordinary"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const subscriptions = sqliteTable("subscriptions", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  name: text("name").notNull(),
  /** Stored in euro cents to avoid floating-point drift (e.g. 1500 = 15.00 EUR). */
  priceCents: integer("price_cents").notNull().default(0),
  doesExpire: integer("does_expire", { mode: "boolean" }).notNull().default(true),
  /** year | month | day | null */
  renewalScale: text("renewal_scale"),
  renewalPeriod: integer("renewal_period"),
});

export const memberProfiles = sqliteTable(
  "member_profiles",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    phone: text("phone").notNull().default(""),
    address: text("address").notNull().default(""),
    postalCode: text("postal_code").notNull().default(""),
    city: text("city").notNull().default(""),
    country: text("country").notNull().default("Finland"),
    yearOfAdmission: integer("year_of_admission"),
    membershipTypeId: text("membership_type_id").references(() => membershipTypes.id, {
      onDelete: "set null",
    }),
    /** SF `Gulispass utfört` or association-specific archive duty pass. */
    archiveAccessEligible: integer("archive_access_eligible", { mode: "boolean" })
      .notNull()
      .default(false),
    gdprAnonymizedAt: integer("gdpr_anonymized_at", { mode: "timestamp_ms" }),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_member_profiles_membership_type").on(table.membershipTypeId)],
);

export const subscriptionPayments = sqliteTable(
  "subscription_payments",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "restrict" }),
    datePaid: integer("date_paid", { mode: "timestamp_ms" }).notNull(),
    /** NULL indicates a non-expiring/lifetime subscription (e.g. Evig SF:are). */
    dateExpires: integer("date_expires", { mode: "timestamp_ms" }),
    /** Actual amount received, stored in cents. NULL means legacy records omitted it. */
    amountPaidCents: integer("amount_paid_cents"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_subscription_payments_user_paid").on(table.userId, table.datePaid),
    index("idx_subscription_payments_user_expires").on(table.userId, table.dateExpires),
    index("idx_subscription_payments_subscription").on(table.subscriptionId),
    index("idx_subscription_payments_date_paid").on(table.datePaid),
    index("idx_subscription_payments_expires").on(table.dateExpires),
  ],
);
