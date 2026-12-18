import { createFileRoute, Link } from "@tanstack/react-router";
import * as React from "react";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/forgot-password")({
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Återställ lösenord", en: "Reset password", fi: "Palauta salasana" },
      matches,
      { noIndex: true },
    ),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const [email, setEmail] = React.useState("");
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const result = await authClient.requestPasswordReset({
        email: email.trim(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (result.error) {
        setError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_login_failed(),
        );
        return;
      }
      setSent(true);
    } catch {
      setError(m.auth_login_failed());
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="py-[clamp(1rem,10dvh,5rem)]">
      <div className="mx-auto w-full max-w-[22.5rem] bg-[var(--assoc-surface)] px-7 py-9 text-center text-[var(--foreground)] shadow-[0_0_20px_rgb(255_255_255/0.28)] sm:px-12 sm:py-12">
        <h1 className="mb-7 text-2xl font-bold">{m.auth_reset_title()}</h1>

        {sent ? (
          <div className="space-y-5">
            <p role="status" className="text-sm font-medium">
              {m.auth_reset_sent()}
            </p>
            <Link
              to="/login"
              search={{ redirect: "/" }}
              className="block text-sm font-medium text-[var(--assoc-link)] underline underline-offset-4"
            >
              {m.auth_login_title()}
            </Link>
          </div>
        ) : (
          <form method="post" onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-1.5">
              <label htmlFor="reset-email" className="font-semibold">
                {m.auth_reset_email_label()}
              </label>
              <input
                id="reset-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                className="w-full rounded-sm bg-[var(--assoc-surface-muted)] px-3 py-3 text-base outline-offset-2 focus-visible:outline-2 focus-visible:outline-current"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>

            {error ? (
              <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              className="mt-1 w-full cursor-pointer rounded-sm bg-[var(--assoc-button-bg)] px-4 py-3 font-semibold text-[var(--assoc-button-fg)] outline-offset-2 hover:opacity-85 focus-visible:outline-2 focus-visible:outline-[var(--foreground)] disabled:cursor-wait disabled:opacity-60"
              disabled={submitting}
              aria-busy={submitting}
            >
              {m.auth_reset_request_submit()}
            </button>

            <Link
              to="/login"
              search={{ redirect: "/" }}
              className="block text-sm font-medium text-[var(--assoc-link)] underline underline-offset-4"
            >
              {m.auth_login_title()}
            </Link>
          </form>
        )}
      </div>
    </section>
  );
}
