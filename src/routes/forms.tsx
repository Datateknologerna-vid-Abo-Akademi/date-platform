import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { MessageSquare } from "lucide-react";
import * as React from "react";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getFeedbackIntroFn, submitFeedbackFn } from "@/features/feedback/server-fns";
import { FEEDBACK_MAX_LENGTH } from "@/features/feedback/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

function feedbackRateLimitedMessage(locale: string): string {
  if (locale === "en") return "Too many submissions. Please try again later.";
  if (locale === "fi") return "Liian monta palautetta. Yritä uudelleen myöhemmin.";
  return "För många inskickade svar. Försök igen senare.";
}

export const Route = createFileRoute("/forms")({
  loader: () => getFeedbackIntroFn(),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Respons", en: "Feedback", fi: "Palaute" }, matches),
  component: FeedbackFormPage,
});

function FeedbackFormPage() {
  const settings = Route.useLoaderData();
  const { turnstileSiteKey } = rootRouteApi.useLoaderData();
  const locale = getActiveLocale();
  const intro = pickLocalizedText(
    { sv: settings.introTextSv, en: settings.introTextEn, fi: settings.introTextFi },
    locale,
  );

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
      setError(m.feedback_consent_required());
      return;
    }
    setBusy(true);
    try {
      const result = await submitFeedbackFn({
        data: { email, message, consent, turnstileToken: turnstileToken || undefined },
      });
      if (!result.ok) {
        setError(
          result.code === "rate_limited"
            ? feedbackRateLimitedMessage(locale)
            : result.code === "captcha_failed"
              ? m.form_captcha_failed()
              : result.code === "validation_failed"
                ? m.feedback_validation_error()
                : m.feedback_error(),
        );
        return;
      }
      setSubmitted(true);
      setEmail("");
      setMessage("");
      setConsent(false);
    } catch {
      setError(m.feedback_error());
    } finally {
      setBusy(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  return (
    <Card className="mx-auto max-w-xl">
      <CardHeader>
        <h1 className="flex items-center gap-2 text-xl font-semibold leading-none tracking-tight">
          <MessageSquare className="h-5 w-5" />
          {m.feedback_title()}
        </h1>
        <CardDescription>{intro}</CardDescription>
      </CardHeader>
      <CardContent>
        {submitted ? (
          <p role="status" className="text-sm font-medium text-[var(--success)]">
            {m.feedback_thanks()}
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="fb-email" className="text-sm font-medium">
                {m.feedback_email_optional()}
              </label>
              <Input
                id="fb-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="fb-msg" className="text-sm font-medium">
                {m.feedback_message_label({ max: String(FEEDBACK_MAX_LENGTH) })}
              </label>
              <textarea
                id="fb-msg"
                required
                maxLength={FEEDBACK_MAX_LENGTH}
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                {m.feedback_consent()}{" "}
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

            {error ? <p className="text-sm text-[var(--destructive)]">{error}</p> : null}

            <Button type="submit" disabled={busy}>
              {busy ? "..." : m.feedback_submit()}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
