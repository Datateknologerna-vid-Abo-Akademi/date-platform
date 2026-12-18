import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/harassment")({
  loader: ({ context }) => {
    const perms = context.adminAccess.permissions;
    return {
      canViewReports: perms.includes("harassment.report.view"),
      canManageRecipients: perms.includes("harassment.recipient.change"),
    };
  },
  component: AdminHarassmentLayout,
});

function AdminHarassmentLayout() {
  return <Outlet />;
}
