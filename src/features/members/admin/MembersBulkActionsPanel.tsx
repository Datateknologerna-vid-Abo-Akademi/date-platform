import { useRouter } from "@tanstack/react-router";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  bulkDisableMembersTwoFactorAdminFn,
  bulkSetMemberStaffGroupFn,
  bulkSetMembersActiveFn,
} from "../server-fns";

export function MembersBulkActionsPanel({
  selectedIds,
  availableGroups,
  canChangeMembers,
  canManageGroups,
  canDisable2fa,
  onClearSelection,
  onNotice,
  onError,
}: {
  selectedIds: string[];
  availableGroups: string[];
  canChangeMembers: boolean;
  canManageGroups: boolean;
  canDisable2fa: boolean;
  onClearSelection: () => void;
  onNotice: (message: string | null) => void;
  onError: (message: string | null) => void;
}) {
  const router = useRouter();
  const [group, setGroup] = React.useState(availableGroups[0] ?? "");
  const [busy, setBusy] = React.useState(false);
  const [confirmBulkDisable2fa, setConfirmBulkDisable2fa] = React.useState(false);
  const canBulkSelect = canChangeMembers || canManageGroups || canDisable2fa;

  React.useEffect(() => {
    if (selectedIds.length === 0) setConfirmBulkDisable2fa(false);
  }, [selectedIds.length]);

  if (selectedIds.length === 0 || !canBulkSelect) {
    return null;
  }

  async function bulkActive(isActive: boolean) {
    if (selectedIds.length === 0) return;
    onError(null);
    setBusy(true);
    try {
      await bulkSetMembersActiveFn({ data: { memberIds: selectedIds, isActive } });
      onClearSelection();
      await router.invalidate();
    } catch {
      onError("Could not update the selected members.");
    } finally {
      setBusy(false);
    }
  }

  async function bulkGroup(enabled: boolean) {
    if (selectedIds.length === 0 || !group) return;
    onError(null);
    setBusy(true);
    try {
      const result = await bulkSetMemberStaffGroupFn({
        data: { memberIds: selectedIds, group, enabled },
      });
      if ("forbidden" in result && result.forbidden) {
        onError("Only a superuser can change staff capabilities.");
        return;
      }
      onClearSelection();
      await router.invalidate();
    } catch {
      onError("Could not update the staff capability.");
    } finally {
      setBusy(false);
    }
  }

  async function bulkDisableTwoFactor() {
    if (selectedIds.length === 0) return;
    onError(null);
    onNotice(null);
    setBusy(true);
    try {
      const result = await bulkDisableMembersTwoFactorAdminFn({
        data: { memberIds: selectedIds },
      });
      setConfirmBulkDisable2fa(false);
      onClearSelection();
      onNotice(
        `Disabled 2FA and cleared passkeys and backup codes for ${result.updated} ${
          result.updated === 1 ? "member" : "members"
        }.`,
      );
      await router.invalidate();
    } catch (err) {
      onError(
        err instanceof Error ? err.message : "Could not disable 2FA for the selected members.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm">
      <span className="font-semibold text-amber-900">
        {selectedIds.length} {translateAdminPhrase("selected")}
      </span>
      {canChangeMembers ? (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkActive(true)}
          >
            Activate
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkActive(false)}
          >
            Deactivate
          </Button>
        </>
      ) : null}
      {canManageGroups ? (
        <>
          {canChangeMembers ? <span className="mx-1 h-5 w-px bg-amber-200" /> : null}
          <select
            className="admin-input h-8 w-auto py-0 text-xs"
            value={group}
            onChange={(event) => setGroup(event.target.value)}
            aria-label="Staff capability"
          >
            {availableGroups.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkGroup(true)}
          >
            Grant
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkGroup(false)}
          >
            {translateAdminPhrase("Remove")}
          </Button>
        </>
      ) : null}
      {canDisable2fa ? (
        <>
          {canChangeMembers || canManageGroups ? (
            <span className="mx-1 h-5 w-px bg-amber-200" />
          ) : null}
          {confirmBulkDisable2fa ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="border-red-300 text-red-700 hover:bg-red-50"
                disabled={busy}
                onClick={() => void bulkDisableTwoFactor()}
              >
                Confirm disable 2FA ({selectedIds.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmBulkDisable2fa(false)}
              >
                {translateAdminPhrase("Cancel")}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmBulkDisable2fa(true)}
            >
              Disable 2FA
            </Button>
          )}
        </>
      ) : null}
    </div>
  );
}
