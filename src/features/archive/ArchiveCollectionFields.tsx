import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

export type ArchiveCollectionType = "documents" | "public_files";

export type ArchiveCollectionDraft = {
  slug: string;
  titleSv: string;
  titleEn: string;
  titleFi: string;
  collectionType: ArchiveCollectionType;
  hideForGulis: boolean;
};

export const EMPTY_ARCHIVE_COLLECTION_DRAFT: ArchiveCollectionDraft = {
  slug: "",
  titleSv: "",
  titleEn: "",
  titleFi: "",
  collectionType: "documents",
  hideForGulis: false,
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

const TYPE_HELP: Record<ArchiveCollectionType, string> = {
  documents: "Listed in the member archive, where members can download its documents.",
  public_files: "Stored as public archive files instead of member archive documents.",
};

export function ArchiveCollectionFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  typeLocked = false,
  idPrefix = "archive",
  titleError,
}: {
  value: ArchiveCollectionDraft;
  onChange: (patch: Partial<ArchiveCollectionDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  typeLocked?: boolean;
  idPrefix?: string;
  titleError?: string | null;
}) {
  const titleField = TITLE_BY_LANGUAGE[activeLanguage];
  const titleId = `${idPrefix}-title-${activeLanguage}`;
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--foreground)]" htmlFor={titleId}>
            {translateAdminPhrase("Title ({language})").replace(
              "{language}",
              LANGUAGE_LABEL[activeLanguage],
            )}
          </label>
          <LanguageTabs
            label={translateAdminPhrase("Title language")}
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
          id={titleId}
          required={activeLanguage === "sv"}
          maxLength={200}
          value={value[titleField]}
          onChange={(event) => onChange({ [titleField]: event.target.value })}
          aria-invalid={titleError ? true : undefined}
        />
        {titleError ? (
          <p role="alert" className="mt-1 text-xs font-medium text-red-700">
            {titleError}
          </p>
        ) : null}
        <p className="admin-help">
          {translateAdminPhrase("Swedish is required; English and Finnish are optional.")}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-slug`}>
          {translateAdminPhrase("Slug")}
          <Input
            id={`${idPrefix}-slug`}
            required
            maxLength={100}
            value={value.slug}
            onChange={(event) => onChange({ slug: event.target.value })}
            placeholder="styrelseprotokoll"
          />
          <span className="admin-help">
            {translateAdminPhrase("Used in the public URL: /archive/documents/<slug>.")}
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-type`}>
          {translateAdminPhrase("Collection type")}
          <select
            id={`${idPrefix}-type`}
            className="admin-input"
            disabled={typeLocked}
            value={value.collectionType}
            onChange={(event) =>
              onChange({ collectionType: event.target.value as ArchiveCollectionType })
            }
          >
            <option value="documents">{translateAdminPhrase("Documents")}</option>
            <option value="public_files">{translateAdminPhrase("Public files")}</option>
          </select>
          <span className="admin-help">
            {typeLocked
              ? translateAdminPhrase(
                  "Collection type cannot be changed while documents are stored in this collection.",
                )
              : translateAdminPhrase(TYPE_HELP[value.collectionType])}
          </span>
        </label>
      </div>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">
          {translateAdminPhrase("Freshman access")}
        </legend>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={value.hideForGulis}
            onChange={(event) => onChange({ hideForGulis: event.target.checked })}
          />
          <span>
            {translateAdminPhrase("Hide from freshmen")}
            <span className="admin-help block">
              {translateAdminPhrase("Freshmen cannot see this collection in the member archive.")}
            </span>
          </span>
        </label>
      </fieldset>
    </div>
  );
}
