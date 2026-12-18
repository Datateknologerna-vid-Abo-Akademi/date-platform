import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/members")({
  component: AdminMembersLayout,
});

function AdminMembersLayout() {
  return <Outlet />;
}
