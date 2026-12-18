import { createFileRoute, Link } from "@tanstack/react-router";
import * as React from "react";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>) => ({
    token: typeof search.token === "string" ? search.token : "",
  }),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Välj nytt lösenord", en: "Choose a new password", fi: "Valitse uusi salasana" },
      matches,
      { noIndex: true },
    ),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const { token } = Route.useSearch();
  const [password, setPassword] = React.useState("");
  const [confirmation, setConfirmation] = React.useState("");
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password !== confirmation) {
      setError(m.auth_reset_mismatch());
      return;
    }

    setSubmitting(true);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) {
        setError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_reset_invalid(),
        );
        return;
      }
      setDone(true);
    } catch {
      setError(m.auth_reset_invalid());
    } finally {
      setSubmitting(false);
    }
  }

  const recovery = (
    <Link to="/forgot-password" className="block text-sm text-[var(--assoc-link)] underline">
      {m.auth_forgot_password()}
    </Link>
  );
  return (
    <section className="py-[clamp(1rem,10dvh,5rem)]">
      <div className="mx-auto w-full max-w-[22.5rem] bg-[var(--assoc-surface)] px-7 py-9 text-center text-[var(--foreground)] shadow-[0_0_20px_rgb(255_255_255/0.28)] sm:px-12 sm:py-12">
        <h1 className="mb-7 text-2xl font-bold">{m.auth_reset_title()}</h1>

        {!token ? (
          <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
            {m.auth_reset_invalid()}
            {recovery}
          </p>
        ) : done ? (
          <div className="space-y-5">
            <p role="status" className="text-sm font-medium">
              {m.auth_reset_success()}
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
              <label htmlFor="new-password" className="font-semibold">
                {m.auth_reset_new_password()}
              </label>
              <input
                id="new-password"
                name="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                className="w-full rounded-sm bg-[var(--assoc-surface-muted)] px-3 py-3 text-base outline-offset-2 focus-visible:outline-2 focus-visible:outline-current"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="confirm-password" className="font-semibold">
                {m.auth_reset_confirm_password()}
              </label>
              <input
                id="confirm-password"
                name="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                className="w-full rounded-sm bg-[var(--assoc-surface-muted)] px-3 py-3 text-base outline-offset-2 focus-visible:outline-2 focus-visible:outline-current"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </div>

            {error ? (
              <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
                {error}
                {recovery}
              </p>
            ) : null}

            <button
              type="submit"
              className="mt-1 w-full cursor-pointer rounded-sm bg-[var(--assoc-button-bg)] px-4 py-3 font-semibold text-[var(--assoc-button-fg)] outline-offset-2 hover:opacity-85 focus-visible:outline-2 focus-visible:outline-[var(--foreground)] disabled:cursor-wait disabled:opacity-60"
              disabled={submitting}
              aria-busy={submitting}
            >
              {m.auth_reset_submit()}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
