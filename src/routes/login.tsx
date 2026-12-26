import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import * as React from "react";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import { getLoginOptionsFn } from "@/platform/auth/server-fns";
import { resolveRootRedirectPath } from "@/platform/features";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

function isSafeRedirectPath(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return false;
  }
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
}

const rootRouteApi = getRouteApi("__root__");
export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>) => ({
    redirect: isSafeRedirectPath(search.redirect) ? search.redirect : undefined,
  }),
  loader: async () => getLoginOptionsFn(),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Logga in", en: "Sign in", fi: "Kirjaudu sisään" }, matches, {
      noIndex: true,
    }),
  component: LoginPage,
});

type Stage = "credentials" | "two-factor";

function LoginPage() {
  const { redirect: requestedRedirect } = Route.useSearch();
  const { githubEnabled } = Route.useLoaderData();
  const { association } = rootRouteApi.useLoaderData();
  const redirectTarget = requestedRedirect ?? resolveRootRedirectPath(association) ?? "/";
  const [supportsPasskeys, setSupportsPasskeys] = React.useState(false);
  React.useEffect(() => {
    setSupportsPasskeys(
      Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext),
    );
  }, []);
  const [stage, setStage] = React.useState<Stage>("credentials");
  const [identifier, setIdentifier] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [backupCode, setBackupCode] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [passkeyBusy, setPasskeyBusy] = React.useState(false);
  const [githubBusy, setGithubBusy] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const trimmed = identifier.trim();
      const result = trimmed.includes("@")
        ? await authClient.signIn.email({ email: trimmed, password })
        : await authClient.signIn.username({ username: trimmed, password });

      if (result.error) {
        setError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_login_failed(),
        );
        return;
      }

      const data = result.data as { twoFactorRedirect?: boolean } | null;
      if (data?.twoFactorRedirect) {
        setStage("two-factor");
        setPassword("");
        return;
      }

      window.location.assign(redirectTarget);
    } catch {
      setError(m.auth_login_failed());
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePasskey() {
    setError(null);
    setPasskeyBusy(true);
    try {
      const result = await authClient.signIn.passkey();
      if (result.error) {
        setError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_login_failed(),
        );
        return;
      }
      window.location.assign(redirectTarget);
    } catch {
      setError(m.auth_login_failed());
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function handleGithub() {
    setError(null);
    setGithubBusy(true);
    try {
      const result = await authClient.signIn.social({
        provider: "github",
        callbackURL: redirectTarget,
      });
      if (result?.error) {
        setError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_login_failed(),
        );
        return;
      }
    } catch {
      setError(m.auth_login_failed());
    } finally {
      setGithubBusy(false);
    }
  }

  async function handleTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const result = backupCode
        ? await authClient.twoFactor.verifyBackupCode({ code: code.trim() })
        : await authClient.twoFactor.verifyTotp({ code: code.trim() });

      if (result.error) {
        setError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_two_factor_failed(),
        );
        return;
      }

      window.location.assign(redirectTarget);
    } catch {
      setError(m.auth_two_factor_failed());
    } finally {
      setSubmitting(false);
    }
  }

  const anyBusy = submitting || passkeyBusy || githubBusy;
  const githubSignInLabel = m.auth_github_login();

  const passkeyButton = supportsPasskeys ? (
    <button
      type="button"
      className="w-full cursor-pointer rounded-sm border border-current/30 px-4 py-3 font-semibold outline-offset-2 hover:bg-current/5 focus-visible:outline-2 focus-visible:outline-current disabled:cursor-wait disabled:opacity-60"
      disabled={anyBusy}
      onClick={handlePasskey}
    >
      {m.auth_passkey_login()}
    </button>
  ) : null;

  const githubButton = githubEnabled ? (
    <button
      type="button"
      className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-sm border border-current/30 px-4 py-3 font-semibold outline-offset-2 hover:bg-current/5 focus-visible:outline-2 focus-visible:outline-current disabled:cursor-wait disabled:opacity-60"
      disabled={anyBusy}
      aria-busy={githubBusy}
      onClick={handleGithub}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-current">
        <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55 0-.27-.01-1-.02-1.96-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11.05 11.05 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
      </svg>
      <span>{githubSignInLabel}</span>
    </button>
  ) : null;
  return (
    <section className="px-4 pt-[clamp(2rem,18dvh,12rem)] pb-[clamp(3rem,15dvh,9rem)]">
      <div className="mx-auto w-full max-w-[22.5rem] bg-[var(--assoc-surface)] px-7 py-9 text-center text-[var(--foreground)] shadow-[0_0_20px_rgb(255_255_255/0.28)] sm:px-12 sm:py-12">
        <h1 className="mb-7 text-2xl font-bold">
          {stage === "two-factor" ? m.auth_two_factor_title() : m.auth_login_title()}
        </h1>

        {stage === "two-factor" ? (
          <form method="post" onSubmit={handleTwoFactor} className="space-y-4">
            <div className="grid gap-1.5">
              <label htmlFor="login-code" className="font-semibold">
                {backupCode ? m.auth_two_factor_backup() : m.auth_two_factor_label()}
              </label>
              <input
                id="login-code"
                name="code"
                type="text"
                inputMode={backupCode ? "text" : "numeric"}
                autoComplete="one-time-code"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                className="w-full rounded-sm bg-[var(--assoc-surface-muted)] px-3 py-3 text-center text-lg tracking-[0.25em] outline-offset-2 focus-visible:outline-2 focus-visible:outline-current"
                value={code}
                onChange={(event) => setCode(event.target.value)}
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
              {m.auth_two_factor_submit()}
            </button>

            <button
              type="button"
              className="text-sm font-medium text-[var(--assoc-link)] underline underline-offset-4"
              onClick={() => {
                setBackupCode(!backupCode);
                setCode("");
                setError(null);
              }}
            >
              {backupCode ? m.auth_two_factor_label() : m.auth_two_factor_backup()}
            </button>
            {passkeyButton}
          </form>
        ) : (
          <form method="post" onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-1.5">
              <label htmlFor="login-identifier" className="font-semibold">
                {m.auth_identifier_label()}
              </label>
              <input
                id="login-identifier"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                className="w-full rounded-sm bg-[var(--assoc-surface-muted)] px-3 py-3 text-base outline-offset-2 focus-visible:outline-2 focus-visible:outline-current"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="login-password" className="font-semibold">
                {m.auth_password_label()}
              </label>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                className="w-full rounded-sm bg-[var(--assoc-surface-muted)] px-3 py-3 text-base outline-offset-2 focus-visible:outline-2 focus-visible:outline-current"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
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
              disabled={anyBusy}
              aria-busy={submitting}
            >
              {m.auth_login_submit()}
            </button>

            <div className="space-y-2 border-t border-current/15 pt-4">
              {githubButton}
              {passkeyButton}
              {association.features.membersSignup && (
                <Link
                  className="block text-sm font-medium text-[var(--assoc-link)] underline"
                  to="/signup"
                >
                  {m.auth_join()}
                </Link>
              )}
              <Link
                to="/forgot-password"
                className="block text-sm font-medium text-[var(--assoc-link)] underline underline-offset-4"
              >
                {m.auth_forgot_password()}
              </Link>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
