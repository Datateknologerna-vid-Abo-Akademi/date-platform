import { Link } from "@tanstack/react-router";

export function FeedbackSectionNav({
  active,
  canViewSubmissions,
  canViewSettings,
}: {
  active: "submissions" | "settings";
  canViewSubmissions: boolean;
  canViewSettings: boolean;
}) {
  const items = [
    {
      key: "submissions" as const,
      to: "/admin/feedback" as const,
      label: "Submissions",
      show: canViewSubmissions,
    },
    {
      key: "settings" as const,
      to: "/admin/feedback/settings" as const,
      label: "Settings",
      show: canViewSettings,
    },
  ].filter((item) => item.show);
  if (items.length < 2) return null;
  return (
    <nav
      aria-label="Feedback sections"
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
