import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { GraduationCap } from "lucide-react";
import * as React from "react";
import { RegisterConsent } from "@/components/forms/RegisterConsent";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { submitAlumniSignupFn } from "@/features/alumni/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const ALREADY_REGISTERED_COPY = {
  sv: "Den här e-postadressen är redan registrerad i alumnregistret. Använd uppdateringsformuläret för att ändra dina uppgifter.",
  en: "This email address is already registered in the alumni directory. Use the update form to change your details.",
  fi: "Tämä sähköpostiosoite on jo rekisteröity alumnirekisteriin. Käytä päivityslomaketta tietojesi muuttamiseen.",
} as const;

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/alumni/signup")({
  loader: async ({ parentMatchPromise }) => {
    const parentMatch = await parentMatchPromise;
    if (!parentMatch?.loaderData?.association.features.alumni) {
      throw notFound();
    }
    return null;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Alumnanmälan", en: "Alumni sign-up", fi: "Alumnirekisteröinti" },
      matches,
    ),
  component: AlumniSignupPage,
});

function AlumniSignupPage() {
  const { turnstileSiteKey } = rootRouteApi.useLoaderData();
  const [firstName, setFirstName] = React.useState("");
  const [lastName, setLastName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [phoneNumber, setPhoneNumber] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [zip, setZip] = React.useState("");
  const [city, setCity] = React.useState("");
  const [country, setCountry] = React.useState("Finland");
  const [yearOfAdmission, setYearOfAdmission] = React.useState("");
  const [employer, setEmployer] = React.useState("");
  const [workTitle, setWorkTitle] = React.useState("");
  const [tfifMembership, setTfifMembership] = React.useState("vet inte");
  const [newsletter, setNewsletter] = React.useState(false);
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const consent = new FormData(event.currentTarget).has("consent");
    setBusy(true);
    try {
      const year = Number.parseInt(yearOfAdmission, 10);
      const result = await submitAlumniSignupFn({
        data: {
          consent,
          firstName,
          lastName,
          email,
          phoneNumber,
          address,
          zip,
          city,
          country,
          yearOfAdmission: Number.isFinite(year) ? year : undefined,
          employer,
          workTitle,
          tfifMembership: tfifMembership as "ja" | "nej" | "vet inte",
          alumniNewsletterConsent: newsletter,
          turnstileToken: turnstileToken || undefined,
        },
      });
      if (!result.ok) {
        const locale = getActiveLocale();
        setError(
          result.code === "captcha_failed"
            ? m.form_captcha_failed()
            : result.code === "rate_limited"
              ? m.events_passcode_rate_limited()
              : result.code === "already_registered"
                ? (ALREADY_REGISTERED_COPY[locale] ?? ALREADY_REGISTERED_COPY.sv)
                : result.code === "alumni_disabled"
                  ? m.alumni_disabled()
                  : m.alumni_submit_error(),
        );
        return;
      }
      setDone(true);
    } catch {
      setError(m.alumni_submit_error());
    } finally {
      setBusy(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  if (done) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle>{m.alumni_thanks()}</CardTitle>
          <CardDescription>{m.alumni_submitted()}</CardDescription>
        </CardHeader>
        <CardContent className="flex gap-4">
          <Link to="/" className="text-sm font-semibold text-[var(--assoc-link)] hover:underline">
            {m.alumni_home()}
          </Link>
          <Link
            to="/alumni/update"
            className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
          >
            {m.alumni_later()}
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader>
        <h1 className="flex items-center gap-2 text-xl font-semibold leading-none tracking-tight">
          <GraduationCap className="h-5 w-5 shrink-0" />
          {m.alumni_signup()}
        </h1>
        <CardDescription>{m.alumni_intro()}</CardDescription>
        <Link
          className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
          to="/alumni/update"
        >
          {m.alumni_update()}
        </Link>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="alumni-first" className="text-sm font-medium">
                {m.common_first_name()}
              </label>
              <Input
                id="alumni-first"
                required
                maxLength={100}
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="alumni-last" className="text-sm font-medium">
                {m.common_last_name()}
              </label>
              <Input
                id="alumni-last"
                required
                maxLength={100}
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="alumni-email" className="text-sm font-medium">
                {m.common_email()}
              </label>
              <Input
                id="alumni-email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="alumni-phone" className="text-sm font-medium">
                {m.common_phone()}
              </label>
              <Input
                id="alumni-phone"
                maxLength={20}
                value={phoneNumber}
                onChange={(event) => setPhoneNumber(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="alumni-address" className="text-sm font-medium">
              {m.common_address()}
            </label>
            <Input
              id="alumni-address"
              maxLength={200}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="alumni-zip" className="text-sm font-medium">
                {m.common_postal_code()}
              </label>
              <Input
                id="alumni-zip"
                maxLength={20}
                value={zip}
                onChange={(event) => setZip(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="alumni-city" className="text-sm font-medium">
                {m.common_city()}
              </label>
              <Input
                id="alumni-city"
                maxLength={200}
                value={city}
                onChange={(event) => setCity(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="alumni-country" className="text-sm font-medium">
                {m.common_country()}
              </label>
              <Input
                id="alumni-country"
                maxLength={200}
                value={country}
                onChange={(event) => setCountry(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="alumni-year" className="text-sm font-medium">
                {m.signup_year_of_admission()}
              </label>
              <Input
                id="alumni-year"
                type="number"
                min={1900}
                max={3000}
                value={yearOfAdmission}
                onChange={(event) => setYearOfAdmission(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="alumni-employer" className="text-sm font-medium">
                {m.alumni_employer()}
              </label>
              <Input
                id="alumni-employer"
                maxLength={200}
                value={employer}
                onChange={(event) => setEmployer(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="alumni-work" className="text-sm font-medium">
                {m.alumni_work()}
              </label>
              <Input
                id="alumni-work"
                maxLength={200}
                value={workTitle}
                onChange={(event) => setWorkTitle(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="alumni-tfif" className="text-sm font-medium">
                {m.alumni_tfif()}
              </label>
              <select
                id="alumni-tfif"
                value={tfifMembership}
                onChange={(event) => setTfifMembership(event.target.value)}
                className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
              >
                <option value="ja">{m.alumni_yes()}</option>
                <option value="nej">{m.alumni_no()}</option>
                <option value="vet inte">{m.alumni_unknown()}</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm sm:self-end sm:pb-2">
              <input
                type="checkbox"
                checked={newsletter}
                onChange={(event) => setNewsletter(event.target.checked)}
              />
              <span>{m.alumni_newsletter()}</span>
            </label>
          </div>

          <RegisterConsent />
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            onToken={setTurnstileToken}
            resetKey={captchaReset}
          />

          {error ? (
            <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={busy}>
            {busy ? "..." : m.alumni_submit()}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
