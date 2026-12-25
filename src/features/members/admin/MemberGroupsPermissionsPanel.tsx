import { useRouter } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { clearAdminAccessCache } from "@/features/admin/access-cache";
import {
  PERMISSION_BY_KEY,
  PERMISSION_CATALOGUE,
  type PermissionKey,
} from "@/platform/permissions";
import {
  type getMemberEffectivePermissionsFn,
  grantDirectPermissionFn,
  revokeDirectPermissionFn,
} from "@/platform/permissions/server-fns";
import type { listMemberAdminOptionsFn } from "../server-fns";

type MemberAdminOptions = Awaited<ReturnType<typeof listMemberAdminOptionsFn>>;
type MemberEffectivePerms = Awaited<ReturnType<typeof getMemberEffectivePermissionsFn>>;

export function MemberGroupsPermissionsPanel({
  memberId,
  isSuperuser,
  canManageAccess,
  canManageGroups,
  isLifetimeScoped,
  dbGroups,
  selectedGroupIds,
  effectivePerms,
  busy,
  onBusyChange,
  onError,
  onToggleGroup,
}: {
  memberId: string;
  isSuperuser: boolean;
  canManageAccess: boolean;
  canManageGroups: boolean;
  isLifetimeScoped: boolean;
  dbGroups: MemberAdminOptions["dbGroups"];
  selectedGroupIds: string[];
  effectivePerms: MemberEffectivePerms;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onError: (error: string | null) => void;
  onToggleGroup: (groupId: string) => void;
}) {
  const router = useRouter();
  const [directKeyToGrant, setDirectKeyToGrant] =
    React.useState<PermissionKey>("events.event.view");

  async function handleGrantDirect() {
    onBusyChange(true);
    onError(null);
    try {
      await grantDirectPermissionFn({
        data: { userId: memberId, permissionKey: directKeyToGrant },
      });
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not grant direct permission.");
    } finally {
      onBusyChange(false);
    }
  }

  async function handleRevokeDirect(permissionKey: PermissionKey) {
    onBusyChange(true);
    onError(null);
    try {
      await revokeDirectPermissionFn({
        data: { userId: memberId, permissionKey },
      });
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not revoke direct permission.");
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <section data-admin-tour="member-groups" className="admin-section overflow-hidden">
      <div className="border-b border-[var(--border)] px-5 py-4">
        <h2 className="text-sm font-semibold text-stone-900">Groups &amp; permissions</h2>
        <p className="text-xs text-stone-500">
          Database-backed staff groups decide which admin screens and actions this member can use.
        </p>
      </div>
      <div className="space-y-5 p-5">
        {!canManageGroups || isLifetimeScoped ? (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {isLifetimeScoped
              ? "Lifetime member scope cannot change membership type or staff groups."
              : "Requires members.member.manage_groups to edit group assignments."}
          </p>
        ) : null}

        <div className="grid gap-2 sm:grid-cols-2">
          {dbGroups.map((group) => {
            const checked = selectedGroupIds.includes(group.id);
            const editable = canManageGroups && !isLifetimeScoped;
            return (
              <label
                key={group.id}
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm ${
                  checked ? "border-amber-200 bg-amber-50/60" : "border-stone-200 bg-stone-50/50"
                } ${editable ? "cursor-pointer" : "opacity-60"}`}
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={checked}
                  disabled={!editable}
                  onChange={() => onToggleGroup(group.id)}
                />
                <span className="min-w-0">
                  <span className="block font-medium text-stone-800">{group.name}</span>
                  {group.description ? (
                    <span className="block text-xs text-stone-500">{group.description}</span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-stone-50/70 px-3.5 py-2.5 text-xs text-stone-600">
          {isSuperuser ? (
            <p className="font-medium text-emerald-800">
              Superuser (all permissions; bypasses group checks).
            </p>
          ) : null}
          <p className={isSuperuser ? "mt-1" : undefined}>
            Superuser status can only be granted or revoked from the CLI (
            <code>pnpm superuser</code>), never from the web UI.
          </p>
        </div>

        <div className="border-t border-[var(--border)] pt-4">
          <h3 className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
            Effective permissions
          </h3>
          {isSuperuser ? (
            <p className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
              All permissions (Superuser)
            </p>
          ) : effectivePerms.effective.length === 0 ? (
            <p className="mt-2 text-xs text-stone-500">
              No staff permissions assigned to this member.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
              {effectivePerms.effective.map((item) => {
                const meta = PERMISSION_BY_KEY.get(item.key);
                return (
                  <li
                    key={item.key}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-medium text-stone-800">{meta?.label ?? item.key}</span>{" "}
                      <code className="text-[11px] text-stone-500">{item.key}</code>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {item.sources.map((src) => (
                        <span
                          key={src}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            src === "Direct"
                              ? "bg-indigo-100 text-indigo-800"
                              : "bg-stone-100 text-stone-700"
                          }`}
                        >
                          {src}
                        </span>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {canManageAccess ? (
          <details className="rounded-xl border border-[var(--border)] bg-stone-50/50 p-3.5">
            <summary className="cursor-pointer text-xs font-semibold text-stone-800">
              Advanced: Direct permission grants ({effectivePerms.directPermissionKeys.length})
            </summary>
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="admin-input flex-1"
                  value={directKeyToGrant}
                  onChange={(event) => setDirectKeyToGrant(event.target.value as PermissionKey)}
                >
                  {PERMISSION_CATALOGUE.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {entry.area}: {entry.label} ({entry.key})
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleGrantDirect()}
                >
                  Grant direct
                </Button>
              </div>
              {effectivePerms.directPermissionKeys.length > 0 ? (
                <ul className="space-y-1.5">
                  {effectivePerms.directPermissionKeys.map((permKey) => (
                    <li
                      key={permKey}
                      className="flex items-center justify-between rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs"
                    >
                      <code>{permKey}</code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleRevokeDirect(permKey)}
                      >
                        Revoke
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </details>
        ) : null}
      </div>
    </section>
  );
}
