import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/news")({
  component: AdminNewsLayout,
});

function AdminNewsLayout() {
  return <Outlet />;
}
