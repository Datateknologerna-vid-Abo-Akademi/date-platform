import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/settings/groups")({
  component: AdminSettingsGroupsLayout,
});

function AdminSettingsGroupsLayout() {
  return <Outlet />;
}
