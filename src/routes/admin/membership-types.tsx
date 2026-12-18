import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/membership-types")({
  component: AdminMembershipTypesLayout,
});

function AdminMembershipTypesLayout() {
  return <Outlet />;
}
