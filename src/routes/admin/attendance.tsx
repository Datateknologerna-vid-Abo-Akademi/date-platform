import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/attendance")({
  loader: ({ context }) => {
    const perms = context.adminAccess.permissions;
    return {
      canViewEvents: perms.includes("attendance.event.view"),
      canViewPolls: perms.includes("attendance.poll.view"),
      canViewGuests: perms.includes("attendance.non_member.view"),
    };
  },
  component: AdminAttendanceLayout,
});

function AdminAttendanceLayout() {
  return <Outlet />;
}
