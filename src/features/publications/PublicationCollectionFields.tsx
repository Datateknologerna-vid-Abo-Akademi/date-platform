import { Upload } from "lucide-react";
import * as React from "react";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uploadPublicationAsset } from "./upload";
import type { PublicationAccessMode } from "./validation";

export type PublicationCollectionDraft = {
  slug: string;
  titleSv: string;
  titleEn: string;
  titleFi: string;
  description: string;
  coverImageKey: string;
  accessMode: PublicationAccessMode;
  password: string;
  allowedMembershipTypeIds: string[];
  sortOrder: string;
};

export const EMPTY_PUBLICATION_COLLECTION_DRAFT: PublicationCollectionDraft = {
  slug: "",
  titleSv: "",
  titleEn: "",
  titleFi: "",
  description: "",
  coverImageKey: "",
  accessMode: "public",
  password: "",
  allowedMembershipTypeIds: [],
  sortOrder: "0",
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = {
  sv: "SV",
  en: "EN",
  fi: "FI",
};

const ACCESS_DESCRIPTIONS: Record<PublicationAccessMode, string> = {
  public: "Anyone can open the collection and its public issues.",
  login: "Visitors must be signed in to open the collection.",
  membership_types: "Only signed-in members with the selected membership types can open it.",
  password: "Visitors must enter the password before they can open the collection.",
  hidden: "The collection is hidden from everyone on the public site.",
};

export function PublicationCollectionFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  membershipTypes,
  hasPassword = false,
  slugFixed = false,
  idPrefix = "collection",
  titleError,
  busy = false,
}: {
  value: PublicationCollectionDraft;
  onChange: (patch: Partial<PublicationCollectionDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  membershipTypes: Array<{ id: string; name: string }>;
  hasPassword?: boolean;
  slugFixed?: boolean;
  idPrefix?: string;
  titleError?: string | null;
  busy?: boolean;
}) {
  const [uploadingCover, setUploadingCover] = React.useState(false);
  const [coverError, setCoverError] = React.useState<string | null>(null);
  const titleField = TITLE_BY_LANGUAGE[activeLanguage];
  const filled = {
    sv: Boolean(value.titleSv.trim()),
    en: Boolean(value.titleEn.trim()),
    fi: Boolean(value.titleFi.trim()),
  };
  const titleId = `${idPrefix}-title-${activeLanguage}`;

  async function handleCoverUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    setCoverError(null);
    try {
      const key = await uploadPublicationAsset(file, "cover");
      onChange({ coverImageKey: key });
    } catch (uploadError) {
      setCoverError(
        uploadError instanceof Error ? uploadError.message : "Could not upload the cover image.",
      );
    } finally {
      setUploadingCover(false);
      event.target.value = "";
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--foreground)]" htmlFor={titleId}>
            Title ({LANGUAGE_LABEL[activeLanguage]})
          </label>
          <LanguageTabs
            label="Title language"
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
        <p className="admin-help">Swedish is required; English and Finnish are optional.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px]">
        {slugFixed ? (
          <div>
            <p className="admin-label">Slug</p>
            <div className="flex h-9 items-center rounded-md border border-[var(--border)] bg-stone-50 px-3 font-mono text-xs text-stone-600">
              <span className="truncate">/publications/{value.slug}</span>
            </div>
            <p className="admin-help">Fixed once the collection is created.</p>
          </div>
        ) : (
          <label className="admin-label" htmlFor={`${idPrefix}-slug`}>
            Slug
            <Input
              id={`${idPrefix}-slug`}
              required
              maxLength={100}
              value={value.slug}
              onChange={(event) => onChange({ slug: event.target.value })}
              placeholder="medlemsbladet"
            />
            <span className="admin-help">Public URL: /publications/&lt;slug&gt;.</span>
          </label>
        )}

        <label className="admin-label" htmlFor={`${idPrefix}-access`}>
          Access mode
          <select
            id={`${idPrefix}-access`}
            className="admin-input"
            value={value.accessMode}
            onChange={(event) =>
              onChange({ accessMode: event.target.value as PublicationAccessMode })
            }
          >
            <option value="public">Public</option>
            <option value="login">Signed-in members</option>
            <option value="membership_types">Selected membership types</option>
            <option value="password">Password protected</option>
            <option value="hidden">Hidden</option>
          </select>
          <span className="admin-help">{ACCESS_DESCRIPTIONS[value.accessMode]}</span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-order`}>
          Sort order
          <Input
            id={`${idPrefix}-order`}
            type="number"
            min={0}
            max={10_000}
            value={value.sortOrder}
            onChange={(event) => onChange({ sortOrder: event.target.value })}
          />
          <span className="admin-help">Lower first.</span>
        </label>
      </div>

      <label className="admin-label" htmlFor={`${idPrefix}-description`}>
        Description
        <textarea
          id={`${idPrefix}-description`}
          className="admin-input"
          rows={3}
          value={value.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
        <span className="admin-help">Shown on the public publications page.</span>
      </label>

      {value.accessMode === "password" ? (
        <label className="admin-label max-w-sm" htmlFor={`${idPrefix}-password`}>
          {hasPassword ? "New password (leave blank to keep current)" : "Password"}
          <Input
            id={`${idPrefix}-password`}
            type="password"
            autoComplete="new-password"
            value={value.password}
            onChange={(event) => onChange({ password: event.target.value })}
          />
          <span className="admin-help">Members need this password to open the collection.</span>
        </label>
      ) : null}

      {value.accessMode === "membership_types" ? (
        <fieldset className="rounded-xl border border-[var(--border)] p-4">
          <legend className="px-1 text-xs font-semibold text-stone-600">
            Allowed membership types
          </legend>
          <p className="admin-help">Select the membership types that can open this collection.</p>
          {membershipTypes.length === 0 ? (
            <p className="mt-2 text-sm text-stone-500">No membership types are configured.</p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {membershipTypes.map((membershipType) => (
                <label
                  key={membershipType.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-stone-700"
                >
                  <input
                    type="checkbox"
                    checked={value.allowedMembershipTypeIds.includes(membershipType.id)}
                    onChange={(event) =>
                      onChange({
                        allowedMembershipTypeIds: event.target.checked
                          ? [...value.allowedMembershipTypeIds, membershipType.id]
                          : value.allowedMembershipTypeIds.filter((id) => id !== membershipType.id),
                      })
                    }
                  />
                  {membershipType.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      ) : null}

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">Cover image</legend>
        <p className="admin-help">Optional image shown on the public publications page.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="admin-secondary-button cursor-pointer">
            <Upload className="h-4 w-4" />
            {uploadingCover ? "Uploading..." : "Upload cover"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={uploadingCover || busy}
              onChange={(event) => void handleCoverUpload(event)}
            />
          </label>
          {value.coverImageKey ? (
            <>
              <span className="break-all text-xs text-stone-500">{value.coverImageKey}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || uploadingCover}
                onClick={() => onChange({ coverImageKey: "" })}
              >
                Remove
              </Button>
            </>
          ) : (
            <span className="text-xs text-stone-500">No cover image</span>
          )}
        </div>
        <label className="admin-label mt-3" htmlFor={`${idPrefix}-cover-key`}>
          Cover image key
          <Input
            id={`${idPrefix}-cover-key`}
            value={value.coverImageKey}
            onChange={(event) => onChange({ coverImageKey: event.target.value })}
            placeholder="editor/pub-cover-..."
          />
        </label>
        {coverError ? (
          <p role="alert" className="mt-2 text-sm font-medium text-red-700">
            {coverError}
          </p>
        ) : null}
      </fieldset>
    </div>
  );
}
