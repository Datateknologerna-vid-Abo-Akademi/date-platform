import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/klotterplanket")({
  component: AdminKlotterplanketLayout,
});

function AdminKlotterplanketLayout() {
  return <Outlet />;
}
