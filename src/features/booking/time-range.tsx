import { DateTimePicker } from "@/components/forms/date-time-picker";
import { m } from "@/paraglide/messages";
import { addDays, type BookingTimeRangeValue } from "./time-range-helpers";

export {
  addDays,
  type BookingTimeRangeValue,
  bookingRangeFromIso,
  bookingRangeLocals,
  EMPTY_BOOKING_RANGE,
} from "./time-range-helpers";

function NativeField({
  id,
  mode,
  value,
  onChange,
  required,
  disabled,
  minDate,
  today,
  maxDate,
  minTime,
  ariaLabel,
}: {
  id: string;
  mode: "date" | "time";
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  minDate?: string;
  today?: string;
  maxDate?: string;
  minTime?: string;
  ariaLabel: string;
}) {
  return (
    <DateTimePicker
      id={id}
      mode={mode}
      value={value}
      onChange={onChange}
      required={required}
      disabled={disabled}
      min={mode === "date" ? (minDate === "today" ? today : minDate) : minTime}
      max={mode === "date" ? maxDate : undefined}
      step={mode === "time" ? 300 : undefined}
      aria-label={ariaLabel}
      className="w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-2.5 text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-current disabled:opacity-60"
    />
  );
}

export function BookingTimeRangeFields({
  value,
  onChange,
  hasBookableHours,
  allowMidnightEnd = false,
  disabled = false,
  minDate,
  today,
  idPrefix = "booking-time",
}: {
  value: BookingTimeRangeValue;
  onChange: (value: BookingTimeRangeValue) => void;
  hasBookableHours: boolean;
  allowMidnightEnd?: boolean;
  disabled?: boolean;
  minDate?: string;
  /** Server-provided Helsinki date for `minDate="today"` so SSR and hydration match. */
  today?: string;
  idPrefix?: string;
}) {
  function update(patch: Partial<BookingTimeRangeValue>) {
    const next = { ...value, ...patch };
    if (hasBookableHours) {
      next.multiDay = false;
      next.endDate = next.date;
      if (allowMidnightEnd) {
        if (patch.endTime !== undefined) {
          next.overnight = next.endTime === "00:00";
        } else if (patch.overnight !== undefined) {
          next.overnight = patch.overnight;
          next.endTime = patch.overnight ? "00:00" : next.endTime === "00:00" ? "" : next.endTime;
        }
      } else {
        next.overnight = false;
      }
    } else {
      if (patch.multiDay === true) next.overnight = false;
      if (patch.overnight === true) next.multiDay = false;
      if (!next.multiDay) {
        next.endDate = next.date;
      } else if (!next.endDate || next.endDate < next.date) {
        next.endDate = next.date;
      }
    }
    onChange(next);
  }

  const sameDay = !value.multiDay && !value.overnight;
  const endMinTime =
    sameDay && value.startTime && !(hasBookableHours && allowMidnightEnd)
      ? value.startTime
      : undefined;
  const overnightEnd = value.overnight && value.date ? addDays(value.date, 1) : "";
  const endsAtMidnight =
    hasBookableHours && allowMidnightEnd && value.overnight && value.endTime === "00:00";

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-date`} className="text-sm font-medium">
            {m.booking_date()}
          </label>
          <NativeField
            id={`${idPrefix}-date`}
            mode="date"
            value={value.date}
            onChange={(date) => update({ date })}
            required
            disabled={disabled}
            minDate={minDate}
            today={today}
            ariaLabel={m.booking_date_label()}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-start`} className="text-sm font-medium">
            {m.booking_start()}
          </label>
          <NativeField
            id={`${idPrefix}-start`}
            mode="time"
            value={value.startTime}
            onChange={(startTime) => update({ startTime })}
            required
            disabled={disabled}
            ariaLabel={m.booking_start()}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-end`} className="text-sm font-medium">
            {m.booking_end()}
          </label>
          <NativeField
            id={`${idPrefix}-end`}
            mode="time"
            value={value.endTime}
            onChange={(endTime) => update({ endTime })}
            required
            disabled={disabled}
            minTime={endMinTime}
            ariaLabel={m.booking_end()}
          />
        </div>
      </div>

      {hasBookableHours && allowMidnightEnd ? (
        <div className="space-y-1.5">
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={endsAtMidnight}
              disabled={disabled}
              onChange={(event) =>
                update({
                  overnight: event.target.checked,
                  endTime: event.target.checked ? "00:00" : "",
                })
              }
            />
            00:00 (24:00)
          </label>
          {endsAtMidnight && overnightEnd ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              {m.booking_ends({ day: overnightEnd, time: "00:00" })}
            </p>
          ) : null}
        </div>
      ) : null}

      {!hasBookableHours ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {!value.multiDay ? (
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={value.overnight}
                  disabled={disabled}
                  onChange={(event) => update({ overnight: event.target.checked })}
                />
                {m.booking_overnight()}
              </label>
            ) : null}
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.multiDay}
                disabled={disabled}
                onChange={(event) => update({ multiDay: event.target.checked })}
              />
              {m.booking_multi()}
            </label>
          </div>

          {value.multiDay ? (
            <div className="max-w-xs space-y-1.5">
              <label htmlFor={`${idPrefix}-end-date`} className="text-sm font-medium">
                {m.booking_last()}
              </label>
              <NativeField
                id={`${idPrefix}-end-date`}
                mode="date"
                value={value.endDate}
                onChange={(endDate) => update({ endDate })}
                required
                disabled={disabled}
                minDate={value.date || minDate}
                today={today}
                maxDate={value.date ? addDays(value.date, 7) : undefined}
                ariaLabel={m.booking_last()}
              />
            </div>
          ) : null}

          {value.overnight && value.endTime && overnightEnd ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              {m.booking_ends({ day: overnightEnd, time: value.endTime })}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
