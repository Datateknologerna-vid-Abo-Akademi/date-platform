import * as React from "react";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

export type NewsPostDraft = {
  slug: string;
  categoryId: string;
  titleSv: string;
  titleEn: string;
  titleFi: string;
  bodySv: string;
  bodyEn: string;
  bodyFi: string;
  titleShine: boolean;
  publishedAt: string;
};

export const EMPTY_NEWS_POST_DRAFT: NewsPostDraft = {
  slug: "",
  categoryId: "",
  titleSv: "",
  titleEn: "",
  titleFi: "",
  bodySv: "",
  bodyEn: "",
  bodyFi: "",
  titleShine: false,
  publishedAt: "",
};

export function NewsPostFields({
  value,
  onChange,
  categories,
  canPublish = false,
  idPrefix = "news",
}: {
  value: NewsPostDraft;
  onChange: (patch: Partial<NewsPostDraft>) => void;
  categories: Array<{ id: string; nameSv: string }>;
  canPublish?: boolean;
  idPrefix?: string;
}) {
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const filled = {
    sv: Boolean(value.titleSv.trim() || value.bodySv.trim()),
    en: Boolean(value.titleEn.trim() || value.bodyEn.trim()),
    fi: Boolean(value.titleFi.trim() || value.bodyFi.trim()),
  };

  const languageLabel = activeLanguage === "sv" ? "SV" : activeLanguage === "en" ? "EN" : "FI";
  const titleId = `${idPrefix}-title-${activeLanguage}`;
  const titleValue =
    activeLanguage === "sv"
      ? value.titleSv
      : activeLanguage === "en"
        ? value.titleEn
        : value.titleFi;
  const bodyValue =
    activeLanguage === "sv" ? value.bodySv : activeLanguage === "en" ? value.bodyEn : value.bodyFi;

  function handleTitleChange(next: string) {
    if (activeLanguage === "sv") onChange({ titleSv: next });
    else if (activeLanguage === "en") onChange({ titleEn: next });
    else onChange({ titleFi: next });
  }

  function handleBodyChange(next: string) {
    if (activeLanguage === "sv") onChange({ bodySv: next });
    else if (activeLanguage === "en") onChange({ bodyEn: next });
    else onChange({ bodyFi: next });
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--foreground)]" htmlFor={titleId}>
            Title ({languageLabel})
          </label>
          <LanguageTabs
            label="Content language"
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={setActiveLanguage}
            filled={filled}
          />
        </div>
        <Input
          id={titleId}
          required={activeLanguage === "sv"}
          maxLength={255}
          value={titleValue}
          onChange={(event) => handleTitleChange(event.target.value)}
        />
        <p className="admin-help">Swedish is required. English and Finnish are optional.</p>
      </div>

      <CkeditorField
        key={`${idPrefix}-body-${activeLanguage}`}
        name={`${idPrefix}-body-${activeLanguage}`}
        label={`Body (${languageLabel})`}
        value={bodyValue}
        onChange={handleBodyChange}
        minHeight={320}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-slug`}>
          Slug
          <Input
            id={`${idPrefix}-slug`}
            required
            maxLength={50}
            pattern="[a-z0-9-]+"
            title="Lowercase letters, digits, and hyphens"
            value={value.slug}
            onChange={(event) => onChange({ slug: event.target.value })}
            placeholder="arsfest-2027"
          />
          <span className="admin-help">
            Public URL: /news/&lt;slug&gt;. Lowercase letters, digits, and hyphens.
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-category`}>
          Category
          <select
            id={`${idPrefix}-category`}
            className="admin-input"
            value={value.categoryId}
            disabled={categories.length === 0}
            onChange={(event) => onChange({ categoryId: event.target.value })}
          >
            <option value="">No category</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.nameSv}
              </option>
            ))}
          </select>
          <span className="admin-help">
            Categories group posts on the public news pages and author archives.
          </span>
        </label>
      </div>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">Display</legend>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={value.titleShine}
            onChange={(event) => onChange({ titleShine: event.target.checked })}
          />
          <span>
            Title shine
            <span className="admin-help block">
              Adds the animated shine treatment to the title on the public page.
            </span>
          </span>
        </label>
      </fieldset>

      {canPublish ? (
        <fieldset className="rounded-xl border border-[var(--border)] p-4">
          <legend className="px-1 text-xs font-semibold text-stone-600">
            {translateAdminPhrase("Publishing")}
          </legend>
          <div className="flex flex-wrap items-end gap-3">
            <label
              className="admin-label min-w-[240px] flex-1"
              htmlFor={`${idPrefix}-published-at`}
            >
              {translateAdminPhrase("Publish date and time (Europe/Helsinki, optional)")}
              <DateTimePicker
                variant="admin"
                id={`${idPrefix}-published-at`}
                value={value.publishedAt}
                onChange={(publishedAt) => onChange({ publishedAt })}
              />
            </label>
            {value.publishedAt ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange({ publishedAt: "" })}
              >
                {translateAdminPhrase("Clear")}
              </Button>
            ) : null}
          </div>
          <p className="admin-help mt-2">
            {translateAdminPhrase(
              "Leave blank to keep as a draft, or pick a future date and time in Europe/Helsinki to schedule publishing.",
            )}
          </p>
        </fieldset>
      ) : null}
    </div>
  );
}
