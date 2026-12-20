import { translateAdminPhrase } from "@/features/admin/copy";
import type { listMemberAdminOptionsFn } from "../server-fns";

type MemberAdminOptions = Awaited<ReturnType<typeof listMemberAdminOptionsFn>>;

export type MemberSearch = {
  q?: string;
  status?: "all" | "active" | "pending";
  type?: string;
  group?: string;
  year?: number;
  tfa?: "all" | "enabled" | "disabled";
  joined?: "any" | "30d" | "year";
  page?: number;
};

export const MEMBER_SEARCH_DEFAULTS = {
  status: "all",
  type: "all",
  group: "all",
  tfa: "all",
  joined: "any",
} as const;

export function buildMemberActiveFilters(
  search: MemberSearch,
  callbacks: {
    onClearQuery: () => void;
    onUpdate: (patch: Partial<MemberSearch>) => void;
  },
) {
  return [
    ...(search.q
      ? [
          {
            key: "q",
            label: `Search: ${search.q}`,
            onRemove: callbacks.onClearQuery,
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            label: `Status: ${search.status === "active" ? "Active" : "Pending"}`,
            onRemove: () => callbacks.onUpdate({ status: undefined }),
          },
        ]
      : []),
    ...(search.type
      ? [
          {
            key: "type",
            label: `Membership: ${search.type}`,
            onRemove: () => callbacks.onUpdate({ type: undefined }),
          },
        ]
      : []),
    ...(search.group
      ? [
          {
            key: "group",
            label: `Capability: ${search.group}`,
            onRemove: () => callbacks.onUpdate({ group: undefined }),
          },
        ]
      : []),
    ...(search.year
      ? [
          {
            key: "year",
            label: `Admission year: ${search.year}`,
            onRemove: () => callbacks.onUpdate({ year: undefined }),
          },
        ]
      : []),
    ...(search.tfa
      ? [
          {
            key: "tfa",
            label: `2FA: ${search.tfa === "enabled" ? "Enabled" : "Not enabled"}`,
            onRemove: () => callbacks.onUpdate({ tfa: undefined }),
          },
        ]
      : []),
    ...(search.joined
      ? [
          {
            key: "joined",
            label: `Joined: ${search.joined === "30d" ? "Last 30 days" : "Last year"}`,
            onRemove: () => callbacks.onUpdate({ joined: undefined }),
          },
        ]
      : []),
  ];
}

export function MembersFilterControls({
  search,
  membershipTypes,
  availableGroups,
  admissionYears,
  onUpdate,
}: {
  search: MemberSearch;
  membershipTypes: MemberAdminOptions["membershipTypes"];
  availableGroups: string[];
  admissionYears: number[];
  onUpdate: (patch: Partial<MemberSearch>) => void;
}) {
  const status = search.status ?? "all";
  const typeFilter = search.type ?? "all";
  const capability = search.group ?? "all";
  const yearFilter = search.year ? String(search.year) : "all";
  const twoFactor = search.tfa ?? "all";
  const joined = search.joined ?? "any";

  return (
    <>
      <label className="admin-label" htmlFor="member-filter-status">
        {translateAdminPhrase("Status")}
        <select
          id="member-filter-status"
          className="admin-input h-9 py-0"
          value={status}
          onChange={(event) => onUpdate({ status: event.target.value as MemberSearch["status"] })}
        >
          <option value="all">{translateAdminPhrase("All statuses")}</option>
          <option value="active">{translateAdminPhrase("Active")}</option>
          <option value="pending">{translateAdminPhrase("Pending")}</option>
        </select>
      </label>
      <label className="admin-label" htmlFor="member-filter-type">
        Membership
        <select
          id="member-filter-type"
          className="admin-input h-9 py-0"
          value={typeFilter}
          onChange={(event) => onUpdate({ type: event.target.value })}
        >
          <option value="all">{translateAdminPhrase("All types")}</option>
          {membershipTypes.map((type) => (
            <option key={type.id} value={type.name}>
              {type.name}
            </option>
          ))}
        </select>
      </label>
      <label className="admin-label" htmlFor="member-filter-capability">
        Capability
        <select
          id="member-filter-capability"
          className="admin-input h-9 py-0"
          value={capability}
          onChange={(event) => onUpdate({ group: event.target.value })}
        >
          <option value="all">Any capability</option>
          {availableGroups.map((groupName) => (
            <option key={groupName} value={groupName}>
              {groupName}
            </option>
          ))}
        </select>
      </label>
      <label className="admin-label" htmlFor="member-filter-year">
        Admission year
        <select
          id="member-filter-year"
          className="admin-input h-9 py-0"
          value={yearFilter}
          onChange={(event) =>
            onUpdate({
              year:
                event.target.value === "all" ? undefined : Number.parseInt(event.target.value, 10),
            })
          }
        >
          <option value="all">Any year</option>
          {admissionYears.map((yr) => (
            <option key={yr} value={String(yr)}>
              {yr}
            </option>
          ))}
        </select>
      </label>
      <label className="admin-label" htmlFor="member-filter-2fa">
        {translateAdminPhrase("2FA")}
        <select
          id="member-filter-2fa"
          className="admin-input h-9 py-0"
          value={twoFactor}
          onChange={(event) => onUpdate({ tfa: event.target.value as MemberSearch["tfa"] })}
        >
          <option value="all">Any</option>
          <option value="enabled">{translateAdminPhrase("Enabled")}</option>
          <option value="disabled">Not enabled</option>
        </select>
      </label>
      <label className="admin-label" htmlFor="member-filter-joined">
        Joined
        <select
          id="member-filter-joined"
          className="admin-input h-9 py-0"
          value={joined}
          onChange={(event) => onUpdate({ joined: event.target.value as MemberSearch["joined"] })}
        >
          <option value="any">Any time</option>
          <option value="30d">Last 30 days</option>
          <option value="year">Last year</option>
        </select>
      </label>
    </>
  );
}
