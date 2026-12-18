import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/functionaries")({
  loader: ({ context }) => {
    const perms = context.adminAccess.permissions;
    return {
      canViewRoles: perms.includes("functionaries.role.view"),
      canViewAssignments: perms.includes("functionaries.assignment.view"),
    };
  },
  component: AdminFunctionariesLayout,
});

function AdminFunctionariesLayout() {
  return <Outlet />;
}
