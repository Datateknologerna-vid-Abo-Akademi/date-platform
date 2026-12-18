import { Upload } from "lucide-react";
import * as React from "react";
import { toSafeLinkHref } from "@/components/home/PartnerCarousel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";

export type InstagramEmbedDraft = {
  embedUrl: string;
  imageUrl: string;
  caption: string;
};

export const MIN_INSTAGRAM_IMAGE_HEIGHT_PX = 300;

export function isInstagramImageHeightValid(heightPx: number): boolean {
  return Number.isFinite(heightPx) && heightPx >= MIN_INSTAGRAM_IMAGE_HEIGHT_PX;
}

function readUploadedImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not read image dimensions. Select a valid image file."));
    };
    img.src = objectUrl;
  });
}

async function uploadInstagramImage(file: File): Promise<{ storageKey: string; url: string }> {
  const ext = sanitizeUploadExtension(file.name, "jpg");
  const relativeKey = `instagram/post-${crypto.randomUUID()}.${ext}`;
  const finalized = await uploadFileToStorage({
    scope: "instagram",
    relativeKey,
    contentType: file.type || "image/jpeg",
    file,
    errors: {
      presign: "Could not prepare Instagram photo upload.",
      put: "Could not upload Instagram photo to storage.",
      finalize: "Could not finalize Instagram photo upload.",
    },
  });
  return {
    storageKey: finalized.storageKey,
    url: finalized.url ?? finalized.storageKey,
  };
}

export function InstagramEmbedFields({
  value,
  onChange,
  previewImageUrl,
  idPrefix = "instagram",
}: {
  value: InstagramEmbedDraft;
  onChange: (patch: Partial<InstagramEmbedDraft>) => void;
  previewImageUrl?: string;
  idPrefix?: string;
}) {
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const { height } = await readUploadedImageDimensions(file);
      if (!isInstagramImageHeightValid(height)) {
        setUploadError(
          `Image height must be at least ${MIN_INSTAGRAM_IMAGE_HEIGHT_PX} px (selected image is ${height} px tall).`,
        );
        return;
      }
      const result = await uploadInstagramImage(file);
      onChange({ imageUrl: result.storageKey });
      setUploadedPreviewUrl(result.url);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Could not upload the photo.");
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  const safePreview =
    toSafeLinkHref(uploadedPreviewUrl) ??
    toSafeLinkHref(previewImageUrl) ??
    toSafeLinkHref(value.imageUrl);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-url`}>
          Instagram post URL or shortcode
          <Input
            id={`${idPrefix}-url`}
            type="text"
            required
            maxLength={500}
            placeholder="https://www.instagram.com/p/..."
            value={value.embedUrl}
            onChange={(event) => onChange({ embedUrl: event.target.value })}
          />
          <span className="admin-help">
            Paste the public Instagram post URL (or shortcode) visitors open when clicking the
            photo.
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-caption`}>
          Caption (optional)
          <Input
            id={`${idPrefix}-caption`}
            maxLength={500}
            value={value.caption}
            onChange={(event) => onChange({ caption: event.target.value })}
          />
          <span className="admin-help">
            Optional alt text and label shown on the homepage and in admin.
          </span>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="admin-label" htmlFor={`${idPrefix}-image`}>
          Photo URL or storage key (optional)
          <Input
            id={`${idPrefix}-image`}
            type="text"
            maxLength={500}
            placeholder="instagram/post.jpg or https://..."
            value={value.imageUrl}
            onChange={(event) => {
              setUploadedPreviewUrl(null);
              onChange({ imageUrl: event.target.value });
            }}
          />
          <span className="admin-help">
            Upload a photo (minimum 300 px tall) for the homepage Instagram conveyor.
          </span>
        </label>
        <div className="flex items-center gap-2 pb-5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={handleFileChange}
          />
          <Button
            type="button"
            variant="outline"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="mr-1.5 h-4 w-4" />
            {uploading ? "Uploading..." : "Upload photo"}
          </Button>
        </div>
      </div>

      {uploadError ? <p className="text-xs font-medium text-red-600">{uploadError}</p> : null}

      {safePreview ? (
        <div className="rounded-lg border border-[var(--border)] bg-stone-50/70 p-3">
          <p className="mb-2 text-xs font-medium text-stone-500">Photo preview</p>
          <img
            src={safePreview}
            alt={value.caption || "Instagram post preview"}
            className="max-h-40 rounded-md object-contain"
          />
        </div>
      ) : null}
    </div>
  );
}
