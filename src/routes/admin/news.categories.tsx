import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/news/categories")({
  component: AdminNewsCategoriesLayout,
});

function AdminNewsCategoriesLayout() {
  return <Outlet />;
}
