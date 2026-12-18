import {
  type DateTimePickerMode,
  DateTimePicker as SharedDateTimePicker,
} from "@/components/forms/date-time-picker";
import { cn } from "@/lib/utils";

type Props = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  mode?: Extract<DateTimePickerMode, "date" | "datetime">;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
};

/**
 * Admin wrapper around the shared native date/time field. Values keep the
 * existing `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` shape, so server functions and
 * form payloads are unchanged.
 */
export function DateTimePicker({
  id,
  name,
  value,
  defaultValue,
  onChange,
  mode = "datetime",
  required,
  disabled,
  className,
  "aria-label": ariaLabel,
}: Props) {
  return (
    <SharedDateTimePicker
      id={id}
      name={name}
      value={value}
      defaultValue={defaultValue}
      onChange={onChange}
      mode={mode}
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn("admin-input", className)}
    />
  );
}
