import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/alumni")({
  loader: ({ context }) => {
    const perms = context.adminAccess.permissions;
    return {
      canViewRecipients: perms.includes("alumni.recipient.view"),
      canViewSubmissions: perms.includes("alumni.submission.view"),
    };
  },
  component: AdminAlumniLayout,
});

function AdminAlumniLayout() {
  return <Outlet />;
}
