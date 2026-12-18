import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import * as React from "react";
import { RegisterConsent } from "@/components/forms/RegisterConsent";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getSignupOptionsFn, signupMemberFn } from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/signup")({
  loader: async () => ({
    ...(await getSignupOptionsFn()),
    defaultYear: new Date().getFullYear(),
  }),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Bli medlem", en: "Become a member", fi: "Liity jäseneksi" },
      matches,
      { noIndex: true },
    ),
  component: SignupPage,
});

function SignupPage() {
  const { association, turnstileSiteKey } = rootRouteApi.useLoaderData();
  const options = Route.useLoaderData();
  const defaultType = options.defaultType ?? "";
  const contactFields = [
    { name: "phone", label: m.common_phone(), autoComplete: "tel", maxLength: 30 },
    { name: "address", label: m.common_address(), autoComplete: "street-address", maxLength: 50 },
    {
      name: "postalCode",
      label: m.common_postal_code(),
      autoComplete: "postal-code",
      maxLength: 5,
    },
    { name: "country", label: m.common_country(), autoComplete: "country-name", maxLength: 30 },
  ].filter((field) =>
    options.fields.includes(field.name === "postalCode" ? "postal_code" : field.name),
  );
  const [username, setUsername] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [firstName, setFirstName] = React.useState("");
  const [lastName, setLastName] = React.useState("");
  const [city, setCity] = React.useState("");
  const [yearOfAdmission, setYearOfAdmission] = React.useState(String(options.defaultYear));
  const [membershipTypeName, setMembershipTypeName] = React.useState(defaultType);
  const [password, setPassword] = React.useState("");
  const [status, setStatus] = React.useState<{ kind: "success" | "error"; text: string } | null>(
    null,
  );
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);

  if (!association.features.membersSignup) {
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>{m.signup_disabled_title()}</CardTitle>
          <CardDescription>
            {m.signup_disabled_desc({ association: association.name })}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus(null);
    setSubmitting(true);

    try {
      const form = new FormData(event.currentTarget);
      const parsedYear = Number.parseInt(yearOfAdmission, 10);
      const result = await signupMemberFn({
        data: {
          consent: form.has("consent"),
          ...Object.fromEntries(contactFields.map(({ name }) => [name, form.get(name)])),
          username,
          email,
          firstName,
          lastName,
          city: city || undefined,
          membershipTypeName: membershipTypeName || undefined,
          yearOfAdmission: Number.isFinite(parsedYear) ? parsedYear : undefined,
          password,
          turnstileToken: turnstileToken || undefined,
        },
      });

      if (result.ok) {
        setStatus({
          kind: "success",
          text: m.signup_success(),
        });
      } else {
        const message =
          result.code === "duplicate_email"
            ? m.signup_duplicate_email()
            : result.code === "duplicate_username"
              ? m.signup_duplicate_username()
              : result.code === "rate_limited"
                ? m.events_passcode_rate_limited()
                : result.code === "captcha_failed"
                  ? m.form_captcha_failed()
                  : result.code === "invalid_membership_type"
                    ? m.signup_invalid_type()
                    : result.code === "signup_disabled"
                      ? m.signup_disabled_title()
                      : m.signup_generic_error();
        setStatus({ kind: "error", text: message });
      }
    } catch {
      setStatus({ kind: "error", text: m.signup_generic_error() });
    } finally {
      setSubmitting(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <h1 className="flex items-center gap-2 text-xl font-semibold leading-none tracking-tight">
          <UserPlus className="h-5 w-5" />
          {m.signup_title({ association: association.shortName })}
        </h1>
        <CardDescription>{m.signup_subtitle({ association: association.name })}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="signup-first" className="text-sm font-medium">
                {m.common_first_name()}
              </label>
              <Input
                id="signup-first"
                required
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="signup-last" className="text-sm font-medium">
                {m.common_last_name()}
              </label>
              <Input
                id="signup-last"
                required
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="signup-username" className="text-sm font-medium">
                {m.common_username()}
              </label>
              <Input
                id="signup-username"
                required
                spellCheck={false}
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="signup-email" className="text-sm font-medium">
                {m.common_email()}
              </label>
              <Input
                id="signup-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {contactFields.map((field) => (
              <div key={field.name} className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor={field.name}>
                  {field.label}
                </label>
                <Input
                  id={field.name}
                  name={field.name}
                  type={field.name === "phone" ? "tel" : "text"}
                  defaultValue={field.name === "country" ? "Finland" : ""}
                  autoComplete={field.autoComplete}
                  maxLength={field.maxLength}
                />
              </div>
            ))}
            <div className="space-y-1.5">
              <label htmlFor="signup-city" className="text-sm font-medium">
                {options.cityLabel === "Hemort" ? m.signup_hometown() : m.common_city()}
              </label>
              <Input
                id="signup-city"
                maxLength={30}
                autoComplete="address-level2"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="signup-year" className="text-sm font-medium">
                {m.signup_year_of_admission()}
              </label>
              <Input
                id="signup-year"
                type="number"
                min={1950}
                max={2100}
                value={yearOfAdmission}
                onChange={(e) => setYearOfAdmission(e.target.value)}
              />
            </div>
          </div>

          {options.membershipTypes.length > 0 ? (
            <div className="space-y-1.5">
              <label htmlFor="signup-type" className="text-sm font-medium">
                {m.signup_membership_type()}
              </label>
              <select
                id="signup-type"
                value={membershipTypeName}
                onChange={(e) => setMembershipTypeName(e.target.value)}
                className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
              >
                {options.membershipTypes.map((mt) => (
                  <option key={mt.name} value={mt.name}>
                    {mt.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="signup-password" className="text-sm font-medium">
              {m.auth_password_label()} (≥ 8)
            </label>
            <Input
              id="signup-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <RegisterConsent />
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            onToken={setTurnstileToken}
            resetKey={captchaReset}
          />

          {status ? (
            <p
              role="status"
              className={`text-sm font-medium ${
                status.kind === "error" ? "text-[var(--destructive)]" : "text-[var(--success)]"
              }`}
            >
              {status.text}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <Button type="submit" disabled={submitting}>
              {submitting ? "..." : m.signup_submit()}
            </Button>
            <Link
              to="/login"
              search={{ redirect: "/" }}
              className="text-xs font-medium text-[var(--assoc-link)] hover:underline"
            >
              {m.signup_already_member()} {m.auth_login_title()}
            </Link>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
