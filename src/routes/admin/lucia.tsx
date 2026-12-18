import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/lucia")({
  component: AdminLuciaLayout,
});

function AdminLuciaLayout() {
  return <Outlet />;
}
