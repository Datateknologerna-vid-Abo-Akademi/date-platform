import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Input } from "@/components/ui/input";

export type NewsCategoryDraft = {
  slug: string;
  nameSv: string;
  nameEn: string;
  nameFi: string;
};

export const EMPTY_NEWS_CATEGORY_DRAFT: NewsCategoryDraft = {
  slug: "",
  nameSv: "",
  nameEn: "",
  nameFi: "",
};

const NAME_FIELD_BY_LANGUAGE: Record<AdminLanguage, keyof NewsCategoryDraft> = {
  sv: "nameSv",
  en: "nameEn",
  fi: "nameFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = {
  sv: "SV",
  en: "EN",
  fi: "FI",
};

export function NewsCategoryFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  idPrefix = "category",
  nameError,
}: {
  value: NewsCategoryDraft;
  onChange: (patch: Partial<NewsCategoryDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  idPrefix?: string;
  nameError?: string | null;
}) {
  const field = NAME_FIELD_BY_LANGUAGE[activeLanguage];
  const filled = {
    sv: Boolean(value.nameSv.trim()),
    en: Boolean(value.nameEn.trim()),
    fi: Boolean(value.nameFi.trim()),
  };
  const inputId = `${idPrefix}-name-${activeLanguage}`;

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--foreground)]" htmlFor={inputId}>
            Name ({LANGUAGE_LABEL[activeLanguage]})
          </label>
          <LanguageTabs
            label="Category name language"
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={onLanguageChange}
            filled={filled}
          />
        </div>
        <Input
          id={inputId}
          required={activeLanguage === "sv"}
          maxLength={120}
          value={String(value[field])}
          onChange={(event) => onChange({ [field]: event.target.value })}
          aria-invalid={nameError ? true : undefined}
        />
        {nameError ? (
          <p role="alert" className="mt-1 text-xs font-medium text-red-700">
            {nameError}
          </p>
        ) : null}
        <p className="admin-help">Swedish is required; English and Finnish are optional.</p>
      </div>

      <label className="admin-label max-w-md" htmlFor={`${idPrefix}-slug`}>
        Slug
        <Input
          id={`${idPrefix}-slug`}
          required
          maxLength={80}
          pattern="[a-zA-Z0-9-]+"
          title="Letters, digits, and hyphens"
          value={value.slug}
          onChange={(event) => onChange({ slug: event.target.value })}
          placeholder="styrelsen"
        />
        <span className="admin-help">Used in the public news category URL.</span>
      </label>
    </div>
  );
}
