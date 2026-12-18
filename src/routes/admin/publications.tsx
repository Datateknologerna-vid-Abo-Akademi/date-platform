import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/publications")({
  component: AdminPublicationsLayout,
});

function AdminPublicationsLayout() {
  return <Outlet />;
}
