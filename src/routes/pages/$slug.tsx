import { createFileRoute, getRouteApi, notFound, redirect } from "@tanstack/react-router";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { getStaticPageFn } from "@/features/pages/server-fns";
import { toSafeCssBackgroundUrl } from "@/features/pages/validation";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildOgMetaTags, siteNameFromMatches } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/pages/$slug")({
  loader: async ({ params, location }) => {
    const result = await getStaticPageFn({ data: params.slug });
    if (result.status === "auth_required") {
      throw redirect({
        to: "/login",
        search: { redirect: location.pathname },
      });
    }
    if (result.status === "not_found" || !result.page) {
      throw notFound();
    }
    return result.page;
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
        type: "website",
        imageUrl: loaderData.backgroundImageUrl ?? undefined,
        imageAlt: pickLocalizedText(
          { sv: loaderData.titleSv, en: loaderData.titleEn, fi: loaderData.titleFi },
          getActiveLocale(),
        ),
      }),
    };
  },
  component: StaticPageView,
});

function StaticPageView() {
  const { association } = rootRouteApi.useLoaderData();
  const page = Route.useLoaderData();
  const locale = getActiveLocale();
  const title = pickLocalizedText({ sv: page.titleSv, en: page.titleEn, fi: page.titleFi }, locale);
  const body = pickLocalizedText({ sv: page.bodySv, en: page.bodyEn, fi: page.bodyFi }, locale);
  const hasExplicitHeading = /<h[1-3]\b/i.test(body);
  const surfaceClass = association.palette.isDarkSurface
    ? "bg-[var(--assoc-primary-light)] text-[#eaeaea]"
    : "assoc-light-panel bg-white text-zinc-900";
  const backgroundImageUrl = toSafeCssBackgroundUrl(page.backgroundImageUrl);

  return (
    <div className={backgroundImageUrl ? "relative min-h-[calc(100dvh-4rem)]" : undefined}>
      {backgroundImageUrl ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ clipPath: "inset(0)" }}
        >
          <img
            src={backgroundImageUrl}
            alt=""
            className="fixed inset-0 h-dvh w-full object-cover"
          />
        </div>
      ) : null}
      <div className="relative mx-auto w-full max-w-6xl px-3 py-6 sm:px-6 sm:py-8">
        <div className={`mx-auto max-w-[800px] rounded-[5px] p-5 shadow-sm sm:p-7 ${surfaceClass}`}>
          {!hasExplicitHeading ? <h1 className="sr-only">{title}</h1> : null}
          <RichHtmlContent html={body} />
        </div>
      </div>
    </div>
  );
}
