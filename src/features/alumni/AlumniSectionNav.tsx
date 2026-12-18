import { Link } from "@tanstack/react-router";
import { translateAdminPhrase } from "@/features/admin/copy";

export function AlumniSectionNav({
  active,
  canViewRecipients,
  canViewSubmissions,
}: {
  active: "recipients" | "submissions";
  canViewRecipients: boolean;
  canViewSubmissions: boolean;
}) {
  const items = [
    {
      key: "recipients" as const,
      to: "/admin/alumni" as const,
      label: "Mailing list",
      show: canViewRecipients,
    },
    {
      key: "submissions" as const,
      to: "/admin/alumni/submissions" as const,
      label: "Submissions",
      show: canViewSubmissions,
    },
  ].filter((item) => item.show);
  if (items.length < 2) return null;
  return (
    <nav
      aria-label={translateAdminPhrase("Alumni sections")}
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
          {translateAdminPhrase(item.label)}
        </Link>
      ))}
    </nav>
  );
}
