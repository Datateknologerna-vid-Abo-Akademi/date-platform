import { Upload } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { uploadFileToStorage } from "@/lib/uploads";

export type AdBannerDraft = {
  name: string;
  targetUrl: string;
  imageUrl: string;
  sortOrder: string;
  isActive: boolean;
};

export const EMPTY_AD_BANNER_DRAFT: AdBannerDraft = {
  name: "",
  targetUrl: "",
  imageUrl: "",
  sortOrder: "0",
  isActive: true,
};

async function uploadSponsorLogo(file: File): Promise<string> {
  const extension = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() : "png";
  const relativeKey = `editor/sponsor-${crypto.randomUUID()}.${extension ?? "png"}`;
  const finalized = await uploadFileToStorage({
    scope: "editor",
    relativeKey,
    contentType: file.type || "image/png",
    file,
    errors: {
      presign: translateAdminPhrase("Could not prepare logo upload."),
      put: translateAdminPhrase("Could not upload logo to storage."),
      finalize: translateAdminPhrase("Could not finalize logo upload."),
    },
  });
  if (!finalized.url) throw new Error(translateAdminPhrase("Upload did not return a public URL."));
  return finalized.url;
}

export function AdBannerFields({
  value,
  onChange,
  idPrefix = "banner",
}: {
  value: AdBannerDraft;
  onChange: (patch: Partial<AdBannerDraft>) => void;
  idPrefix?: string;
}) {
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);

  async function handleLogoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const url = await uploadSponsorLogo(file);
      onChange({ imageUrl: url });
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : translateAdminPhrase("Could not upload the logo."),
      );
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-name`}>
          {translateAdminPhrase("Sponsor name")}
          <Input
            id={`${idPrefix}-name`}
            required
            maxLength={160}
            value={value.name}
            onChange={(event) => onChange({ name: event.target.value })}
            placeholder={translateAdminPhrase("Partner name")}
          />
          <span className="admin-help">
            {translateAdminPhrase("Shown as the logo alternative text on the homepage.")}
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-target`}>
          {translateAdminPhrase("Target URL (optional)")}
          <Input
            id={`${idPrefix}-target`}
            type="url"
            maxLength={500}
            value={value.targetUrl}
            onChange={(event) => onChange({ targetUrl: event.target.value })}
            placeholder="https://sponsor.fi"
          />
          <span className="admin-help">
            {translateAdminPhrase("Optional. Visitors open this address when they click the logo.")}
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-order`}>
          {translateAdminPhrase("Sort order")}
          <Input
            id={`${idPrefix}-order`}
            type="number"
            min={0}
            max={10_000}
            required
            value={value.sortOrder}
            onChange={(event) => onChange({ sortOrder: event.target.value })}
          />
          <span className="admin-help">
            {translateAdminPhrase("Lower numbers appear first on the homepage.")}
          </span>
        </label>
        <div>
          <span className="admin-label">{translateAdminPhrase("Visibility")}</span>
          <label className="mt-2 flex items-start gap-2 text-sm text-stone-700">
            <input
              type="checkbox"
              checked={value.isActive}
              onChange={(event) => onChange({ isActive: event.target.checked })}
            />
            <span>
              {translateAdminPhrase("Active (visible on homepage)")}
              <span className="admin-help block">
                {translateAdminPhrase(
                  "Hidden banners stay in admin but are not shown on the public site.",
                )}
              </span>
            </span>
          </label>
        </div>
      </div>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">
          {translateAdminPhrase("Logo")}
        </legend>
        <p className="admin-help">
          {translateAdminPhrase("Upload a logo image or paste a public image URL.")}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {value.imageUrl ? (
            <img
              src={value.imageUrl}
              alt={value.name || translateAdminPhrase("Sponsor logo")}
              className="h-14 w-24 rounded-lg border border-[var(--border)] bg-white object-contain p-1"
            />
          ) : (
            <div className="flex h-14 w-24 items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-[10px] text-stone-400">
              {translateAdminPhrase("No logo")}
            </div>
          )}
          <label className="admin-secondary-button cursor-pointer">
            <Upload className="h-4 w-4" />
            {translateAdminPhrase(uploading ? "Uploading..." : "Upload logo")}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => void handleLogoUpload(event)}
            />
          </label>
          {value.imageUrl ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploading}
              onClick={() => onChange({ imageUrl: "" })}
            >
              {translateAdminPhrase("Remove logo")}
            </Button>
          ) : null}
        </div>
        <label className="admin-label mt-3" htmlFor={`${idPrefix}-image`}>
          {translateAdminPhrase("Logo image URL")}
          <Input
            id={`${idPrefix}-image`}
            maxLength={500}
            value={value.imageUrl}
            onChange={(event) => onChange({ imageUrl: event.target.value })}
            placeholder={translateAdminPhrase("https://... or upload above")}
          />
        </label>
        {uploadError ? (
          <p role="alert" className="mt-2 text-sm font-medium text-red-700">
            {translateAdminPhrase(uploadError)}
          </p>
        ) : null}
      </fieldset>
    </div>
  );
}
