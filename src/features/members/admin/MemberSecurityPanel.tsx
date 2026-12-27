import { useRouter } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { AdminDeleteAction } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { removeMemberPasskeyAdminFn, removeMemberTotpAdminFn } from "../security-server-fns";
import {
  disableMemberTwoFactorAdminFn,
  type getAdminMemberFn,
  setAdminMemberPasswordFn,
} from "../server-fns";

type AdminMemberResponse = Awaited<ReturnType<typeof getAdminMemberFn>>;
type AdminMemberRecord = NonNullable<AdminMemberResponse["member"]>;
type TwoFactorSummary = AdminMemberResponse["twoFactorSummary"];

export function MemberSecurityPanel({
  member,
  twoFactorSummary,
  archiveRequiresEligibility,
  isActive,
  archiveAccessEligible,
  canDisable2fa,
  canResetPassword,
  busy,
  notice,
  onBusyChange,
  onNotice,
  onError,
  onIsActiveChange,
  onArchiveAccessEligibleChange,
}: {
  member: AdminMemberRecord;
  twoFactorSummary: TwoFactorSummary;
  archiveRequiresEligibility: boolean;
  isActive: boolean;
  archiveAccessEligible: boolean;
  canDisable2fa: boolean;
  canResetPassword: boolean;
  busy: boolean;
  notice: string | null;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: string | null) => void;
  onError: (error: string | null) => void;
  onIsActiveChange: (value: boolean) => void;
  onArchiveAccessEligibleChange: (value: boolean) => void;
}) {
  const router = useRouter();
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");

  async function handleDisable2fa() {
    onBusyChange(true);
    onError(null);
    onNotice(null);
    try {
      await disableMemberTwoFactorAdminFn({ data: { memberId: member.id } });
      onNotice("Two-factor authentication, passkeys, and backup codes have been cleared.");
      await router.invalidate();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not disable 2FA.");
    } finally {
      onBusyChange(false);
    }
  }

  async function handleRemoveTotp() {
    onBusyChange(true);
    onError(null);
    onNotice(null);
    try {
      await removeMemberTotpAdminFn({ data: { memberId: member.id } });
      onNotice("Authenticator app and backup codes have been removed.");
      await router.invalidate();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not remove authenticator app.");
    } finally {
      onBusyChange(false);
    }
  }

  async function handleRemovePasskey(passkeyId: string) {
    onBusyChange(true);
    onError(null);
    onNotice(null);
    try {
      const result = await removeMemberPasskeyAdminFn({
        data: { memberId: member.id, passkeyId },
      });
      if (!result.ok) {
        onError("Passkey not found.");
        return;
      }
      onNotice("Passkey removed.");
      await router.invalidate();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not remove passkey.");
    } finally {
      onBusyChange(false);
    }
  }

  async function handleResetPassword() {
    onError(null);
    onNotice(null);
    if (newPassword.length < 8) {
      onError("Password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      onError("The password confirmation does not match.");
      return;
    }
    onBusyChange(true);
    try {
      const res = await setAdminMemberPasswordFn({
        data: { memberId: member.id, newPassword },
      });
      if (!res.ok) {
        onError("Could not update member password.");
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      onNotice("Password updated and all active sessions for this member were revoked.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not reset member password.");
    } finally {
      onBusyChange(false);
    }
  }

  const hasTotp =
    member.twoFactorEnabled ||
    (twoFactorSummary?.totpDevices.length ?? 0) > 0 ||
    (twoFactorSummary?.activeBackupCodeCount ?? 0) > 0;
  const hasPasskeys = (twoFactorSummary?.passkeys.length ?? 0) > 0;
  const hasTwoFactorCredentials = hasTotp || hasPasskeys;

  return (
    <>
      <section data-admin-tour="member-security" className="admin-section p-5">
        <p className="text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
          Account
        </p>
        <label className="mt-3 flex items-center gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => onIsActiveChange(event.target.checked)}
          />
          Active account
        </label>
        {archiveRequiresEligibility ? (
          <label className="mt-2 flex items-center gap-2 text-sm text-stone-700">
            <input
              type="checkbox"
              checked={archiveAccessEligible}
              onChange={(event) => onArchiveAccessEligibleChange(event.target.checked)}
            />
            Archive access eligible
          </label>
        ) : null}
        <div className="mt-4 space-y-2 border-t border-stone-200 pt-3 text-xs text-stone-500">
          <div className="flex items-center justify-between">
            <span>{translateAdminPhrase("2FA")}</span>
            <span className="font-medium text-stone-700">
              {member.twoFactorEnabled ? "Enabled" : "Not enabled"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>TOTP devices</span>
            <div className="flex items-center gap-2">
              <span className="font-medium text-stone-700">
                {twoFactorSummary?.totpDevices.length ?? 0}
              </span>
              {canDisable2fa && hasTotp ? (
                <AdminDeleteAction
                  layout="inline"
                  label="Remove TOTP"
                  confirmLabel="Confirm"
                  prompt="Remove TOTP?"
                  disabled={busy}
                  onConfirm={handleRemoveTotp}
                />
              ) : null}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span>Active backup codes</span>
            <span className="font-medium text-stone-700">
              {twoFactorSummary?.activeBackupCodeCount ?? 0}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Passkeys</span>
            <span className="font-medium text-stone-700">
              {twoFactorSummary?.passkeys.length ?? 0}
            </span>
          </div>
          {twoFactorSummary?.passkeys.map((key) => (
            <div
              key={key.id}
              className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-stone-200/80 bg-stone-50/70 px-2.5 py-2 text-xs"
            >
              <div className="min-w-0 flex-1 space-y-0.5 break-words">
                <p className="font-medium text-stone-800">{key.name || "Passkey"}</p>
                {key.createdAt && <p>Added {formatAdminDateTime(key.createdAt)}</p>}
                {key.lastUsedAt && <p>Last used {formatAdminDateTime(key.lastUsedAt)}</p>}
              </div>
              {canDisable2fa ? (
                <AdminDeleteAction
                  layout="inline"
                  label="Remove"
                  confirmLabel="Confirm"
                  prompt="Remove?"
                  disabled={busy}
                  onConfirm={() => handleRemovePasskey(key.id)}
                />
              ) : null}
            </div>
          ))}
          <div className="flex items-center justify-between">
            <span>Email verified</span>
            <span className="font-medium text-stone-700">
              {member.emailVerified ? "Yes" : "No"}
            </span>
          </div>
        </div>
        {notice ? (
          <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {notice}
          </p>
        ) : null}
        {canDisable2fa && hasTwoFactorCredentials ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            className="mt-3 w-full"
            onClick={() => void handleDisable2fa()}
          >
            Disable 2FA &amp; clear passkeys
          </Button>
        ) : null}
      </section>

      {canResetPassword ? (
        <section className="admin-section space-y-3 p-5">
          <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
            <KeyRound className="h-3.5 w-3.5" /> Set password
          </p>
          <p className="text-xs text-stone-500">
            Set a new login password for this member and revoke their active sessions.
          </p>
          <label className="admin-label" htmlFor="admin-member-new-pw">
            New password (min 8 chars)
            <Input
              id="admin-member-new-pw"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </label>
          <label className="admin-label" htmlFor="admin-member-confirm-pw">
            Confirm password
            <Input
              id="admin-member-confirm-pw"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !newPassword}
            className="w-full"
            onClick={() => void handleResetPassword()}
          >
            Update password
          </Button>
        </section>
      ) : null}
    </>
  );
}
