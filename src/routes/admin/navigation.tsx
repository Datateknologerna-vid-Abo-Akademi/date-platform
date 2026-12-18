import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/navigation")({
  component: AdminNavigationLayout,
});

function AdminNavigationLayout() {
  return <Outlet />;
}
