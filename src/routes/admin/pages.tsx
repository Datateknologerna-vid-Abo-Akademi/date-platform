import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/pages")({
  component: AdminPagesLayout,
});

function AdminPagesLayout() {
  return <Outlet />;
}
