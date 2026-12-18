import { Link } from "@tanstack/react-router";

export type FunctionariesSection = "roles" | "assignments" | "history";

export function FunctionariesSectionNav({
  active,
  canViewRoles,
  canViewAssignments,
}: {
  active: FunctionariesSection;
  canViewRoles: boolean;
  canViewAssignments: boolean;
}) {
  const items = [
    {
      key: "roles" as const,
      to: "/admin/functionaries" as const,
      label: "Roles",
      show: canViewRoles,
    },
    {
      key: "assignments" as const,
      to: "/admin/functionaries/assignments" as const,
      label: "Assignments",
      show: canViewAssignments,
    },
    {
      key: "history" as const,
      to: "/admin/functionaries/history" as const,
      label: "History",
      show: canViewAssignments,
    },
  ].filter((item) => item.show);
  if (items.length < 2) return null;
  return (
    <nav
      aria-label="Functionaries sections"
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
