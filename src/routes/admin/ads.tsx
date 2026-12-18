import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/ads")({
  component: AdminSponsorsLayout,
});

function AdminSponsorsLayout() {
  return <Outlet />;
}
