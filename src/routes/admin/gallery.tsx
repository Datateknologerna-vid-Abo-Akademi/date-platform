import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/gallery")({
  component: AdminGalleryLayout,
});

function AdminGalleryLayout() {
  return <Outlet />;
}
