import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { confirmOwnEmailChangeFn } from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";
import "@/features/members/member-profile.css";

type VerifyEmailSearch = {
  token?: string;
};

export const Route = createFileRoute("/members/verify-email")({
  validateSearch: (search: Record<string, unknown>): VerifyEmailSearch => ({
    token:
      typeof search.token === "string" && search.token.trim() ? search.token.trim() : undefined,
  }),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      {
        sv: "Bekräfta e-postadress",
        en: "Verify email address",
        fi: "Vahvista sähköpostiosoite",
      },
      matches,
      { noIndex: true },
    ),
  component: VerifyEmailChangePage,
});

function VerifyEmailChangePage() {
  const { token } = Route.useSearch();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [confirmedEmail, setConfirmedEmail] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  async function handleConfirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const result = await confirmOwnEmailChangeFn({ data: { token } });
      if (!result.ok) {
        if (result.code === "wrong_account") {
          setErrorMessage(m.profile_verify_email_wrong_account());
        } else if (result.code === "email_taken") {
          setErrorMessage(m.profile_verify_email_taken());
        } else if (result.code === "rate_limited") {
          setErrorMessage(m.profile_change_email_rate_limited());
        } else {
          setErrorMessage(m.profile_verify_email_invalid());
        }
        return;
      }
      setConfirmedEmail(result.email);
      await router.invalidate();
    } catch {
      setErrorMessage(m.profile_verify_email_invalid());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="member-profile">
      <header className="member-profile__header">
        <h1 className="member-profile__title">{m.profile_verify_email_title()}</h1>
      </header>

      {confirmedEmail ? (
        <div className="space-y-4">
          <p role="status" className="member-profile__banner" data-tone="success">
            {m.profile_verify_email_success({ email: confirmedEmail })}
          </p>
          <div className="member-profile__form-actions">
            <Link
              to="/members/profile"
              className="member-profile__action member-profile__action--inline"
            >
              {m.cert_back()}
            </Link>
          </div>
        </div>
      ) : !token ? (
        <div className="space-y-4">
          <p role="alert" className="member-profile__banner" data-tone="error">
            {m.profile_verify_email_invalid()}
          </p>
          <div className="member-profile__form-actions">
            <Link
              to="/members/profile"
              className="member-profile__action member-profile__action--inline"
            >
              {m.cert_back()}
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={handleConfirm} className="space-y-4">
          <p className="text-sm text-[var(--muted-foreground)]">
            {m.profile_verify_email_prompt()}
          </p>

          {errorMessage ? (
            <p role="alert" className="member-profile__banner" data-tone="error">
              {errorMessage}
            </p>
          ) : null}

          <div className="member-profile__form-actions">
            <Button type="submit" disabled={busy}>
              {busy ? m.profile_verify_email_confirming() : m.profile_verify_email_submit()}
            </Button>
            <Link
              to="/members/profile"
              className="member-profile__action member-profile__action--inline"
            >
              {m.cert_back()}
            </Link>
          </div>
        </form>
      )}
    </div>
  );
}
