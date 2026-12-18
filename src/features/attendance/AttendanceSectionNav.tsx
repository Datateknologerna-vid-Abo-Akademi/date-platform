import { Link } from "@tanstack/react-router";

export type AttendanceSectionKey = "events" | "polls" | "guests";

export function AttendanceSectionNav({
  active,
  canViewEvents,
  canViewPolls,
  canViewGuests,
}: {
  active: AttendanceSectionKey;
  canViewEvents: boolean;
  canViewPolls: boolean;
  canViewGuests: boolean;
}) {
  const items = [
    {
      key: "events" as const,
      to: "/admin/attendance" as const,
      label: "Events",
      show: canViewEvents,
    },
    {
      key: "polls" as const,
      to: "/admin/attendance/polls" as const,
      label: "Poll links",
      show: canViewPolls,
    },
    {
      key: "guests" as const,
      to: "/admin/attendance/guests" as const,
      label: "Guests",
      show: canViewGuests,
    },
  ].filter((item) => item.show);
  if (items.length < 2) return null;
  return (
    <nav
      aria-label="Attendance sections"
      className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1"
    >
      {items.map((item) => (
        <Link
          key={item.key}
          to={item.to}
          search={{}}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
            active === item.key
              ? "bg-[var(--foreground)] text-[var(--background)]"
              : "text-stone-600 hover:bg-stone-100"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
