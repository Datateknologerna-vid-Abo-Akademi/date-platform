import { m } from "@/paraglide/messages";

const bookingErrors: Record<string, () => string> = {
  unlock_required: m.booking_expired,
  title_required: m.booking_missing_title,
  email_required: m.booking_missing_email,
  booker_name_required: m.booking_missing_name,
  invalid_booking_code: m.booking_invalid,
  captcha_failed: m.booking_captcha,
  overlaps_existing: m.booking_overlap,
  room_closed: m.booking_closed,
  outside_bookable_hours: m.booking_outside,
  end_before_start: m.booking_order,
  start_in_past: m.booking_past,
  exceeds_max_duration: m.booking_long,
  started_booking_times_frozen: m.booking_frozen,
  booking_conflict: m.booking_conflict,
  booking_not_found: m.booking_gone,
};

export function bookingFormError(code: string) {
  return bookingErrors[code]?.() ?? m.booking_failed();
}
