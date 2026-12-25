import { m } from "@/paraglide/messages";

export function BookingBoardContact({
  email,
  className = "text-sm leading-relaxed text-[var(--assoc-canvas-muted,var(--muted-foreground))]",
  linkClassName = "text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline",
}: {
  email?: string | null;
  className?: string;
  linkClassName?: string;
}) {
  const trimmedEmail = email?.trim() ?? "";

  if (!trimmedEmail) {
    return <p className={className}>{m.booking_contact_no_email()}</p>;
  }

  return (
    <p className={className}>
      {m.booking_contact_prefix()}{" "}
      <a href={`mailto:${trimmedEmail}`} className={linkClassName}>
        {trimmedEmail}
      </a>
      .
    </p>
  );
}
