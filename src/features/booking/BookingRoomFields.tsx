import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Input } from "@/components/ui/input";

export type BookingRoomDraft = {
  slug: string;
  nameSv: string;
  nameEn: string;
  nameFi: string;
  descriptionSv: string;
  descriptionEn: string;
  descriptionFi: string;
  bookableFrom: string;
  bookableUntil: string;
};

export const EMPTY_BOOKING_ROOM_DRAFT: BookingRoomDraft = {
  slug: "",
  nameSv: "",
  nameEn: "",
  nameFi: "",
  descriptionSv: "",
  descriptionEn: "",
  descriptionFi: "",
  bookableFrom: "",
  bookableUntil: "",
};

const NAME_BY_LANGUAGE: Record<AdminLanguage, "nameSv" | "nameEn" | "nameFi"> = {
  sv: "nameSv",
  en: "nameEn",
  fi: "nameFi",
};

const DESCRIPTION_BY_LANGUAGE: Record<
  AdminLanguage,
  "descriptionSv" | "descriptionEn" | "descriptionFi"
> = {
  sv: "descriptionSv",
  en: "descriptionEn",
  fi: "descriptionFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export function minutesToTimeValue(value: number | null): string {
  if (value === null) return "";
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Returns null for an empty value, undefined when the time cannot be parsed. */
export function timeValueToMinutes(value: string | null | undefined): number | null | undefined {
  if (typeof value !== "string" || value.trim() === "") return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  const hoursText = match[1] ?? "";
  const minutesText = match[2] ?? "";
  const hours = Number(hoursText);
  const minutes = Number(minutesText);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return undefined;
  if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59) return undefined;
  const total = hours * 60 + minutes;
  if (total > 24 * 60) return undefined;
  return total;
}

export function BookingRoomFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  slugFixed = false,
  idPrefix = "room",
}: {
  value: BookingRoomDraft;
  onChange: (patch: Partial<BookingRoomDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  slugFixed?: boolean;
  idPrefix?: string;
}) {
  const nameField = NAME_BY_LANGUAGE[activeLanguage];
  const descriptionField = DESCRIPTION_BY_LANGUAGE[activeLanguage];
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label
            className="text-xs font-semibold text-[var(--foreground)]"
            htmlFor={`${idPrefix}-name-${activeLanguage}`}
          >
            Name ({LANGUAGE_LABEL[activeLanguage]})
          </label>
          <LanguageTabs
            label="Room language"
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={onLanguageChange}
            filled={{
              sv: Boolean(value.nameSv.trim()),
              en: Boolean(value.nameEn.trim()),
              fi: Boolean(value.nameFi.trim()),
            }}
          />
        </div>
        <Input
          id={`${idPrefix}-name-${activeLanguage}`}
          required={activeLanguage === "sv"}
          maxLength={200}
          value={value[nameField]}
          onChange={(event) => onChange({ [nameField]: event.target.value })}
        />
        <p className="admin-help">Swedish is required; English and Finnish are optional.</p>
      </div>

      <label className="admin-label" htmlFor={`${idPrefix}-description-${activeLanguage}`}>
        Description ({LANGUAGE_LABEL[activeLanguage]})
        <textarea
          id={`${idPrefix}-description-${activeLanguage}`}
          className="admin-input"
          rows={3}
          maxLength={500}
          value={value[descriptionField]}
          onChange={(event) => onChange({ [descriptionField]: event.target.value })}
        />
        <span className="admin-help">Shown on the public room page and booking list.</span>
      </label>

      <div className="grid gap-4 sm:grid-cols-3">
        {slugFixed ? (
          <div>
            <p className="admin-label">Slug</p>
            <div className="flex h-9 items-center rounded-md border border-[var(--border)] bg-stone-50 px-3 font-mono text-xs text-stone-600">
              <span className="truncate">/booking/{value.slug}</span>
            </div>
            <p className="admin-help">Fixed once the room is created.</p>
          </div>
        ) : (
          <label className="admin-label" htmlFor={`${idPrefix}-slug`}>
            Slug
            <Input
              id={`${idPrefix}-slug`}
              required
              maxLength={100}
              value={value.slug}
              onChange={(event) => onChange({ slug: event.target.value })}
              placeholder="stora-salen"
            />
            <span className="admin-help">Public URL: /booking/&lt;slug&gt;.</span>
          </label>
        )}
        <label className="admin-label" htmlFor={`${idPrefix}-from`}>
          Bookable from
          <Input
            id={`${idPrefix}-from`}
            type="time"
            value={value.bookableFrom === "24:00" ? "" : value.bookableFrom}
            onChange={(event) => onChange({ bookableFrom: event.target.value })}
          />
        </label>
        <div>
          <label className="admin-label" htmlFor={`${idPrefix}-until`}>
            Bookable until
            <Input
              id={`${idPrefix}-until`}
              type="time"
              value={value.bookableUntil === "24:00" ? "" : value.bookableUntil}
              disabled={value.bookableUntil === "24:00"}
              onChange={(event) => onChange({ bookableUntil: event.target.value })}
            />
          </label>
          <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-stone-600">
            <input
              type="checkbox"
              checked={value.bookableUntil === "24:00"}
              onChange={(event) => onChange({ bookableUntil: event.target.checked ? "24:00" : "" })}
            />
            End of day (24:00)
          </label>
        </div>
      </div>
      <p className="admin-help">Leave both times empty to allow bookings at any time of day.</p>
    </div>
  );
}
