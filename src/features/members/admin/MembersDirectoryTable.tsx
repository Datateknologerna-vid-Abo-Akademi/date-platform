import { Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { AdminPagination } from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { translateAdminPhrase } from "@/features/admin/copy";
import { getDisplayEmail } from "@/platform/email/placeholder";
import type { searchAdminMembersFn } from "../server-fns";

type MemberPage = Awaited<ReturnType<typeof searchAdminMembersFn>>;
type Member = MemberPage["items"][number];

export function MembersDirectoryTable({
  directory,
  canBulkSelect,
  selected,
  onToggleAll,
  onToggle,
  onOpenMember,
  onPageChange,
}: {
  directory: MemberPage;
  canBulkSelect: boolean;
  selected: Set<string>;
  onToggleAll: () => void;
  onToggle: (memberId: string) => void;
  onOpenMember: (memberId: string) => void;
  onPageChange: (page: number) => void;
}) {
  const filtered = directory.items;
  const allVisibleSelected =
    filtered.length > 0 && filtered.every((member) => selected.has(member.id));

  return (
    <>
      {filtered.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-stone-500">No members match this view.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm md:min-w-[780px]">
            <thead>
              <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                {canBulkSelect ? (
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={onToggleAll}
                      aria-label="Select all visible members"
                    />
                  </th>
                ) : null}
                <th className="px-4 py-3">{translateAdminPhrase("Member")}</th>
                <th className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Membership")}
                </th>
                <th className="px-4 py-3">{translateAdminPhrase("Status")}</th>
                <th className="hidden px-4 py-3 lg:table-cell">
                  {translateAdminPhrase("Capabilities")}
                </th>
                <th className="hidden px-4 py-3 md:table-cell">{translateAdminPhrase("2FA")}</th>
                <th className="px-5 py-3 text-right">{translateAdminPhrase("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {filtered.map((member: Member) => {
                const groups = member.staffGroups;
                return (
                  <tr
                    key={member.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) => onAdminRowClick(event, () => onOpenMember(member.id))}
                  >
                    {canBulkSelect ? (
                      <td className="px-4 py-3" data-no-row-click>
                        <input
                          type="checkbox"
                          checked={selected.has(member.id)}
                          onChange={() => onToggle(member.id)}
                          aria-label={`Select ${member.name}`}
                        />
                      </td>
                    ) : null}
                    <td className="px-4 py-3">
                      <Link
                        to="/admin/members/$memberId"
                        params={{ memberId: member.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {member.name}
                      </Link>
                      <p className="text-xs text-stone-500">
                        {member.username ? `@${member.username} · ` : ""}
                        {getDisplayEmail(member.email) ?? (
                          <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            No email
                          </span>
                        )}
                      </p>
                      {member.membershipTypeName ? (
                        <p className="mt-0.5 text-xs text-stone-500 md:hidden">
                          {member.membershipTypeName}
                        </p>
                      ) : null}
                    </td>
                    <td className="hidden px-4 py-3 text-stone-600 md:table-cell">
                      {member.membershipTypeName ?? "-"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${
                          member.isActive
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-stone-100 text-stone-500"
                        }`}
                      >
                        {member.isActive
                          ? translateAdminPhrase("Active")
                          : translateAdminPhrase("Pending")}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 lg:table-cell">
                      {groups.length === 0 ? (
                        <span className="text-xs text-stone-400">
                          {translateAdminPhrase("None")}
                        </span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {groups.slice(0, 2).map((value) => (
                            <span
                              key={value}
                              className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                            >
                              {value}
                            </span>
                          ))}
                          {groups.length > 2 ? (
                            <span className="text-[10px] text-stone-400">+{groups.length - 2}</span>
                          ) : null}
                        </span>
                      )}
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      {member.twoFactorEnabled ? (
                        <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <span className="text-xs text-stone-400">-</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Link
                        to="/admin/members/$memberId"
                        params={{ memberId: member.id }}
                        className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                      >
                        {translateAdminPhrase("Edit")}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AdminPagination
        page={directory.page}
        totalPages={directory.totalPages}
        totalCount={directory.totalCount}
        itemLabel={translateAdminPhrase("members")}
        embedded
        onPrevious={() => onPageChange(directory.page - 1)}
        onNext={() => onPageChange(directory.page + 1)}
      />
    </>
  );
}
