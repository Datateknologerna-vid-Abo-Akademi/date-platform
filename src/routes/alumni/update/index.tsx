import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import * as React from "react";
import { RegisterConsent } from "@/components/forms/RegisterConsent";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requestAlumniUpdateFn } from "@/features/alumni/server-fns";
import { m } from "@/paraglide/messages";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/alumni/update/")({
  loader: async ({ parentMatchPromise }) => {
    const parentMatch = await parentMatchPromise;
    if (!parentMatch?.loaderData?.association.features.alumni) {
      throw notFound();
    }
    return null;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      {
        sv: "Uppdatera alumnuppgifter",
        en: "Update alumni details",
        fi: "Päivitä alumnitiedot",
      },
      matches,
      { noIndex: true },
    ),
  component: AlumniUpdateRequestPage,
});

function AlumniUpdateRequestPage() {
  const { turnstileSiteKey } = rootRouteApi.useLoaderData();
  const [email, setEmail] = React.useState("");
  const [token, setToken] = React.useState("");
  const [resetKey, setResetKey] = React.useState(0);
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const consent = new FormData(event.currentTarget).has("consent");
    setBusy(true);
    try {
      const result = await requestAlumniUpdateFn({
        data: { consent, email, turnstileToken: token || undefined },
      });
      if (!result.ok) {
        setError(
          result.code === "captcha_failed"
            ? m.form_captcha_failed()
            : result.code === "rate_limited"
              ? m.events_passcode_rate_limited()
              : result.code === "alumni_disabled"
                ? m.alumni_unavailable()
                : m.alumni_link_error(),
        );
        return;
      }
      setSent(true);
    } catch {
      setError(m.alumni_link_error());
    } finally {
      setBusy(false);
      setToken("");
      setResetKey((key) => key + 1);
    }
  }

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <h1 className="flex items-center gap-2 text-xl font-semibold leading-none tracking-tight">
          <Mail className="h-5 w-5 shrink-0" />
          {m.alumni_update()}
        </h1>
        <CardDescription>{m.alumni_request()}</CardDescription>
        <Link
          className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          to="/alumni/signup"
        >
          {m.alumni_signup()}
        </Link>
      </CardHeader>
      <CardContent>
        {sent ? (
          <div className="space-y-4">
            <p role="status" className="text-sm font-medium">
              {m.alumni_sent()}
            </p>
            <Link to="/" className="text-sm font-semibold text-[var(--assoc-link)] hover:underline">
              {m.alumni_home()}
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="alumni-update-email" className="text-sm font-medium">
                {m.common_email()}
              </label>
              <Input
                id="alumni-update-email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <RegisterConsent />
            <TurnstileWidget resetKey={resetKey} siteKey={turnstileSiteKey} onToken={setToken} />
            {error ? (
              <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
                {error}
              </p>
            ) : null}
            <Button type="submit" disabled={busy}>
              {busy ? "..." : m.alumni_send()}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
