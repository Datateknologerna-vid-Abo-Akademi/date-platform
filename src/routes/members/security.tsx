import { createFileRoute, getRouteApi, Link, redirect, useRouter } from "@tanstack/react-router";
import { KeyRound, Link2, ShieldCheck } from "lucide-react";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { BackupCodeDownload } from "@/features/members/BackupCodeDownload";
import {
  changeOwnPasswordFn,
  deletePasskeyFn,
  getSecurityOverviewFn,
  unlinkGithubAccountFn,
} from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import { getDisplayEmail } from "@/platform/email/placeholder";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/members/security")({
  beforeLoad: async ({ location }) => {
    const overview = await getSecurityOverviewFn().catch(() => null);
    if (!overview) {
      throw redirect({
        to: "/login",
        search: { redirect: location.pathname },
      });
    }
    return { overview };
  },
  loader: async ({ context }) => context.overview,
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Kontosäkerhet", en: "Account security", fi: "Tilin suojaus" },
      matches,
      { noIndex: true },
    ),
  component: AccountSecurityPage,
});

function AccountSecurityPage() {
  const overview = Route.useLoaderData();
  const { currentUser } = rootRouteApi.useLoaderData();
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirmingGithub, setConfirmingGithub] = React.useState(false);
  const [confirmingPasskeyId, setConfirmingPasskeyId] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [passkeyName, setPasskeyName] = React.useState("");
  const [backupCodes, setBackupCodes] = React.useState<string[] | null>(null);
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");

  async function handleChangePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword !== confirmPassword) {
      setError(m.security_mismatch());
      return;
    }
    setBusy("password");
    try {
      const result = await changeOwnPasswordFn({
        data: { currentPassword, newPassword, revokeOtherSessions: true },
      });
      if (!result.ok) {
        setError(m.security_incorrect());
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage(m.security_changed());
    } catch {
      setError(m.security_failed());
    } finally {
      setBusy(null);
    }
  }

  async function connectGithub() {
    setError(null);
    setMessage(null);
    setBusy("github");
    try {
      await authClient.linkSocial({
        provider: "github",
        callbackURL: `${window.location.origin}/members/security`,
      });
    } catch {
      setError(m.security_github_failed());
    } finally {
      setBusy(null);
    }
  }

  async function disconnectGithub() {
    setError(null);
    setMessage(null);
    setBusy("github");
    try {
      const result = await unlinkGithubAccountFn();
      if (!result.ok) {
        setError(
          result.code === "cannot_remove_last_login_method"
            ? m.security_github_guard()
            : m.security_github_missing(),
        );
        return;
      }
      setMessage(m.security_github_removed());
      await router.invalidate();
    } catch {
      setError(m.security_github_error());
    } finally {
      setBusy(null);
    }
  }

  async function generateBackupCodes(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get("password") ?? "");
    setBackupCodes(null);
    setError(null);
    setMessage(null);
    setBusy("backup");
    try {
      const result = await authClient.twoFactor.generateBackupCodes({ password });
      if (result.error) {
        setError(result.error.message ?? m.auth_two_factor_failed());
        return;
      }
      form.reset();
      setBackupCodes(result.data.backupCodes);
      setMessage(m.security_codes_ready());
    } catch {
      setError(m.security_codes_error());
    } finally {
      setBusy(null);
    }
  }

  async function addPasskey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusy("passkey-add");
    try {
      const result = await authClient.passkey.addPasskey({
        name: passkeyName.trim() || m.security_key(),
      });
      if (result.error) {
        setError(result.error.message ?? m.security_key_failed());
        return;
      }
      setPasskeyName("");
      setMessage(m.security_key_added());
      await router.invalidate();
    } catch {
      setError(m.security_key_failed());
    } finally {
      setBusy(null);
    }
  }

  async function removePasskey(id: string) {
    setError(null);
    setMessage(null);
    setBusy(id);
    try {
      const result = await deletePasskeyFn({ data: id });
      if (!result.ok) {
        setError(
          result.code === "cannot_remove_last_login_method"
            ? m.security_key_guard()
            : m.security_key_missing(),
        );
        return;
      }
      setMessage(m.security_key_removed());
      await router.invalidate();
    } catch {
      setError(m.security_key_error());
    } finally {
      setBusy(null);
    }
  }

  async function renamePasskey(event: React.FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    setBusy(id);
    setMessage(null);
    setError(null);
    try {
      const result = await authClient.passkey.updatePasskey({ id, name });
      if (result.error) {
        setError(m.auth_rename_error());
        return;
      }
      await router.invalidate();
      setMessage(m.auth_renamed());
    } catch {
      setError(m.auth_rename_error());
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{m.auth_security_title()}</h1>
        <p className="text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
          {getDisplayEmail(overview.email) ?? m.common_no_email_on_file()}
        </p>
      </div>

      {message ? (
        <p role="status" className="text-sm font-medium text-[var(--success)]">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
          {error}
        </p>
      ) : null}

      {overview.staffMfaRequired ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <ShieldCheck className="h-5 w-5" />
              {m.security_staff_mfa_title()}
            </CardTitle>
            <CardDescription>{m.security_staff_mfa_required()}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              to="/members/profile"
              hash="two-factor"
              className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              {m.security_open()}
            </Link>
          </CardContent>
        </Card>
      ) : null}

      {currentUser?.isStaff ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <KeyRound className="h-5 w-5" />
              {m.security_agents()}
            </CardTitle>
            <CardDescription>{m.security_agent_intro()}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              to="/members/agent-access"
              className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              {m.security_agent_manage()}
            </Link>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5" />
            {m.security_app()}
          </CardTitle>
          <CardDescription>{m.security_app_help()}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/members/profile"
            hash="two-factor"
            className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
          >
            {m.security_open()}
          </Link>
        </CardContent>
      </Card>

      {overview.githubAvailable || overview.githubLinked ? (
        <Card id="github" className="scroll-mt-24">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Link2 className="h-5 w-5" />
              GitHub
            </CardTitle>
            <CardDescription>{m.security_github_intro()}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            {overview.githubLinked ? (
              <>
                <Badge variant="default">{m.security_connected()}</Badge>
                {confirmingGithub ? (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={busy === "github"}
                      onClick={async () => {
                        setConfirmingGithub(false);
                        await disconnectGithub();
                      }}
                    >
                      {m.security_confirm()}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy === "github"}
                      onClick={() => setConfirmingGithub(false)}
                    >
                      {m.common_cancel()}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy === "github"}
                    onClick={() => setConfirmingGithub(true)}
                  >
                    {m.security_disconnect()}
                  </Button>
                )}
              </>
            ) : (
              <Button type="button" disabled={busy === "github"} onClick={connectGithub}>
                {m.security_connect()}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : null}

      {overview.twoFactorEnabled ? (
        <Card id="backup-codes" className="scroll-mt-24">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <KeyRound className="h-5 w-5" />
              {m.auth_two_factor_backup_codes()}
            </CardTitle>
            <CardDescription>
              {(backupCodes?.length ?? overview.backupCodeCount) > 0
                ? m.security_codes({ count: backupCodes?.length ?? overview.backupCodeCount })
                : m.security_codes_help()}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={generateBackupCodes} className="space-y-3">
              <label htmlFor="backup-password" className="block text-sm font-medium">
                {m.auth_password_label()}
              </label>
              <Input
                type="password"
                autoComplete="current-password"
                id="backup-password"
                name="password"
                required
              />
              <Button type="submit" disabled={busy === "backup"}>
                {m.security_codes_new()}
              </Button>
            </form>
            {backupCodes ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1 rounded-md bg-[var(--muted)] p-3 text-sm">
                  {backupCodes.map((backupCode) => (
                    <code key={backupCode}>{backupCode}</code>
                  ))}
                </div>
                <BackupCodeDownload codes={backupCodes} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      {overview.hasPassword ? (
        <Card id="password" className="scroll-mt-24">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <KeyRound className="h-5 w-5" />
              {m.security_change()}
            </CardTitle>
            <CardDescription>{m.security_change_help()}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleChangePassword} className="space-y-3 max-w-md">
              <label className="block space-y-1 text-sm" htmlFor="sec-current-password">
                <span className="font-medium">{m.security_current()}</span>
                <Input
                  id="sec-current-password"
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  required
                />
              </label>
              <label className="block space-y-1 text-sm" htmlFor="sec-new-password">
                <span className="font-medium">{m.security_new()}</span>
                <Input
                  id="sec-new-password"
                  type="password"
                  minLength={8}
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  required
                />
              </label>
              <label className="block space-y-1 text-sm" htmlFor="sec-confirm-password">
                <span className="font-medium">{m.security_confirm()}</span>
                <Input
                  id="sec-confirm-password"
                  type="password"
                  minLength={8}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                />
              </label>
              <Button type="submit" disabled={busy === "password"}>
                {busy === "password" ? m.security_updating() : m.security_update()}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card id="passkeys" className="scroll-mt-24">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <KeyRound className="h-5 w-5" />
            {m.security_keys()}
          </CardTitle>
          <CardDescription>{m.security_key_intro()}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form className="space-y-2" onSubmit={addPasskey}>
            <label htmlFor="passkey-name" className="block text-sm font-medium">
              {m.auth_key_name()}
            </label>
            <Input
              id="passkey-name"
              maxLength={100}
              value={passkeyName}
              onChange={(event) => setPasskeyName(event.target.value)}
            />
            <Button type="submit" disabled={busy === "passkey-add"}>
              {m.security_add()}
            </Button>
          </form>
          {overview.passkeys.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">{m.security_none()}</p>
          ) : (
            overview.passkeys.map((passkey) => (
              <div
                key={passkey.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border)] p-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <form
                    className="flex flex-wrap items-center gap-2"
                    onSubmit={(event) => renamePasskey(event, passkey.id)}
                  >
                    <Input
                      name="name"
                      aria-label={m.auth_key_name()}
                      defaultValue={passkey.name ?? m.security_key()}
                      maxLength={100}
                      required
                      className="min-w-0 flex-1"
                    />
                    <Button type="submit" size="sm" disabled={busy === passkey.id}>
                      {m.auth_rename()}
                    </Button>
                  </form>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {passkey.createdAt
                      ? m.security_added({
                          date: new Date(passkey.createdAt).toLocaleDateString(getActiveLocale(), {
                            timeZone: "Europe/Helsinki",
                          }),
                        })
                      : m.security_registered()}
                    {passkey.lastUsedAt && (
                      <>
                        {" "}
                        ·{" "}
                        {m.security_used({
                          date: new Date(passkey.lastUsedAt).toLocaleString(getActiveLocale(), {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: "Europe/Helsinki",
                          }),
                        })}
                      </>
                    )}
                  </p>
                </div>
                {confirmingPasskeyId === passkey.id ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={busy === passkey.id}
                      onClick={async () => {
                        setConfirmingPasskeyId(null);
                        await removePasskey(passkey.id);
                      }}
                    >
                      {m.security_confirm()}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy === passkey.id}
                      onClick={() => setConfirmingPasskeyId(null)}
                    >
                      {m.common_cancel()}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy === passkey.id}
                    onClick={() => setConfirmingPasskeyId(passkey.id)}
                  >
                    {m.security_remove()}
                  </Button>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
