import { createFileRoute, getRouteApi, notFound, redirect } from "@tanstack/react-router";
import {
  PublicationIssueList,
  PublicationLoginGate,
  PublicationPasswordGate,
} from "@/features/publications/components/PublicationCollectionViews";
import { PublicationPdfViewer } from "@/features/publications/components/PublicationPdfViewer";
import { getPublicationCollectionFn } from "@/features/publications/server-fns";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/publications/$slug")({
  validateSearch: (search): { issue?: string; page?: number } => ({
    issue:
      typeof search.issue === "string" || typeof search.issue === "number"
        ? String(search.issue)
        : undefined,
    page:
      typeof search.page === "number" && Number.isSafeInteger(search.page) && search.page > 0
        ? search.page
        : undefined,
  }),
  loaderDeps: ({ search }) => ({ issue: search.issue }),
  remountDeps: ({ params, search }) => [params.slug, search.issue],
  loader: async ({ params, deps }) => {
    const result = await getPublicationCollectionFn({
      data: { slug: params.slug, issue: deps.issue },
    });
    const { slug, detail, issue } = result;
    if (detail.status === "not_found") throw notFound();
    if (slug !== params.slug)
      throw redirect({
        to: "/publications/$slug",
        params: { slug },
        search: { issue },
        replace: true,
      });
    const item = detail.items.find((row) => row.slug === issue);
    if (item?.redirectUrl) {
      const target = URL.parse(item.redirectUrl);
      if (!target || !["https:", "http:"].includes(target.protocol)) throw notFound();
      throw redirect({ href: target.href, reloadDocument: true });
    }
    return result;
  },
  head: ({ loaderData }) => {
    const detail = loaderData?.detail;
    const source =
      detail?.items.find((row) => row.slug === loaderData?.issue) ?? detail?.collection;
    if (!source) return {};
    const title = pickLocalizedText(
      { sv: source.titleSv, en: source.titleEn, fi: source.titleFi },
      getActiveLocale(),
    );
    const description = Array.from(source.description.trim().replace(/\s+/g, " "))
      .slice(0, 160)
      .join("");
    return {
      meta: [
        { title },
        ...(description
          ? [
              { name: "description", content: description },
              { property: "og:description", content: description },
              { name: "twitter:description", content: description },
            ]
          : []),
        { property: "og:title", content: title },
        { name: "twitter:title", content: title },
        { name: "twitter:card", content: source.coverUrl ? "summary_large_image" : "summary" },
        ...(source.coverUrl
          ? [
              { property: "og:image", content: source.coverUrl },
              { name: "twitter:image", content: source.coverUrl },
            ]
          : []),
      ],
    };
  },
  component: PublicationCollectionViewerPage,
});

function PublicationCollectionViewerPage() {
  const { association } = rootRouteApi.useLoaderData();
  const { slug, detail } = Route.useLoaderData();
  const { issue: requestedIssue, page = 1 } = Route.useSearch();
  const locale = getActiveLocale();

  if (detail.status === "login_required") {
    return <PublicationLoginGate slug={slug} requestedIssue={requestedIssue} />;
  }

  if (detail.status === "password_required" || !detail.collection) {
    return (
      <PublicationPasswordGate
        slug={slug}
        passwordTitle={"passwordTitle" in detail ? detail.passwordTitle : null}
        locale={locale}
      />
    );
  }

  const collectionTitle = pickLocalizedText(
    {
      sv: detail.collection.titleSv,
      en: detail.collection.titleEn,
      fi: detail.collection.titleFi,
    },
    locale,
  );
  const items = detail.items;
  const totalPages = Math.max(1, Math.ceil(items.length / 12));
  const currentPage = Math.min(page, totalPages);
  const activePub = items.find((item) => item.slug === requestedIssue);

  if (!activePub) {
    return (
      <PublicationIssueList
        slug={slug}
        collectionTitle={collectionTitle}
        collection={detail.collection}
        items={items}
        currentPage={currentPage}
        totalPages={totalPages}
        locale={locale}
      />
    );
  }

  return (
    <PublicationPdfViewer
      slug={slug}
      collectionTitle={collectionTitle}
      publication={activePub}
      currentPage={currentPage}
      isLight={association.palette.isLightCanvas}
      locale={locale}
    />
  );
}
