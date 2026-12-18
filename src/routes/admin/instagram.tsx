import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/instagram")({
  component: AdminInstagramLayout,
});

function AdminInstagramLayout() {
  return <Outlet />;
}
