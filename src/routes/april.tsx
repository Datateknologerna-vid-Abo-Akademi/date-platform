import { createFileRoute, notFound } from "@tanstack/react-router";
import { KkAprilFoolsPage } from "@/components/home/KkAprilFoolsPage";
import { getHomepageDataFn } from "@/features/events/server-fns";
import { Route as RootRoute } from "./__root";

export const Route = createFileRoute("/april")({
  loader: async ({ parentMatchPromise }) => {
    const parentMatch = await parentMatchPromise;
    if (!parentMatch?.loaderData?.association.features.aprilFools) {
      throw notFound();
    }
    return getHomepageDataFn();
  },
  head: () => ({
    meta: [{ title: "April" }],
  }),
  component: AprilFoolsRoute,
});

function AprilFoolsRoute() {
  const { news, events, ads, nowMs } = Route.useLoaderData();
  const rootData = RootRoute.useLoaderData();
  return (
    <KkAprilFoolsPage
      association={rootData.association}
      news={news}
      events={events}
      ads={ads}
      nowMs={nowMs}
      navItems={rootData.navItems}
      isAuthenticated={Boolean(rootData.currentUser)}
    />
  );
}
