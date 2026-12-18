import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { NewsFullArticle } from "@/components/news/NewsContent";
import { NewsPagination, newsPaginationLinkClass } from "@/components/news/NewsPagination";
import { listPublishedNewsByAuthorFn } from "@/features/pages/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/news/author/$author")({
  validateSearch: (search: Record<string, unknown>): { page?: number } => {
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    return Number.isFinite(rawPage) && rawPage >= 2 ? { page: Math.floor(rawPage) } : {};
  },
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: ({ params, deps }) =>
    listPublishedNewsByAuthorFn({
      data: { author: params.author, page: deps.page },
    }),
  head: ({ loaderData, params, matches }) => {
    const authorName = loaderData?.posts[0]?.authorName || params.author;
    if (!authorName) {
      return buildLocalizedRouteHead({ sv: "Nyheter", en: "News", fi: "Uutiset" }, matches);
    }
    const locale = getActiveLocale();
    const title =
      locale === "en"
        ? `News by ${authorName}`
        : locale === "fi"
          ? `Uutiset: ${authorName}`
          : `Nyheter av ${authorName}`;
    return {
      meta: buildOgMetaTags({
        title,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: NewsAuthorArchivePage,
});

function NewsAuthorArchivePage() {
  const { association } = rootRouteApi.useLoaderData();
  const archive = Route.useLoaderData();
  const { author: authorParam } = Route.useParams();
  const locale = getActiveLocale();
  const { posts, page, totalPages } = archive;
  const isDarkSurface = Boolean(association.palette.isDarkSurface);

  const authorHeading = posts[0]?.authorName || authorParam;

  return (
    <div className="mx-auto max-w-[50rem] space-y-4">
      <Link
        to="/news"
        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {m.nav_news()}
      </Link>
      {posts.length === 0 ? (
        <h1 className="text-3xl font-medium leading-tight sm:text-[2.5rem]">
          {m.news_no_articles()}
        </h1>
      ) : (
        <>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{authorHeading}</h1>
          <div className="space-y-5">
            {posts.map((post) => {
              const title = pickLocalizedText(
                { sv: post.titleSv, en: post.titleEn, fi: post.titleFi },
                locale,
              );
              const body = pickLocalizedText(
                { sv: post.bodySv, en: post.bodyEn, fi: post.bodyFi },
                locale,
              );
              return (
                <NewsFullArticle
                  key={post.id}
                  title={title}
                  body={body}
                  publishedAt={post.publishedAt}
                  authorName={post.authorName}
                  authorUsername={post.authorUsername}
                  locale={locale}
                  titleShine={post.titleShine}
                  titleShineEnabled={association.features.titleShine}
                  isDarkSurface={isDarkSurface}
                  headingLevel="h2"
                />
              );
            })}
          </div>
        </>
      )}
      <NewsPagination
        page={page}
        totalPages={totalPages}
        renderLink={(targetPage, label, ariaLabel) => (
          <Link
            key={targetPage}
            to="/news/author/$author"
            params={{ author: authorParam }}
            search={targetPage > 1 ? { page: targetPage } : {}}
            aria-label={ariaLabel}
            className={newsPaginationLinkClass}
          >
            {label}
          </Link>
        )}
      />
    </div>
  );
}
