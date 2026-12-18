import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import * as React from "react";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { submitHarassmentReportFn } from "@/features/harassment/server-fns";
import { HARASSMENT_MAX_LENGTH } from "@/features/harassment/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

function harassmentRateLimitedMessage(locale: string): string {
  if (locale === "en") return "Too many submissions. Please try again later.";
  if (locale === "fi") return "Liian monta ilmoitusta. Yritä uudelleen myöhemmin.";
  return "För många inskickade anmälningar. Försök igen senare.";
}

export const Route = createFileRoute("/social/harassment")({
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Trakasserianmälan", en: "Harassment report", fi: "Häirintäilmoitus" },
      matches,
    ),
  component: HarassmentReportPage,
});

function HarassmentReportPage() {
  const { association, turnstileSiteKey } = rootRouteApi.useLoaderData();
  const locale = getActiveLocale();
  const [email, setEmail] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [consent, setConsent] = React.useState(false);
  const [submitted, setSubmitted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [busy, setBusy] = React.useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (email.trim() && !consent) {
      setError(m.harassment_consent_required());
      return;
    }
    setBusy(true);
    try {
      const result = await submitHarassmentReportFn({
        data: { email, message, consent, turnstileToken: turnstileToken || undefined },
      });
      if (!result.ok) {
        setError(
          result.code === "rate_limited"
            ? harassmentRateLimitedMessage(locale)
            : result.code === "captcha_failed"
              ? m.form_captcha_failed()
              : result.code === "validation_failed"
                ? m.harassment_validation_error()
                : m.harassment_error(),
        );
        return;
      }
      setSubmitted(true);
      setEmail("");
      setMessage("");
      setConsent(false);
    } catch {
      setError(m.harassment_error());
    } finally {
      setBusy(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  const isImpuls = association.harassmentCopyVariant === "impuls";
  const title = isImpuls ? m.harassment_title_impuls() : m.harassment_title();
  const intro = isImpuls
    ? m.harassment_intro_impuls()
    : m.harassment_intro({ association: association.name, short: association.shortName });

  return (
    <Card className="mx-auto max-w-xl">
      <CardHeader>
        <h1 className="flex items-start gap-2 text-xl font-semibold leading-snug tracking-tight">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{title}</span>
        </h1>
        <CardDescription>{intro}</CardDescription>
      </CardHeader>
      <CardContent>
        {submitted ? (
          <p role="status" className="text-sm font-medium text-[var(--success)]">
            {m.harassment_thanks()}
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="hr-email" className="text-sm font-medium">
                {m.harassment_email_optional()}
              </label>
              <Input
                id="hr-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="hr-msg" className="text-sm font-medium">
                {m.harassment_details_label()}
              </label>
              <textarea
                id="hr-msg"
                required
                maxLength={HARASSMENT_MAX_LENGTH}
                rows={6}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                required={email.trim().length > 0}
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                {m.harassment_consent()}{" "}
                <a
                  className="underline"
                  href="/pages/registerbeskrivning/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {m.register_terms()}
                </a>
              </span>
            </label>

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

            <Button type="submit" disabled={busy}>
              {busy ? "..." : m.harassment_submit()}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
