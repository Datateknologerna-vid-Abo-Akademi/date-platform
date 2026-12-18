import { Search } from "lucide-react";
import * as React from "react";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { searchAdminMembersFn } from "@/features/members/server-fns";

export interface MemberPickerOption {
  id: string;
  name: string;
  email: string;
}

/**
 * Searchable member selector that augments initial options with live server
 * search via `searchAdminMembersFn`, avoiding the 500-member dropdown cap on
 * larger associations while preserving native `<select>` semantics.
 */
export function AdminMemberPicker({
  id,
  value,
  onChange,
  initialMembers,
  placeholderOption,
  required = false,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (memberId: string, selected?: MemberPickerOption) => void;
  initialMembers: MemberPickerOption[];
  placeholderOption: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const [query, setQuery] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [remoteMatches, setRemoteMatches] = React.useState<MemberPickerOption[]>([]);

  React.useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteMatches([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchAdminMembersFn({ data: { query: trimmed, pageSize: 25 } })
        .then((res) => {
          if (cancelled) return;
          setRemoteMatches(
            res.items.map((item) => ({
              id: item.id,
              name: item.name,
              email: item.email,
            })),
          );
        })
        .catch(() => {
          if (!cancelled) setRemoteMatches([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const options = React.useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    const byId = new Map<string, MemberPickerOption>();
    for (const member of remoteMatches) {
      byId.set(member.id, member);
    }
    for (const member of initialMembers) {
      if (
        !trimmed ||
        member.id === value ||
        member.name.toLowerCase().includes(trimmed) ||
        member.email.toLowerCase().includes(trimmed)
      ) {
        if (!byId.has(member.id)) {
          byId.set(member.id, member);
        }
      }
    }
    if (value && !byId.has(value)) {
      const existing = initialMembers.find((member) => member.id === value);
      if (existing) byId.set(existing.id, existing);
    }
    return Array.from(byId.values());
  }, [initialMembers, remoteMatches, query, value]);

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-stone-400" />
        <Input
          type="search"
          value={query}
          disabled={disabled}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={translateAdminPhrase("Search members...")}
          aria-label={translateAdminPhrase("Search members...")}
          className="h-8 pl-8 text-xs"
        />
      </div>
      <select
        id={id}
        className="admin-input"
        value={value}
        required={required}
        disabled={disabled}
        onChange={(event) => {
          const nextId = event.target.value;
          const found = options.find((member) => member.id === nextId);
          onChange(nextId, found);
        }}
      >
        <option value="">{placeholderOption}</option>
        {options.map((member) => (
          <option key={member.id} value={member.id}>
            {member.name} ({member.email})
          </option>
        ))}
      </select>
      {searching ? (
        <span className="admin-help">{translateAdminPhrase("Searching...")}</span>
      ) : null}
    </div>
  );
}
