import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/booking")({
  loader: ({ context }) => {
    const perms = context.adminAccess.permissions;
    return {
      canViewRooms: perms.includes("booking.room.view") || perms.includes("booking.closure.view"),
      canViewBookings: perms.includes("booking.booking.view"),
      canViewClosures: perms.includes("booking.closure.view"),
      canViewSettings: perms.includes("booking.settings.view"),
    };
  },
  component: AdminBookingLayout,
});

function AdminBookingLayout() {
  return <Outlet />;
}
