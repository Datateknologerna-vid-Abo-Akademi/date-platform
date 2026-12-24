import type * as React from "react";
import { cn } from "@/lib/utils";

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-2 whitespace-normal text-center sm:whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

const BUTTON_VARIANTS = {
  default: "bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90",
  accent: "bg-[var(--accent)] text-[var(--accent-foreground)] hover:opacity-90",
  outline:
    "border border-[var(--border)] bg-transparent hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
  secondary: "bg-[var(--secondary)] text-[var(--secondary-foreground)] hover:opacity-80",
  ghost: "hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
  destructive: "bg-[var(--destructive)] text-[var(--destructive-foreground)] hover:opacity-90",
} as const;

const BUTTON_SIZES = {
  default: "min-h-9 px-4 py-2",
  sm: "min-h-8 rounded-md px-3 py-1.5 text-xs",
  lg: "min-h-10 rounded-md px-6 py-2",
  icon: "h-9 w-9 shrink-0",
} as const;

export type ButtonVariant = keyof typeof BUTTON_VARIANTS;
export type ButtonSize = keyof typeof BUTTON_SIZES;

export function buttonVariants(options?: {
  variant?: ButtonVariant | null;
  size?: ButtonSize | null;
  className?: string;
}): string {
  const variant = options?.variant ?? "default";
  const size = options?.size ?? "default";
  return cn(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], options?.className);
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | null;
  size?: ButtonSize | null;
}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <button className={buttonVariants({ variant, size, className })} {...props} />;
}
