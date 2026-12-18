import { createFileRoute, getRouteApi, Link, notFound, redirect } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { NewsFullArticle } from "@/components/news/NewsContent";
import { AlbinsAngelsBadge } from "@/features/pages/AlbinsAngelsBadge";
import { resolveNewsSlugOrCategoryFn } from "@/features/pages/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildOgMetaTags, siteNameFromMatches } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/news/$slug")({
  loader: async ({ params }) => {
    const resolved = await resolveNewsSlugOrCategoryFn({ data: params.slug });
    if (resolved.kind === "category") {
      throw redirect({
        to: "/news",
        search: { category: resolved.categorySlug },
      });
    }
    if (resolved.kind !== "post") {
      throw notFound();
    }
    return resolved.post;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData) return {};
    return {
      meta: buildOgMetaTags({
        title: pickLocalizedText(
          { sv: loaderData.titleSv, en: loaderData.titleEn, fi: loaderData.titleFi },
          getActiveLocale(),
        ),
        description: pickLocalizedText(
          { sv: loaderData.bodySv, en: loaderData.bodyEn, fi: loaderData.bodyFi },
          getActiveLocale(),
        ),
        siteName: siteNameFromMatches(matches),
        type: "article",
      }),
    };
  },
  component: NewsArticlePage,
});

function NewsArticlePage() {
  const { association } = rootRouteApi.useLoaderData();
  const post = Route.useLoaderData();
  const locale = getActiveLocale();
  const title = pickLocalizedText({ sv: post.titleSv, en: post.titleEn, fi: post.titleFi }, locale);
  const body = pickLocalizedText({ sv: post.bodySv, en: post.bodyEn, fi: post.bodyFi }, locale);

  return (
    <div className="mx-auto max-w-[50rem] space-y-4">
      <Link
        to="/news"
        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {m.nav_news()}
      </Link>
      <AlbinsAngelsBadge
        badges={association.branding.newsCategoryBadges}
        category={post.categoryNameSv}
      />
      <NewsFullArticle
        title={title}
        body={body}
        publishedAt={post.publishedAt}
        authorName={post.authorName}
        authorUsername={post.authorUsername}
        locale={locale}
        titleShine={post.titleShine}
        titleShineEnabled={association.features.titleShine}
        isDarkSurface={Boolean(association.palette.isDarkSurface)}
        headingLevel="h1"
      />
    </div>
  );
}
