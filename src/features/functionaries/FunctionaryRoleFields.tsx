import {
  type AdminLanguage,
  LanguageTabs,
  TITLE_BY_LANGUAGE,
} from "@/components/admin/language-tabs";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

export type FunctionaryRoleDraft = {
  titleSv: string;
  titleEn: string;
  titleFi: string;
  sortOrder: string;
  isBoard: boolean;
  isTutor: boolean;
  isActive: boolean;
};

export const EMPTY_FUNCTIONARY_ROLE_DRAFT: FunctionaryRoleDraft = {
  titleSv: "",
  titleEn: "",
  titleFi: "",
  sortOrder: "10",
  isBoard: false,
  isTutor: false,
  isActive: true,
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export function FunctionaryRoleFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  idPrefix = "role",
}: {
  value: FunctionaryRoleDraft;
  onChange: (patch: Partial<FunctionaryRoleDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  idPrefix?: string;
}) {
  const titleField = TITLE_BY_LANGUAGE[activeLanguage];
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label
            className="text-xs font-semibold text-[var(--foreground)]"
            htmlFor={`${idPrefix}-title-${activeLanguage}`}
          >
            Title ({LANGUAGE_LABEL[activeLanguage]})
          </label>
          <LanguageTabs
            label="Title language"
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={onLanguageChange}
            filled={{
              sv: Boolean(value.titleSv.trim()),
              en: Boolean(value.titleEn.trim()),
              fi: Boolean(value.titleFi.trim()),
            }}
          />
        </div>
        <Input
          id={`${idPrefix}-title-${activeLanguage}`}
          required={activeLanguage === "sv"}
          maxLength={160}
          value={value[titleField]}
          onChange={(event) => onChange({ [titleField]: event.target.value })}
          placeholder={
            activeLanguage === "sv"
              ? "Ordförande"
              : activeLanguage === "en"
                ? "Chairperson"
                : "Puheenjohtaja"
          }
        />
        <p className="admin-help">Swedish is required; English and Finnish are optional.</p>
      </div>

      <label className="admin-label max-w-[180px]" htmlFor={`${idPrefix}-sort`}>
        Sort order
        <Input
          id={`${idPrefix}-sort`}
          type="number"
          min={0}
          max={10_000}
          required
          value={value.sortOrder}
          onChange={(event) => onChange({ sortOrder: event.target.value })}
        />
        <span className="admin-help">Lower numbers appear first in the public list.</span>
      </label>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">Public section</legend>
        <p className="admin-help">
          Choose where the role appears on the public functionaries page. Sections are mutually
          exclusive: board takes precedence over tutor, and leaving both unchecked places the role
          under other functionaries.
        </p>
        <div className="mt-3 flex flex-wrap gap-6 text-sm text-stone-700">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={value.isBoard}
              onChange={(event) => onChange({ isBoard: event.target.checked })}
            />
            <span>
              Board role
              <span className="admin-help block">Shown in the board section.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={value.isTutor}
              onChange={(event) => onChange({ isTutor: event.target.checked })}
            />
            <span>
              Tutor role
              <span className="admin-help block">Shown in the tutor section.</span>
            </span>
          </label>
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">
          {translateAdminPhrase("Self-service signup")}
        </legend>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input
            id={`${idPrefix}-active`}
            type="checkbox"
            checked={value.isActive}
            onChange={(event) => onChange({ isActive: event.target.checked })}
          />
          <span>
            {translateAdminPhrase("Active for self-signup")}
            <span className="admin-help block">
              {translateAdminPhrase(
                "Inactive roles are hidden from member self-service signup while preserving historical assignments.",
              )}
            </span>
          </span>
        </label>
      </fieldset>
    </div>
  );
}
