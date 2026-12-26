import type { HomepageLayoutVariant } from "@associations/schema";
import { resolveHeroAboutParagraphs } from "@associations/visibility";
import { createFileRoute, getRouteApi, redirect } from "@tanstack/react-router";
import { BookOpen, MessageSquare, ShieldAlert, Sparkles, Users, Vote } from "lucide-react";
import { type ComponentType, lazy, Suspense } from "react";
import {
  AssociationHomepage,
  type HomepageLayoutProps,
  type HomepageQuickLink,
} from "@/components/home/AssociationHomepage";
import associationHomepageCss from "@/components/home/association-homepage.css?url";
import { getHomepageDataFn } from "@/features/events/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import homepageCarouselsCss from "@/styles/homepage-carousels.css?url";

const LazyKkAprilFoolsPage = lazy(() =>
  import("@/components/home/KkAprilFoolsPage").then((mod) => ({ default: mod.KkAprilFoolsPage })),
);

/**
 * Registry of modular homepage layout variants.
 * To add a new association-specific homepage fork:
 *   1. Add the variant key to `HomepageLayoutVariantSchema` in `associations/schema.ts`.
 *   2. Register its component here.
 *   3. Set `homepage.layout` in that association's config file.
 */
const HOMEPAGE_LAYOUTS: Record<HomepageLayoutVariant, ComponentType<HomepageLayoutProps>> = {
  editorial: AssociationHomepage,
};

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/")({
  loader: async ({ location }) => {
    const data = await getHomepageDataFn();
    if (data.redirectTo) {
      throw redirect({ href: `${data.redirectTo}${location.searchStr ?? ""}` });
    }
    return data;
  },
  head: () => ({
    links: [
      { rel: "stylesheet", href: associationHomepageCss },
      { rel: "stylesheet", href: homepageCarouselsCss },
    ],
  }),
  component: HomePage,
});

function HomePage() {
  const { association, isAprilFools, navItems, currentUser } = rootRouteApi.useLoaderData();
  const rootSearch = rootRouteApi.useSearch();
  const data = Route.useLoaderData();
  const locale = getActiveLocale();

  if (association.features.aprilFools && (rootSearch.april === "1" || isAprilFools)) {
    return (
      <Suspense fallback={null}>
        <LazyKkAprilFoolsPage
          association={association}
          news={data.news}
          events={data.events}
          ads={data.ads}
          nowMs={data.nowMs}
          navItems={navItems}
          isAuthenticated={Boolean(currentUser)}
        />
      </Suspense>
    );
  }

  const aboutParagraphs = resolveHeroAboutParagraphs(association.hero, locale);

  const quickLinks: HomepageQuickLink[] = [
    {
      to: "/polls",
      label: m.nav_polls(),
      icon: Vote,
      enabled: association.features.polls,
    },
    {
      to: "/publications",
      label: m.nav_publications(),
      icon: BookOpen,
      enabled: association.features.publications,
    },
    {
      to: "/members/functionaries",
      label: m.nav_functionaries(),
      icon: Users,
      enabled: association.features.functionaries,
    },
    {
      to: "/klotterplanket",
      label: "Klotterplanket",
      icon: MessageSquare,
      enabled: association.features.klotterplanket,
    },
    {
      to: "/lucia",
      label: "Lucia",
      icon: Sparkles,
      enabled: association.features.lucia,
    },
    {
      to: "/forms",
      label: m.nav_feedback(),
      icon: MessageSquare,
      enabled: association.features.feedback,
    },
    {
      to: "/social/harassment",
      label: m.nav_harassment(),
      icon: ShieldAlert,
      enabled: association.features.harassment,
    },
  ]
    .filter((item) => item.enabled)
    .map(({ to, label, icon }) => ({ to, label, icon }));

  const LayoutComponent = HOMEPAGE_LAYOUTS[association.homepage.layout];

  return (
    <LayoutComponent
      association={association}
      locale={locale}
      data={data}
      aboutParagraphs={aboutParagraphs}
      quickLinks={quickLinks}
    />
  );
}
