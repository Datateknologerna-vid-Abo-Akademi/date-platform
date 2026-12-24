import type * as React from "react";
import { cn } from "@/lib/utils";

const BADGE_BASE =
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors";

const BADGE_VARIANTS = {
  default: "border-transparent bg-[var(--primary)] text-[var(--primary-foreground)]",
  secondary: "border-transparent bg-[var(--secondary)] text-[var(--secondary-foreground)]",
  accent: "border-transparent bg-[var(--accent)] text-[var(--accent-foreground)]",
  destructive: "border-transparent bg-[var(--destructive)] text-[var(--destructive-foreground)]",
  outline: "text-[var(--foreground)]",
} as const;

export type BadgeVariant = keyof typeof BADGE_VARIANTS;

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant | null;
}

export function Badge({ className, variant, ...props }: BadgeProps) {
  const resolvedVariant = variant ?? "default";
  return <span className={cn(BADGE_BASE, BADGE_VARIANTS[resolvedVariant], className)} {...props} />;
}
