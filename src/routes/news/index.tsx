import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { NewsListCard } from "@/components/news/NewsContent";
import { NewsPagination, newsPaginationLinkClass } from "@/components/news/NewsPagination";
import { AlbinsAngelsBadge } from "@/features/pages/AlbinsAngelsBadge";
import { listPublishedNewsDirectoryFn } from "@/features/pages/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/news/")({
  validateSearch: (search: Record<string, unknown>): { category?: string; page?: number } => {
    const out: { category?: string; page?: number } = {};
    if (typeof search.category === "string" && search.category.trim()) {
      out.category = search.category.trim();
    }
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) {
      out.page = Math.floor(rawPage);
    }
    return out;
  },
  loaderDeps: ({ search }) => ({ categorySlug: search.category, page: search.page ?? 1 }),
  loader: ({ deps }) =>
    listPublishedNewsDirectoryFn({
      data: { categorySlug: deps.categorySlug, page: deps.page },
    }).catch(() => ({
      posts: [],
      categories: [],
      activeCategory: null,
      page: 1,
      pageSize: 10,
      totalCount: 0,
      totalPages: 1,
    })),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Nyheter", en: "News", fi: "Uutiset" }, matches),
  component: NewsListPage,
});

function NewsListPage() {
  const { association } = rootRouteApi.useLoaderData();
  const directory = Route.useLoaderData();
  const search = Route.useSearch();
  const locale = getActiveLocale();
  const { posts, page, totalPages } = directory;
  const isDarkSurface = Boolean(association.palette.isDarkSurface);

  return (
    <div className="mx-auto max-w-[50rem]">
      <h1 className="sr-only">{m.nav_news()}</h1>
      <AlbinsAngelsBadge
        badges={association.branding.newsCategoryBadges}
        category={posts[0]?.categoryNameSv}
      />
      {posts.length === 0 ? (
        <h4 className="text-center text-2xl font-medium">{m.news_no_posts()}</h4>
      ) : (
        <div className="space-y-5">
          {posts.map((post) => (
            <NewsListCard
              key={post.id}
              post={post}
              locale={locale}
              titleShineEnabled={association.features.titleShine}
              isDarkSurface={isDarkSurface}
            />
          ))}
        </div>
      )}
      <NewsPagination
        page={page}
        totalPages={totalPages}
        renderLink={(targetPage, label, ariaLabel) => (
          <Link
            key={targetPage}
            to="/news"
            search={{
              ...(search.category ? { category: search.category } : {}),
              ...(targetPage > 1 ? { page: targetPage } : {}),
            }}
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
