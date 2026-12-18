import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/feedback")({
  loader: ({ context }) => {
    const perms = context.adminAccess.permissions;
    return {
      canViewSubmissions: perms.includes("feedback.submission.view"),
      canViewSettings: perms.includes("feedback.settings.change"),
    };
  },
  component: AdminFeedbackLayout,
});

function AdminFeedbackLayout() {
  return <Outlet />;
}
