import { createFileRoute, getRouteApi, Link, notFound, redirect } from "@tanstack/react-router";
import * as React from "react";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatRegistrationDeadline } from "@/features/events/display";
import { getEventManagementRequestFn, requestManagementLinkFn } from "@/features/events/server-fns";
import { m } from "@/paraglide/messages";
import { getValidAccountEmail } from "@/platform/email/placeholder";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/events/$slug/change/")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, location }) => {
    const context = await getEventManagementRequestFn({ data: { slug: params.slug } });
    if (context.status === "login_required") {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    if (context.status !== "ok" || !context.event || !context.deadline) {
      throw notFound();
    }
    return context;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      {
        sv: "Hantera anmälan",
        en: "Manage registration",
        fi: "Hallinnoi ilmoittautumista",
      },
      matches,
      { noIndex: true },
    ),
  component: EventManagementRequestPage,
});

function EventManagementRequestPage() {
  const context = Route.useLoaderData();
  const { slug } = Route.useParams();
  const { currentUser, turnstileSiteKey } = rootRouteApi.useLoaderData();
  const locale = getActiveLocale();
  const event = context.event;
  const eventTitle = event
    ? pickLocalizedText({ sv: event.titleSv, en: event.titleEn, fi: event.titleFi }, locale)
    : "";
  const [email, setEmail] = React.useState(
    currentUser ? (getValidAccountEmail(currentUser.email) ?? "") : "",
  );
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);

  const closedText = m.events_manage_closed();
  const genericError = m.events_manage_send_error();

  async function handleSubmit(eventSubmit: React.FormEvent<HTMLFormElement>) {
    eventSubmit.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await requestManagementLinkFn({
        data: { eventSlug: slug, email, turnstileToken: turnstileToken || undefined },
      });
      if (result.sent) {
        setSent(true);
      } else {
        setError(
          result.code === "captcha_failed"
            ? m.form_captcha_failed()
            : result.code === "rate_limited"
              ? m.events_manage_rate_limited()
              : result.code === "closed"
                ? closedText
                : result.code === "login_required"
                  ? m.events_manage_login_required()
                  : genericError,
        );
      }
    } catch {
      setError(genericError);
    } finally {
      setSubmitting(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>{m.events_manage_title()}</CardTitle>
        <CardDescription>
          <Link
            to="/events/$slug"
            params={{ slug }}
            className="font-medium text-[var(--assoc-link)] hover:underline"
          >
            {eventTitle}
          </Link>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!context.managementOpen ? (
          <p role="status" className="text-sm font-medium">
            {closedText}
          </p>
        ) : sent ? (
          <div role="status" className="space-y-2 text-sm">
            <p>{m.events_manage_sent_detail()}</p>
            <p>
              {m.events_manage_link_valid_until({
                deadline: formatRegistrationDeadline(context.deadline ?? ""),
              })}
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm text-[var(--muted-foreground)]">{m.events_manage_intro()}</p>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="manage-email" className="text-sm font-medium">
                  {m.events_manage_email_label()}
                </label>
                <Input
                  id="manage-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <TurnstileWidget
                siteKey={turnstileSiteKey}
                onToken={setTurnstileToken}
                resetKey={captchaReset}
              />
              {error ? (
                <p role="alert" className="text-sm text-[var(--destructive)]">
                  {error}
                </p>
              ) : null}
              <Button type="submit" disabled={submitting} className="w-full">
                {submitting ? "..." : m.events_manage_send_link()}
              </Button>
            </form>
          </>
        )}

        <Link
          to="/events/$slug"
          params={{ slug }}
          className="inline-block text-xs font-medium text-[var(--assoc-link)] hover:underline"
        >
          {m.events_back_to_event()}
        </Link>
      </CardContent>
    </Card>
  );
}
