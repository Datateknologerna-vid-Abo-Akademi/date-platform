import { createFileRoute, redirect } from "@tanstack/react-router";
import { AdminAccessDenied } from "@/components/admin/admin-chrome";

export const Route = createFileRoute("/admin/settings/agent-access/")({
  loader: ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (permissions.has("agentaccess.client.view")) {
      throw redirect({ to: "/admin/settings/agent-access/clients" });
    }
    if (permissions.has("agentaccess.token.view")) {
      throw redirect({ to: "/admin/settings/agent-access/tokens" });
    }
    if (permissions.has("agentaccess.audit.view")) {
      throw redirect({ to: "/admin/settings/agent-access/audit" });
    }
    return null;
  },
  component: AdminAgentAccessIndexPage,
});

function AdminAgentAccessIndexPage() {
  return (
    <AdminAccessDenied
      variant="card"
      message="You do not have permission to view agent access settings."
    />
  );
}
