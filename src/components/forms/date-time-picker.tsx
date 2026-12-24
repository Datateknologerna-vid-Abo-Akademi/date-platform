import * as React from "react";
import { cn } from "@/lib/utils";

export type DateTimePickerMode = "date" | "time" | "datetime";

type Props = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  mode?: DateTimePickerMode;
  required?: boolean;
  disabled?: boolean;
  min?: string;
  max?: string;
  step?: number;
  variant?: "default" | "admin";
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
};

function inputType(mode: DateTimePickerMode): string {
  if (mode === "date") return "date";
  if (mode === "time") return "time";
  return "datetime-local";
}

function normalizeValue(value: string, mode: DateTimePickerMode): string {
  if (!value) return "";
  if (mode === "date") return value.slice(0, 10);
  if (mode === "time") return value.slice(0, 5);
  return value.slice(0, 16);
}

/**
 * Shared date and time field used across the admin and public site.
 *
 * It uses the browser's native date/time controls rather than a
 * JavaScript calendar, which keeps keyboard, mobile and locale behavior
 * consistent and avoids a second theme to maintain.
 */
export function DateTimePicker({
  id,
  name,
  value,
  defaultValue = "",
  onChange,
  mode = "datetime",
  required,
  disabled,
  min,
  max,
  step,
  variant = "default",
  className,
  "aria-label": ariaLabel,
}: Props) {
  const [current, setCurrent] = React.useState(() => normalizeValue(value ?? defaultValue, mode));
  const inputRef = React.useRef<HTMLInputElement>(null);
  const onChangeRef = React.useRef(onChange);

  React.useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  React.useEffect(() => {
    if (value !== undefined) {
      setCurrent(normalizeValue(value, mode));
    }
  }, [value, mode]);

  React.useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const reset = () => setCurrent(normalizeValue(defaultValue, mode));
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [defaultValue, mode]);

  const defaultStep = mode === "time" || mode === "datetime" ? 60 : undefined;

  return (
    <input
      ref={inputRef}
      id={id}
      name={name}
      type={inputType(mode)}
      value={current}
      min={min}
      max={max}
      step={step ?? defaultStep}
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      autoComplete="off"
      onChange={(event) => {
        const next = normalizeValue(event.target.value, mode);
        setCurrent(next);
        onChangeRef.current?.(next);
      }}
      className={cn(variant === "admin" && "admin-input", className)}
    />
  );
}
