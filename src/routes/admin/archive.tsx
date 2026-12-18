import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/archive")({
  component: AdminArchiveLayout,
});

function AdminArchiveLayout() {
  return <Outlet />;
}
