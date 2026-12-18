import { createFileRoute, Link } from "@tanstack/react-router";
import { Flag, LogIn, Trophy } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { listCtfEventsFn } from "@/features/ctf/server-fns";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/ctf/")({
  loader: async () => ({ ...(await listCtfEventsFn()), nowMs: Date.now() }),
  head: ({ matches }) => buildLocalizedRouteHead({ sv: "CTF", en: "CTF", fi: "CTF" }, matches),
  component: CtfIndexPage,
});

function CtfIndexPage() {
  const result = Route.useLoaderData();
  const locale = getActiveLocale();
  const text = {
    signInIntro:
      locale === "en"
        ? "Sign in to see the association's capture-the-flag events."
        : locale === "fi"
          ? "Kirjaudu sisään nähdäksesi yhdistyksen capture-the-flag-tapahtumat."
          : "Logga in för att se föreningens capture-the-flag-evenemang.",
    signIn: locale === "en" ? "Sign in" : locale === "fi" ? "Kirjaudu sisään" : "Logga in",
    noEvents:
      locale === "en"
        ? "No published CTF events yet."
        : locale === "fi"
          ? "Ei vielä julkaistuja CTF-tapahtumia."
          : "Inga publicerade CTF-evenemang ännu.",
    open: locale === "en" ? "Open" : locale === "fi" ? "Avoin" : "Öppen",
    closed: locale === "en" ? "Closed" : locale === "fi" ? "Suljettu" : "Stängd",
    postMortemsLink:
      locale === "en" ? "Post-mortems" : locale === "fi" ? "Jälkianalyysit" : "Post-mortem",
  };

  if (!result.authenticated) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Flag className="h-5 w-5" />
            CTF
          </CardTitle>
          <CardDescription>{text.signInIntro}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/login"
            search={{ redirect: "/ctf" }}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
          >
            <LogIn className="h-4 w-4" />
            {text.signIn}
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Flag className="h-6 w-6" />
          CTF
        </h1>
        <Link
          to="/ctf/post-mortem"
          className="inline-flex items-center gap-1.5 rounded-md border border-current/25 px-3 py-1.5 text-sm font-medium transition-colors hover:bg-current/10"
        >
          <Trophy className="h-4 w-4" />
          {text.postMortemsLink}
        </Link>
      </div>

      {result.events.length === 0 ? (
        <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-12 text-center text-sm text-[var(--muted-foreground)]">
          {text.noEvents}
        </p>
      ) : (
        <div className="space-y-3">
          {result.events.map((event) => {
            const open =
              new Date(event.startDate).getTime() <= result.nowMs &&
              new Date(event.endDate).getTime() >= result.nowMs;
            const title = pickLocalizedText(
              { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
              locale,
            );
            return (
              <Link key={event.id} to="/ctf/$slug" params={{ slug: event.slug }} className="block">
                <Card className="transition-colors hover:border-[var(--assoc-link)]">
                  <CardHeader className="flex-row items-center justify-between gap-3">
                    <div>
                      <CardTitle className="text-base">{title}</CardTitle>
                      <CardDescription>
                        {new Date(event.startDate).toLocaleDateString(locale, {
                          timeZone: "Europe/Helsinki",
                        })}{" "}
                        -{" "}
                        {new Date(event.endDate).toLocaleDateString(locale, {
                          timeZone: "Europe/Helsinki",
                        })}
                      </CardDescription>
                    </div>
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                      {open ? text.open : text.closed}
                    </span>
                  </CardHeader>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
