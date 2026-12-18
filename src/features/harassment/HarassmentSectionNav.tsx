import { Link } from "@tanstack/react-router";

export function HarassmentSectionNav({
  active,
  canViewReports,
  canManageRecipients,
}: {
  active: "reports" | "recipients";
  canViewReports: boolean;
  canManageRecipients: boolean;
}) {
  const items = [
    {
      key: "reports" as const,
      to: "/admin/harassment" as const,
      label: "Reports",
      show: canViewReports,
    },
    {
      key: "recipients" as const,
      to: "/admin/harassment/recipients" as const,
      label: "Recipients",
      show: canManageRecipients,
    },
  ].filter((item) => item.show);
  if (items.length < 2) return null;
  return (
    <nav
      aria-label="Harassment sections"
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
