import { createFileRoute, Link, notFound, redirect, useNavigate } from "@tanstack/react-router";
import { GraduationCap } from "lucide-react";
import * as React from "react";
import { RegisterConsent } from "@/components/forms/RegisterConsent";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getAlumniUpdateTokenFn, submitAlumniUpdateFn } from "@/features/alumni/server-fns";
import { m } from "@/paraglide/messages";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/alumni/update/$token")({
  remountDeps: ({ params }) => params,
  loader: async ({ params }) => {
    const result = await getAlumniUpdateTokenFn({ data: params.token });
    if (result.status === "disabled") {
      throw notFound();
    }
    if (result.status === "not_found") {
      throw redirect({ to: "/alumni/update" });
    }
    return { email: result.email };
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
  component: AlumniUpdateFormPage,
});

function AlumniUpdateFormPage() {
  const { email } = Route.useLoaderData();
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const [firstName, setFirstName] = React.useState("");
  const [lastName, setLastName] = React.useState("");
  const [phoneNumber, setPhoneNumber] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [zip, setZip] = React.useState("");
  const [city, setCity] = React.useState("");
  const [country, setCountry] = React.useState("");
  const [yearOfAdmission, setYearOfAdmission] = React.useState("");
  const [employer, setEmployer] = React.useState("");
  const [workTitle, setWorkTitle] = React.useState("");
  const [tfifMembership, setTfifMembership] = React.useState("");
  const [newsletter, setNewsletter] = React.useState("");
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (
      ![
        firstName,
        lastName,
        phoneNumber,
        address,
        zip,
        city,
        country,
        yearOfAdmission,
        employer,
        workTitle,
        tfifMembership,
        newsletter,
      ].some((value) => value.trim())
    ) {
      setError(m.alumni_empty_update());
      return;
    }
    const consent = new FormData(event.currentTarget).has("consent");
    setBusy(true);
    try {
      const year = Number.parseInt(yearOfAdmission, 10);
      const result = await submitAlumniUpdateFn({
        data: {
          consent,
          token,
          firstName,
          lastName,
          phoneNumber,
          address,
          zip,
          city,
          country,
          yearOfAdmission: Number.isFinite(year) ? year : undefined,
          employer,
          workTitle,
          tfifMembership: tfifMembership || undefined,
          alumniNewsletterConsent: newsletter ? newsletter === "yes" : undefined,
        },
      });
      if (!result.ok) {
        if (result.code === "rate_limited") {
          setError(m.events_passcode_rate_limited());
          return;
        }
        if (result.code === "alumni_disabled") {
          setError(m.alumni_unavailable());
          return;
        }
        await navigate({ to: "/alumni/update", replace: true });
        return;
      }
      setSaved(true);
    } catch {
      setError(m.alumni_error());
    } finally {
      setBusy(false);
    }
  }

  if (saved)
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>{m.alumni_thanks()}</CardTitle>
          <CardDescription role="status">{m.alumni_saved()}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link to="/">{m.nav_home()}</Link>
        </CardContent>
      </Card>
    );
  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <GraduationCap className="h-5 w-5" />
          {m.alumni_update()}
        </CardTitle>
        <CardDescription>{email}</CardDescription>
        <p>{m.alumni_partial()}</p>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="update-first" className="text-sm font-medium">
                {m.common_first_name()}
              </label>
              <Input
                id="update-first"
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="update-last" className="text-sm font-medium">
                {m.common_last_name()}
              </label>
              <Input
                id="update-last"
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="update-phone" className="text-sm font-medium">
                {m.common_phone()}
              </label>
              <Input
                id="update-phone"
                value={phoneNumber}
                onChange={(event) => setPhoneNumber(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="update-address" className="text-sm font-medium">
                {m.common_address()}
              </label>
              <Input
                id="update-address"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="update-zip" className="text-sm font-medium">
                {m.common_postal_code()}
              </label>
              <Input id="update-zip" value={zip} onChange={(event) => setZip(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="update-city" className="text-sm font-medium">
                {m.common_city()}
              </label>
              <Input
                id="update-city"
                value={city}
                onChange={(event) => setCity(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="update-country" className="text-sm font-medium">
                {m.common_country()}
              </label>
              <Input
                id="update-country"
                value={country}
                onChange={(event) => setCountry(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="update-year" className="text-sm font-medium">
                {m.signup_year_of_admission()}
              </label>
              <Input
                id="update-year"
                type="number"
                value={yearOfAdmission}
                onChange={(event) => setYearOfAdmission(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="update-employer" className="text-sm font-medium">
                {m.alumni_employer()}
              </label>
              <Input
                id="update-employer"
                value={employer}
                onChange={(event) => setEmployer(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="update-work" className="text-sm font-medium">
                {m.alumni_work()}
              </label>
              <Input
                id="update-work"
                value={workTitle}
                onChange={(event) => setWorkTitle(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="update-tfif" className="text-sm font-medium">
                {m.alumni_tfif()}
              </label>
              <select
                id="update-tfif"
                value={tfifMembership}
                onChange={(event) => setTfifMembership(event.target.value)}
                className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
              >
                <option value="">{m.alumni_unchanged()}</option>
                <option value="ja">{m.alumni_yes()}</option>
                <option value="nej">{m.alumni_no()}</option>
                <option value="vet inte">{m.alumni_unknown()}</option>
              </select>
            </div>
            <label className="space-y-1.5 text-sm font-medium">
              {m.alumni_newsletter()}
              <select
                className="block h-9 w-full rounded-md border bg-transparent px-3"
                value={newsletter}
                onChange={(event) => setNewsletter(event.target.value)}
              >
                <option value="">{m.alumni_unchanged()}</option>
                <option value="yes">{m.alumni_yes()}</option>
                <option value="no">{m.alumni_no()}</option>
              </select>
            </label>
          </div>
          <RegisterConsent />
          {error ? (
            <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={busy}>
            {busy ? "..." : m.alumni_save()}
          </Button>
          <Link
            to="/"
            className="ml-3 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
          >
            {m.common_cancel()}
          </Link>
        </form>
      </CardContent>
    </Card>
  );
}
