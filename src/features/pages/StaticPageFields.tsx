import { Upload } from "lucide-react";
import * as React from "react";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { uploadFileToStorage } from "@/lib/uploads";

export type StaticPageDraft = {
  slug: string;
  titleSv: string;
  titleEn: string;
  titleFi: string;
  bodySv: string;
  bodyEn: string;
  bodyFi: string;
  membersOnly: boolean;
  backgroundImageKey: string;
};

export const EMPTY_STATIC_PAGE_DRAFT: StaticPageDraft = {
  slug: "",
  titleSv: "",
  titleEn: "",
  titleFi: "",
  bodySv: "",
  bodyEn: "",
  bodyFi: "",
  membersOnly: false,
  backgroundImageKey: "",
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

const BODY_BY_LANGUAGE: Record<AdminLanguage, "bodySv" | "bodyEn" | "bodyFi"> = {
  sv: "bodySv",
  en: "bodyEn",
  fi: "bodyFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = {
  sv: "SV",
  en: "EN",
  fi: "FI",
};

async function uploadStaticPageBackground(file: File): Promise<string> {
  const extension = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() : "jpg";
  const relativeKey = `pages/${crypto.randomUUID()}.${extension ?? "jpg"}`;
  const contentType = file.type || "image/jpeg";
  const finalized = await uploadFileToStorage({
    scope: "staticpages",
    relativeKey,
    contentType,
    file,
    errors: {
      presign: translateAdminPhrase("Could not prepare the background image upload."),
      put: translateAdminPhrase("Could not upload the background image."),
      finalize: translateAdminPhrase("Could not confirm the background image upload."),
    },
  });
  return finalized.storageKey;
}

export function StaticPageFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  idPrefix = "page",
  titleError,
  busy = false,
}: {
  value: StaticPageDraft;
  onChange: (patch: Partial<StaticPageDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  idPrefix?: string;
  titleError?: string | null;
  busy?: boolean;
}) {
  const [uploadingBackground, setUploadingBackground] = React.useState(false);
  const [backgroundError, setBackgroundError] = React.useState<string | null>(null);
  const titleField = TITLE_BY_LANGUAGE[activeLanguage];
  const bodyField = BODY_BY_LANGUAGE[activeLanguage];
  const filled = {
    sv: Boolean(value.titleSv.trim() || value.bodySv.trim()),
    en: Boolean(value.titleEn.trim() || value.bodyEn.trim()),
    fi: Boolean(value.titleFi.trim() || value.bodyFi.trim()),
  };
  const titleId = `${idPrefix}-title-${activeLanguage}`;

  async function handleBackgroundUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadingBackground(true);
    setBackgroundError(null);
    try {
      const key = await uploadStaticPageBackground(file);
      onChange({ backgroundImageKey: key });
    } catch (uploadError) {
      setBackgroundError(
        uploadError instanceof Error
          ? uploadError.message
          : translateAdminPhrase("Could not upload the background image."),
      );
    } finally {
      setUploadingBackground(false);
      event.target.value = "";
    }
  }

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
            label={translateAdminPhrase("Content language")}
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={onLanguageChange}
            filled={filled}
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

      <label className="admin-label max-w-md" htmlFor={`${idPrefix}-slug`}>
        {translateAdminPhrase("Slug")}
        <Input
          id={`${idPrefix}-slug`}
          required
          maxLength={50}
          pattern="[a-z0-9-]+"
          title={translateAdminPhrase("Lowercase letters, digits, and hyphens")}
          value={value.slug}
          onChange={(event) => onChange({ slug: event.target.value })}
          placeholder="info-sida"
        />
        <span className="admin-help">
          {translateAdminPhrase("Used in the public URL: /pages/<slug>.")}
        </span>
      </label>

      <CkeditorField
        key={`${idPrefix}-body-${activeLanguage}`}
        name={`${idPrefix}-body-${activeLanguage}`}
        label={translateAdminPhrase("Body ({language})").replace(
          "{language}",
          LANGUAGE_LABEL[activeLanguage],
        )}
        value={value[bodyField]}
        onChange={(html) => onChange({ [bodyField]: html })}
        minHeight={320}
      />

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">
          {translateAdminPhrase("Visibility")}
        </legend>
        <div>
          <label className="flex items-center gap-2 text-sm text-stone-700">
            <input
              type="checkbox"
              checked={value.membersOnly}
              onChange={(event) => onChange({ membersOnly: event.target.checked })}
            />
            {translateAdminPhrase("Members only")}
          </label>
          <p className="admin-help">
            {translateAdminPhrase("Only signed-in members can view this page.")}
          </p>
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">
          {translateAdminPhrase("Background image")}
        </legend>
        <p className="admin-help">
          {translateAdminPhrase(
            "Optional image shown behind the page content. A wide landscape image works best.",
          )}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="admin-secondary-button cursor-pointer">
            <Upload className="h-4 w-4" />
            {translateAdminPhrase(uploadingBackground ? "Uploading..." : "Upload background")}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="sr-only"
              disabled={uploadingBackground || busy}
              onChange={(event) => void handleBackgroundUpload(event)}
            />
          </label>
          {value.backgroundImageKey ? (
            <>
              <span className="break-all text-xs text-stone-500">{value.backgroundImageKey}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || uploadingBackground}
                onClick={() => onChange({ backgroundImageKey: "" })}
              >
                {translateAdminPhrase("Remove")}
              </Button>
            </>
          ) : (
            <span className="text-xs text-stone-500">
              {translateAdminPhrase("No background image")}
            </span>
          )}
        </div>
        {backgroundError ? (
          <p role="alert" className="mt-2 text-sm font-medium text-red-700">
            {translateAdminPhrase(backgroundError)}
          </p>
        ) : null}
      </fieldset>
    </div>
  );
}
