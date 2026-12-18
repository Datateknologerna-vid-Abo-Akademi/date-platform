import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/settings/agent-access")({
  component: AdminAgentAccessLayout,
});

function AdminAgentAccessLayout() {
  return <Outlet />;
}
