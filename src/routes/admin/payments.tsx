import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/payments")({
  component: AdminPaymentsLayout,
});

function AdminPaymentsLayout() {
  return <Outlet />;
}
