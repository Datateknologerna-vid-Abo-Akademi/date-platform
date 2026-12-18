import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ArrowLeft, Trophy } from "lucide-react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { listPostMortemsFn } from "@/features/ctf/server-fns";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/ctf/post-mortem/")({
  loader: async ({ location }) => {
    const result = await listPostMortemsFn();
    if (result.status === "login_required") {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    return result.postMortems;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "CTF-postmortems", en: "CTF post-mortems", fi: "CTF-postmortemit" },
      matches,
    ),
  component: PostMortemIndexPage,
});

function PostMortemIndexPage() {
  const postMortems = Route.useLoaderData();
  const locale = getActiveLocale();

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        to="/ctf"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {locale === "en"
          ? "All CTF events"
          : locale === "fi"
            ? "Kaikki CTF-tapahtumat"
            : "Alla CTF-evenemang"}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Trophy className="h-6 w-6" />
          {locale === "en"
            ? "CTF post-mortems"
            : locale === "fi"
              ? "CTF-postmortemit"
              : "CTF-postmortems"}
        </h1>
      </div>

      {postMortems.length === 0 ? (
        <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-12 text-center text-sm text-[var(--muted-foreground)]">
          {locale === "en"
            ? "No published post-mortems yet."
            : locale === "fi"
              ? "Ei vielä julkaistuja post-mortemeja."
              : "Inga publicerade post-mortems ännu."}
        </p>
      ) : (
        <div className="space-y-3">
          {postMortems.map((postMortem) => (
            <Link
              key={postMortem.ctfId}
              to="/ctf/post-mortem/$slug"
              params={{ slug: postMortem.ctfSlug }}
              className="block"
            >
              <Card className="transition-colors hover:border-[var(--assoc-link)]">
                <CardHeader>
                  <CardTitle className="text-base">
                    {pickLocalizedText(
                      {
                        sv: postMortem.ctfTitle,
                        en: postMortem.ctfTitleEn,
                        fi: postMortem.ctfTitleFi,
                      },
                      locale,
                    )}
                  </CardTitle>
                  <CardDescription>
                    {postMortem.publishedAt
                      ? new Date(postMortem.publishedAt).toLocaleDateString(locale, {
                          timeZone: "Europe/Helsinki",
                        })
                      : ""}
                  </CardDescription>
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
