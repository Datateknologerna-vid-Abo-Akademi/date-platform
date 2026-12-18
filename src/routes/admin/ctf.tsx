import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/ctf")({
  component: AdminCtfLayout,
});

function AdminCtfLayout() {
  return <Outlet />;
}
