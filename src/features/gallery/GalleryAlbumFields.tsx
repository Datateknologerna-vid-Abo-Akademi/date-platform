import { ImageOff, Trash2, Upload } from "lucide-react";
import * as React from "react";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { prepareCoverOrBackgroundImage } from "@/lib/image-processing";
import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";

const COVER_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif";

export type GalleryAlbumDraft = {
  slug: string;
  titleSv: string;
  titleEn: string;
  titleFi: string;
  year: string;
  membersOnly: boolean;
  hideForGulis: boolean;
  redirectUrl: string;
  publishedAt: string;
  coverPhotoKey: string | null;
  coverPreviewUrl: string | null;
};

export function emptyGalleryAlbumDraft(year: number): GalleryAlbumDraft {
  return {
    slug: "",
    titleSv: "",
    titleEn: "",
    titleFi: "",
    year: String(year),
    membersOnly: true,
    hideForGulis: false,
    redirectUrl: "",
    publishedAt: "",
    coverPhotoKey: null,
    coverPreviewUrl: null,
  };
}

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

function fileNameFromKey(storageKey: string): string {
  const parts = storageKey.split("/");
  return parts[parts.length - 1] ?? storageKey;
}

export function GalleryAlbumFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  slugFixed = false,
  canUploadCover = false,
  idPrefix = "album",
  titleError,
}: {
  value: GalleryAlbumDraft;
  onChange: (patch: Partial<GalleryAlbumDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  slugFixed?: boolean;
  canUploadCover?: boolean;
  idPrefix?: string;
  titleError?: string | null;
}) {
  const field = TITLE_BY_LANGUAGE[activeLanguage];
  const filled = {
    sv: Boolean(value.titleSv.trim()),
    en: Boolean(value.titleEn.trim()),
    fi: Boolean(value.titleFi.trim()),
  };
  const titleId = `${idPrefix}-title-${activeLanguage}`;
  const [coverUploading, setCoverUploading] = React.useState(false);
  const [coverError, setCoverError] = React.useState<string | null>(null);
  const [failedPreviewUrl, setFailedPreviewUrl] = React.useState<string | null>(null);
  const localBlobUrlRef = React.useRef<string | null>(null);
  const previewFailed = Boolean(
    value.coverPreviewUrl && failedPreviewUrl === value.coverPreviewUrl,
  );

  React.useEffect(() => {
    return () => {
      if (localBlobUrlRef.current) {
        URL.revokeObjectURL(localBlobUrlRef.current);
        localBlobUrlRef.current = null;
      }
    };
  }, []);

  async function handleCoverUpload(file: File | null) {
    if (!file) return;
    setCoverError(null);
    setCoverUploading(true);
    try {
      const prepared = await prepareCoverOrBackgroundImage(file, 1920);
      const ext = sanitizeUploadExtension(prepared.file.name, "jpg");
      const relativeKey = `gallery/covers/${crypto.randomUUID()}.${ext}`;
      const contentType = prepared.file.type || "image/jpeg";
      const finalized = await uploadFileToStorage({
        scope: "gallery",
        relativeKey,
        contentType,
        file: prepared.file,
        errors: {
          presign: "Could not prepare the cover image upload.",
          put: "Could not upload the cover image.",
          finalize: "Could not confirm the cover image upload.",
        },
      });
      if (localBlobUrlRef.current) {
        URL.revokeObjectURL(localBlobUrlRef.current);
      }
      const nextPreview =
        typeof URL.createObjectURL === "function"
          ? URL.createObjectURL(prepared.file)
          : (finalized.url ?? null);
      if (nextPreview?.startsWith("blob:")) {
        localBlobUrlRef.current = nextPreview;
      } else {
        localBlobUrlRef.current = null;
      }
      onChange({
        coverPhotoKey: finalized.storageKey,
        coverPreviewUrl: nextPreview,
      });
    } catch (uploadError) {
      setCoverError(
        uploadError instanceof Error ? uploadError.message : "Could not upload the cover image.",
      );
    } finally {
      setCoverUploading(false);
    }
  }

  function clearCover() {
    setCoverError(null);
    if (localBlobUrlRef.current) {
      URL.revokeObjectURL(localBlobUrlRef.current);
      localBlobUrlRef.current = null;
    }
    onChange({ coverPhotoKey: null, coverPreviewUrl: null });
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--foreground)]" htmlFor={titleId}>
            Title ({LANGUAGE_LABEL[activeLanguage]})
          </label>
          <LanguageTabs
            label="Album title language"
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
          value={String(value[field])}
          onChange={(event) => onChange({ [field]: event.target.value })}
          aria-invalid={titleError ? true : undefined}
        />
        {titleError ? (
          <p role="alert" className="mt-1 text-xs font-medium text-red-700">
            {titleError}
          </p>
        ) : null}
        <p className="admin-help">Swedish is required; English and Finnish are optional.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)]">
        <label className="admin-label" htmlFor={`${idPrefix}-year`}>
          Year
          <Input
            id={`${idPrefix}-year`}
            type="number"
            required
            min={1900}
            max={3000}
            value={value.year}
            onChange={(event) => onChange({ year: event.target.value })}
          />
          <span className="admin-help">Groups and sorts albums.</span>
        </label>

        {slugFixed ? (
          <div>
            <p className="admin-label">Slug</p>
            <div className="flex h-9 items-center rounded-md border border-[var(--border)] bg-stone-50 px-3 font-mono text-xs text-stone-600">
              <span className="truncate">/gallery/{value.slug}</span>
            </div>
            <p className="admin-help">Fixed once the album is created.</p>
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
              placeholder="arsfest-2027"
            />
            <span className="admin-help">Public URL: /gallery/&lt;slug&gt;.</span>
          </label>
        )}

        <label className="admin-label" htmlFor={`${idPrefix}-redirect`}>
          Redirect URL
          <Input
            id={`${idPrefix}-redirect`}
            type="url"
            maxLength={500}
            placeholder="https://example.org/album"
            value={value.redirectUrl}
            onChange={(event) => onChange({ redirectUrl: event.target.value })}
          />
          <span className="admin-help">Optional external link instead of this album page.</span>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="admin-label" htmlFor={`${idPrefix}-published-at`}>
            Publish date &amp; time (Helsinki)
          </label>
          <div className="flex items-center gap-2">
            <DateTimePicker
              variant="admin"
              id={`${idPrefix}-published-at`}
              mode="datetime"
              value={value.publishedAt}
              onChange={(publishedAt) => onChange({ publishedAt })}
              className="flex-1"
            />
            {value.publishedAt ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange({ publishedAt: "" })}
              >
                Clear
              </Button>
            ) : null}
          </div>
          <p className="admin-help">
            Controls the displayed album date and order. Leave empty to keep as draft.
          </p>
        </div>

        <fieldset className="rounded-xl border border-[var(--border)] p-4">
          <legend className="px-1 text-xs font-semibold text-stone-600">Visibility</legend>
          <div className="space-y-3">
            <div>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={value.membersOnly}
                  onChange={(event) => onChange({ membersOnly: event.target.checked })}
                />
                Members only
              </label>
              <p className="admin-help">Only signed-in members can open the album.</p>
            </div>
            <div>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={value.hideForGulis}
                  onChange={(event) => onChange({ hideForGulis: event.target.checked })}
                />
                Hide from freshmen
              </label>
              <p className="admin-help">Freshman members cannot open this album.</p>
            </div>
          </div>
        </fieldset>
      </div>

      {canUploadCover || value.coverPhotoKey ? (
        <fieldset className="rounded-xl border border-[var(--border)] p-4">
          <legend className="px-1 text-xs font-semibold text-stone-600">Album cover image</legend>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)] bg-stone-100 text-stone-400">
              {value.coverPreviewUrl && !previewFailed ? (
                <img
                  src={value.coverPreviewUrl}
                  alt="Album cover preview"
                  className="h-full w-full object-cover"
                  onError={() => setFailedPreviewUrl(value.coverPreviewUrl)}
                />
              ) : (
                <ImageOff className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              {value.coverPhotoKey ? (
                <p
                  className="truncate font-mono text-xs text-stone-600"
                  title={value.coverPhotoKey}
                >
                  {fileNameFromKey(value.coverPhotoKey)}
                </p>
              ) : (
                <p className="text-xs text-stone-500">
                  No cover uploaded. The first photo in the album will be used automatically.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {canUploadCover ? (
                  <label className="admin-secondary-button cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    {coverUploading ? "Uploading cover..." : "Upload cover"}
                    <input
                      type="file"
                      accept={COVER_ACCEPT}
                      className="sr-only"
                      disabled={coverUploading}
                      onChange={(event) => {
                        const file = event.target.files?.[0] ?? null;
                        event.target.value = "";
                        void handleCoverUpload(file);
                      }}
                    />
                  </label>
                ) : null}
                {canUploadCover && value.coverPhotoKey ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={coverUploading}
                    onClick={clearCover}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove cover
                  </Button>
                ) : null}
              </div>
              <p className="admin-help">
                Upload a standalone cover image (works even for redirect albums with no photos).
              </p>
              {coverError ? (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {coverError}
                </p>
              ) : null}
            </div>
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
