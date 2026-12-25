import { QRCodeSVG } from "qrcode.react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BackupCodeDownload } from "@/features/members/BackupCodeDownload";
import { requestOwnEmailChangeFn } from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import { getActiveLocale } from "@/platform/i18n";

export type TwoFactorSetupState = {
  uri: string;
  backupCodes: string[];
};

export function EmailChangeDrawer({
  hasPassword,
  onClearFeedback,
  onSuccess,
  onError,
  onClose,
}: {
  hasPassword: boolean;
  onClearFeedback: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const [newEmail, setNewEmail] = React.useState("");
  const [emailChangePassword, setEmailChangePassword] = React.useState("");
  const [emailChangeBusy, setEmailChangeBusy] = React.useState(false);

  async function handleRequestEmailChange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onClearFeedback();
    setEmailChangeBusy(true);
    try {
      const result = await requestOwnEmailChangeFn({
        data: {
          newEmail,
          currentPassword: hasPassword ? emailChangePassword : undefined,
          locale: getActiveLocale(),
        },
      });
      if (!result.ok) {
        if (result.code === "invalid_current_password") {
          onError(m.security_incorrect());
        } else if (result.code === "same_email") {
          onError(m.profile_change_email_same());
        } else if (result.code === "invalid_email") {
          onError(m.profile_change_email_invalid());
        } else if (result.code === "rate_limited") {
          onError(m.profile_change_email_rate_limited());
        } else {
          onError(m.profile_change_email_delivery_failed());
        }
        return;
      }
      onSuccess(m.profile_change_email_sent({ email: result.pendingEmail }));
      setNewEmail("");
      setEmailChangePassword("");
      onClose();
    } catch {
      onError(m.profile_change_email_delivery_failed());
    } finally {
      setEmailChangeBusy(false);
    }
  }

  return (
    <div id="email-change-drawer" className="member-profile__drawer space-y-4">
      <p className="text-sm text-[var(--muted-foreground)]">{m.profile_change_email_help()}</p>
      <form onSubmit={handleRequestEmailChange} className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="email-change-new" className="block text-sm font-medium">
            {m.profile_new_email()}
          </label>
          <Input
            id="email-change-new"
            name="newEmail"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            data-dark-input="true"
            className="member-profile__input"
            required
            value={newEmail}
            onChange={(event) => setNewEmail(event.target.value)}
          />
        </div>
        {hasPassword ? (
          <div className="space-y-1.5">
            <label htmlFor="email-change-password" className="block text-sm font-medium">
              {m.security_current()}
            </label>
            <Input
              id="email-change-password"
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              data-dark-input="true"
              className="member-profile__input"
              required
              value={emailChangePassword}
              onChange={(event) => setEmailChangePassword(event.target.value)}
            />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="submit" disabled={emailChangeBusy}>
            {emailChangeBusy ? "..." : m.profile_change_email_submit()}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={emailChangeBusy}
            onClick={() => {
              setNewEmail("");
              setEmailChangePassword("");
              onClose();
            }}
          >
            {m.common_cancel()}
          </Button>
        </div>
      </form>
    </div>
  );
}

export function TwoFactorDrawer({
  twoFactorEnabled,
  twoFactorSetup,
  onTwoFactorSetupChange,
  onTwoFactorEnabledChange,
  onClearFeedback,
  onSuccess,
  onError,
  onClose,
  onInvalidate,
}: {
  twoFactorEnabled: boolean;
  twoFactorSetup: TwoFactorSetupState | null;
  onTwoFactorSetupChange: (setup: TwoFactorSetupState | null) => void;
  onTwoFactorEnabledChange: (enabled: boolean) => void;
  onClearFeedback: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string | null) => void;
  onClose: () => void;
  onInvalidate: () => Promise<void>;
}) {
  const [twoFactorPassword, setTwoFactorPassword] = React.useState("");
  const [twoFactorCode, setTwoFactorCode] = React.useState("");
  const [securityBusy, setSecurityBusy] = React.useState(false);

  async function enableTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onClearFeedback();
    setSecurityBusy(true);
    try {
      const result = await authClient.twoFactor.enable({
        password: twoFactorPassword,
        method: "totp",
      });
      if (result.error) {
        onError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.security_enable_error(),
        );
        return;
      }
      const data = result.data as { totpURI?: string; backupCodes?: string[] } | null;
      if (!data?.totpURI) {
        onError(m.security_enable_error());
        return;
      }
      onTwoFactorSetupChange({ uri: data.totpURI, backupCodes: data.backupCodes ?? [] });
      setTwoFactorPassword("");
    } catch {
      onError(m.security_enable_error());
    } finally {
      setSecurityBusy(false);
    }
  }

  async function confirmTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onError(null);
    setSecurityBusy(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({ code: twoFactorCode.trim() });
      if (result.error) {
        onError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.auth_two_factor_failed(),
        );
        return;
      }
      onTwoFactorEnabledChange(true);
      onTwoFactorSetupChange(null);
      setTwoFactorCode("");
      onClose();
      onSuccess(m.auth_two_factor_enabled());
      await onInvalidate();
    } catch {
      onError(m.auth_two_factor_failed());
    } finally {
      setSecurityBusy(false);
    }
  }

  async function disableTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onClearFeedback();
    setSecurityBusy(true);
    try {
      const result = await authClient.twoFactor.disable({ password: twoFactorPassword });
      if (result.error) {
        onError(
          getActiveLocale() === "en" && result.error.message
            ? result.error.message
            : m.security_disable_error(),
        );
        return;
      }
      onTwoFactorEnabledChange(false);
      setTwoFactorPassword("");
      onTwoFactorSetupChange(null);
      onClose();
      onSuccess(m.profile_two_factor_disabled());
      await onInvalidate();
    } catch {
      onError(m.security_disable_error());
    } finally {
      setSecurityBusy(false);
    }
  }

  const twoFactorSecret = twoFactorSetup
    ? new URL(twoFactorSetup.uri).searchParams.get("secret")
    : null;

  return (
    <div id="two-factor-drawer" className="member-profile__drawer space-y-4">
      {twoFactorSetup ? (
        <>
          <p className="text-sm">{m.auth_scan()}</p>
          <div className="member-profile__qr-frame">
            <QRCodeSVG value={twoFactorSetup.uri} size={196} marginSize={2} title={m.auth_scan()} />
          </div>
          <p className="text-sm">{m.auth_two_factor_confirm()}</p>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{m.auth_two_factor_secret()}</p>
            <code className="block break-all rounded bg-[var(--muted)] p-2 text-xs">
              {twoFactorSecret ?? twoFactorSetup.uri}
            </code>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{m.auth_two_factor_backup_codes()}</p>
            <code className="grid grid-cols-2 gap-1 rounded bg-[var(--muted)] p-2 text-xs">
              {twoFactorSetup.backupCodes.map((backupCode) => (
                <span key={backupCode}>{backupCode}</span>
              ))}
            </code>
          </div>
          <BackupCodeDownload codes={twoFactorSetup.backupCodes} />
          <form onSubmit={confirmTwoFactor} className="flex flex-wrap items-end gap-2">
            <div className="min-w-44 flex-1 space-y-1.5">
              <label htmlFor="two-factor-code" className="block text-sm font-medium">
                {m.auth_two_factor_label()}
              </label>
              <Input
                id="two-factor-code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                data-dark-input="true"
                className="member-profile__input"
                required
                value={twoFactorCode}
                onChange={(event) => setTwoFactorCode(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={securityBusy}>
              {m.auth_two_factor_submit()}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={securityBusy}
              onClick={() => {
                onTwoFactorSetupChange(null);
                setTwoFactorCode("");
                onClose();
              }}
            >
              {m.common_cancel()}
            </Button>
          </form>
        </>
      ) : twoFactorEnabled ? (
        <form onSubmit={disableTwoFactor} className="flex flex-wrap items-end gap-2">
          <div className="min-w-44 flex-1 space-y-1.5">
            <label htmlFor="two-factor-disable-password" className="block text-sm font-medium">
              {m.auth_password_label()}
            </label>
            <Input
              id="two-factor-disable-password"
              name="password"
              type="password"
              autoComplete="current-password"
              data-dark-input="true"
              className="member-profile__input"
              required
              value={twoFactorPassword}
              onChange={(event) => setTwoFactorPassword(event.target.value)}
            />
          </div>
          <Button type="submit" variant="destructive" disabled={securityBusy}>
            {m.auth_two_factor_disable()}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={securityBusy}
            onClick={() => {
              setTwoFactorPassword("");
              onClose();
            }}
          >
            {m.common_cancel()}
          </Button>
        </form>
      ) : (
        <form onSubmit={enableTwoFactor} className="flex flex-wrap items-end gap-2">
          <div className="min-w-44 flex-1 space-y-1.5">
            <label htmlFor="two-factor-enable-password" className="block text-sm font-medium">
              {m.auth_password_label()}
            </label>
            <Input
              id="two-factor-enable-password"
              name="password"
              type="password"
              autoComplete="current-password"
              data-dark-input="true"
              className="member-profile__input"
              required
              value={twoFactorPassword}
              onChange={(event) => setTwoFactorPassword(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={securityBusy}>
            {m.auth_two_factor_enable()}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={securityBusy}
            onClick={() => {
              setTwoFactorPassword("");
              onClose();
            }}
          >
            {m.common_cancel()}
          </Button>
        </form>
      )}
    </div>
  );
}
