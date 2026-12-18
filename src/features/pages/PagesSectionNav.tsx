import { getRouteApi, Link } from "@tanstack/react-router";
import { FileText, Menu } from "lucide-react";
import { translateAdminPhrase } from "@/features/admin/copy";

const rootRouteApi = getRouteApi("__root__");

export type PagesWorkspaceSection = "pages" | "navigation";

export function PagesSectionNav({
  active,
  canViewPages,
  canViewNavigation,
}: {
  active: PagesWorkspaceSection;
  canViewPages: boolean;
  canViewNavigation: boolean;
}) {
  const { association } = rootRouteApi.useLoaderData();
  const items = [
    {
      key: "pages" as const,
      to: "/admin/pages" as const,
      label: translateAdminPhrase("Pages"),
      icon: FileText,
      show: canViewPages && association.features.pages,
    },
    {
      key: "navigation" as const,
      to: "/admin/navigation" as const,
      label: translateAdminPhrase("Header menu"),
      icon: Menu,
      show: canViewNavigation && association.features.navigation,
    },
  ].filter((item) => item.show);

  if (items.length < 2) return null;

  return (
    <nav
      aria-label={translateAdminPhrase("Pages and menu sections")}
      className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1"
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.key}
            to={item.to}
            search={{}}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              active === item.key
                ? "bg-[var(--foreground)] text-[var(--background)]"
                : "text-stone-600 hover:bg-stone-100"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
