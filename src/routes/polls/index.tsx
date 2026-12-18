import { createFileRoute, Link } from "@tanstack/react-router";
import { Vote } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { listPublishedPollsFn } from "@/features/polls/server-fns";
import { formatPollRestriction, isPollClosed } from "@/features/polls/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/polls/")({
  loader: async () => ({
    polls: await listPublishedPollsFn().catch(() => []),
    nowMs: Date.now(),
  }),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Omröstningar", en: "Polls", fi: "Äänestykset" }, matches),
  component: PollsIndexPage,
});

function PollsIndexPage() {
  const { polls, nowMs } = Route.useLoaderData();
  const locale = getActiveLocale();
  const now = new Date(nowMs);

  return (
    <div className="space-y-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
        <Vote className="h-6 w-6" />
        {m.nav_polls()}
      </h1>
      {polls.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-[var(--muted-foreground)]">
            {m.polls_empty()}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {polls.map((poll) => {
            const closed = isPollClosed(poll, now);
            return (
              <Link key={poll.id} to="/polls/$pollId" params={{ pollId: poll.id }}>
                <Card className="h-full transition-shadow hover:shadow-md">
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base">
                        {pickLocalizedText(
                          { sv: poll.questionSv, en: poll.questionEn, fi: poll.questionFi },
                          locale,
                        )}
                      </CardTitle>
                      <Badge variant={closed ? "secondary" : "default"}>
                        {closed ? m.polls_closed() : m.polls_open()}
                      </Badge>
                    </div>
                    <CardDescription>
                      {m.polls_eligibility({
                        restriction: formatPollRestriction(poll.restriction, locale),
                      })}
                    </CardDescription>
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
