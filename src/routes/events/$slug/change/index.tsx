import { createFileRoute, getRouteApi, Link, notFound, redirect } from "@tanstack/react-router";
import * as React from "react";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getEventManagementRequestFn, requestManagementLinkFn } from "@/features/events/server-fns";
import { formatRegistrationDeadline } from "@/features/events/validation";
import { m } from "@/paraglide/messages";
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
  const { turnstileSiteKey } = rootRouteApi.useLoaderData();
  const locale = getActiveLocale();
  const event = context.event;
  const eventTitle = event
    ? pickLocalizedText({ sv: event.titleSv, en: event.titleEn, fi: event.titleFi }, locale)
    : "";
  const [email, setEmail] = React.useState("");
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);

  const closedText =
    locale === "en"
      ? "It is no longer possible to change or cancel a registration for this event. Contact the board if you need help with your registration."
      : locale === "fi"
        ? "Tämän tapahtuman ilmoittautumisen muokkaaminen tai peruminen ei ole enää mahdollista. Ota yhteyttä hallitukseen, jos tarvitset apua ilmoittautumisesi kanssa."
        : "Det går inte längre att ändra eller avanmäla anmälan för det här evenemanget. Kontakta styrelsen om du behöver hjälp med din anmälan.";
  const genericError =
    locale === "en"
      ? "Could not send the link. Try again."
      : locale === "fi"
        ? "Linkin lähettäminen epäonnistui. Yritä uudelleen."
        : "Det gick inte att skicka länken. Försök igen.";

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
              ? locale === "en"
                ? "Too many requests right now. Try again later."
                : locale === "fi"
                  ? "Liian monta pyyntöä juuri nyt. Yritä myöhemmin uudelleen."
                  : "För många förfrågningar just nu. Försök igen om en stund."
              : result.code === "closed"
                ? closedText
                : result.code === "login_required"
                  ? locale === "en"
                    ? "You need to log in to manage a registration for this event."
                    : locale === "fi"
                      ? "Kirjaudu sisään hallinnoidaksesi tämän tapahtuman ilmoittautumista."
                      : "Du måste logga in för att hantera din anmälan till detta evenemang."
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
        <CardTitle>
          {locale === "en"
            ? "Manage your registration"
            : locale === "fi"
              ? "Hallinnoi ilmoittautumistasi"
              : "Hantera din anmälan"}
        </CardTitle>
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
            <p>
              {locale === "en"
                ? "If the address belongs to a registration, we have sent an email with a link. Check your inbox and spam folder."
                : locale === "fi"
                  ? "Jos osoite liittyy ilmoittautumiseen, olemme lähettäneet sähköpostilla linkin. Tarkista saapuneet ja roskaposti."
                  : "Om adressen hör till en anmälan har vi skickat ett mejl med en länk. Kolla din inkorg och skräpposten."}
            </p>
            <p>
              {locale === "en"
                ? `The link works until ${formatRegistrationDeadline(context.deadline ?? "")}.`
                : locale === "fi"
                  ? `Linkki toimii ${formatRegistrationDeadline(context.deadline ?? "")} asti.`
                  : `Länken fungerar till ${formatRegistrationDeadline(context.deadline ?? "")}.`}
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm text-[var(--muted-foreground)]">
              {locale === "en"
                ? "Enter the email address you registered with. We will send a link you can use to change the details or cancel your registration."
                : locale === "fi"
                  ? "Syötä sähköpostiosoite, jolla ilmoittauduit. Lähetämme linkin, jolla voit muuttaa tietoja tai perua ilmoittautumisesi."
                  : "Ange e-postadressen som du anmälde dig med. Vi skickar en länk som du kan använda för att ändra uppgifterna eller avanmäla dig."}
            </p>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="manage-email" className="text-sm font-medium">
                  {locale === "en"
                    ? "Email used at signup"
                    : locale === "fi"
                      ? "Ilmoittautumisessa käytetty sähköposti"
                      : "E-postadress använd vid anmälan"}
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
                {submitting
                  ? "..."
                  : locale === "en"
                    ? "Send link"
                    : locale === "fi"
                      ? "Lähetä linkki"
                      : "Skicka länken"}
              </Button>
            </form>
          </>
        )}

        <Link
          to="/events/$slug"
          params={{ slug }}
          className="inline-block text-xs font-medium text-[var(--assoc-link)] hover:underline"
        >
          {locale === "en"
            ? "Back to event"
            : locale === "fi"
              ? "Takaisin tapahtumaan"
              : "Tillbaka till evenemanget"}
        </Link>
      </CardContent>
    </Card>
  );
}
