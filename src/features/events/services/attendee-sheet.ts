import { and, asc, eq, inArray } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { assertFeatureFlag } from "@/platform/features-server";
import { eventAttendees, eventRegistrationFields, events } from "../schema";
import { parseStoredPreferenceRecord } from "../validation";
import { EVENT_IN_CHUNK_SIZE } from "./shared";

export interface AdminEventAttendeeSheetField {
  key: string;
  labelSv: string;
  labelEn: string | null;
  labelFi: string | null;
}

export interface AdminEventAttendeeSheetRow {
  id: string;
  attendeeNr: number;
  firstName: string;
  lastName: string;
  email: string;
  anonymous: boolean;
  avecForName: string | null;
  isReserve: boolean;
  createdAt: Date;
  preferences: Record<string, string | boolean | number>;
}

export interface AdminEventAttendeeSheetData {
  event: {
    id: string;
    slug: string;
    titleSv: string;
    titleEn: string | null;
    titleFi: string | null;
    eventDateStart: Date;
    avecAllowed: boolean;
    signUpMaxParticipants: number;
  };
  fields: AdminEventAttendeeSheetField[];
  attendees: AdminEventAttendeeSheetRow[];
}

export async function getAdminEventAttendeeSheet(
  env: PlatformEnv,
  eventId: string,
): Promise<AdminEventAttendeeSheetData | null> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return null;

  const storageEventId = event.parentEventId ?? event.id;
  const conditions = [eq(eventAttendees.eventId, storageEventId)];
  if (event.parentEventId) {
    conditions.push(eq(eventAttendees.originalEventId, event.id));
  }

  const [rows, fieldRows] = await Promise.all([
    db
      .select()
      .from(eventAttendees)
      .where(and(...conditions))
      .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt)),
    db
      .select({
        name: eventRegistrationFields.name,
        labelSv: eventRegistrationFields.labelSv,
        labelEn: eventRegistrationFields.labelEn,
        labelFi: eventRegistrationFields.labelFi,
      })
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
  ]);

  const attendeeNameById = new Map<string, string>();
  for (const row of rows) {
    attendeeNameById.set(row.id, `${row.firstName} ${row.lastName}`.trim());
  }

  const missingPrimaryIds = Array.from(
    new Set(
      rows
        .map((row) => row.avecForId)
        .filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && !attendeeNameById.has(id),
        ),
    ),
  );
  for (let i = 0; i < missingPrimaryIds.length; i += EVENT_IN_CHUNK_SIZE) {
    const chunk = missingPrimaryIds.slice(i, i + EVENT_IN_CHUNK_SIZE);
    const primaries = await db
      .select({
        id: eventAttendees.id,
        firstName: eventAttendees.firstName,
        lastName: eventAttendees.lastName,
      })
      .from(eventAttendees)
      .where(inArray(eventAttendees.id, chunk));
    for (const primary of primaries) {
      attendeeNameById.set(primary.id, `${primary.firstName} ${primary.lastName}`.trim());
    }
  }

  const parsedPrefs = rows.map((row) => parseStoredPreferenceRecord(row.preferencesJson));
  const fields: AdminEventAttendeeSheetField[] = [];
  const seenFields = new Set<string>();
  for (const field of fieldRows) {
    if (field.name && !seenFields.has(field.name)) {
      seenFields.add(field.name);
      fields.push({
        key: field.name,
        labelSv: field.labelSv || field.name,
        labelEn: field.labelEn,
        labelFi: field.labelFi,
      });
    }
  }
  for (const prefs of parsedPrefs) {
    for (const key of Object.keys(prefs)) {
      if (!seenFields.has(key)) {
        seenFields.add(key);
        fields.push({
          key,
          labelSv: key,
          labelEn: null,
          labelFi: null,
        });
      }
    }
  }

  const maxParticipants = event.signUpMaxParticipants ?? 0;
  const attendees: AdminEventAttendeeSheetRow[] = rows.map((row, index) => ({
    id: row.id,
    attendeeNr: row.attendeeNr,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    anonymous: row.anonymous,
    avecForName: row.avecForId ? (attendeeNameById.get(row.avecForId) ?? null) : null,
    isReserve: maxParticipants > 0 && index >= maxParticipants,
    createdAt: row.createdAt,
    preferences: parsedPrefs[index] ?? {},
  }));

  return {
    event: {
      id: event.id,
      slug: event.slug,
      titleSv: event.titleSv,
      titleEn: event.titleEn,
      titleFi: event.titleFi,
      eventDateStart: event.eventDateStart,
      avecAllowed: event.avecAllowed,
      signUpMaxParticipants: maxParticipants,
    },
    fields,
    attendees,
  };
}
