import type { PermissionProfile } from "@associations/schema";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

export const PERMISSION_PROFILE_OPTIONS: Array<{
  value: PermissionProfile;
  label: string;
  description: string;
}> = [
  {
    value: "freshman",
    label: "Freshman (Gulnäbb)",
    description: "Archive allowed (with eligibility), members polls only.",
  },
  {
    value: "ordinary",
    label: "Ordinary (Ordinarie)",
    description: "Archive allowed, ordinary polls allowed, voting polls with active subscription.",
  },
  {
    value: "supporting",
    label: "Supporting (Stödjande)",
    description: "Archive denied, members polls only.",
  },
  {
    value: "senior",
    label: "Senior (Seniormedlem)",
    description: "Archive allowed, members polls only.",
  },
  {
    value: "non_voting",
    label: "Non-voting (Extra medlem)",
    description: "Archive and ordinary publications allowed, excluded from ordinary/voting polls.",
  },
];

export type MembershipTypeDraft = {
  name: string;
  permissionProfile: PermissionProfile;
};

export const EMPTY_MEMBERSHIP_TYPE_DRAFT: MembershipTypeDraft = {
  name: "",
  permissionProfile: "ordinary",
};

export function MembershipTypeFields({
  value,
  onChange,
  idPrefix = "membership-type",
}: {
  value: MembershipTypeDraft;
  onChange: (patch: Partial<MembershipTypeDraft>) => void;
  idPrefix?: string;
}) {
  const selected = PERMISSION_PROFILE_OPTIONS.find(
    (option) => option.value === value.permissionProfile,
  );
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-name`}>
          {translateAdminPhrase("Name")}
          <Input
            id={`${idPrefix}-name`}
            required
            maxLength={120}
            value={value.name}
            onChange={(event) => onChange({ name: event.target.value })}
            placeholder={translateAdminPhrase("e.g. Ordinarie medlem, Gulnäbb, Evig SF:are")}
          />
          <span className="admin-help">
            {translateAdminPhrase("Shown in member signup and admin member details.")}
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-profile`}>
          {translateAdminPhrase("Permission profile")}
          <select
            id={`${idPrefix}-profile`}
            className="admin-input"
            value={value.permissionProfile}
            onChange={(event) =>
              onChange({ permissionProfile: event.target.value as PermissionProfile })
            }
          >
            {PERMISSION_PROFILE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {translateAdminPhrase(option.label)}
              </option>
            ))}
          </select>
          <span className="admin-help">
            {selected ? translateAdminPhrase(selected.description) : null}
          </span>
        </label>
      </div>
      <p className="text-xs text-stone-500">
        {translateAdminPhrase(
          "The permission profile controls polls, archive, and publications access for members with this membership type.",
        )}
      </p>
    </div>
  );
}
