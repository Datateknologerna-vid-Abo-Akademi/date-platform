import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/polls")({
  component: AdminPollsLayout,
});

function AdminPollsLayout() {
  return <Outlet />;
}
