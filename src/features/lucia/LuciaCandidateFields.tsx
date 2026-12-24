import { Upload } from "lucide-react";
import * as React from "react";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { uploadFileToStorage } from "@/lib/uploads";

export type LuciaCandidateDraft = {
  slug: string;
  title: string;
  content: string;
  imgUrl: string;
  pollUrl: string;
  published: boolean;
  publishedAt: string;
};

export function emptyLuciaCandidateDraft(): LuciaCandidateDraft {
  return {
    slug: "",
    title: "",
    content: "",
    imgUrl: "",
    pollUrl: "",
    published: true,
    publishedAt: "",
  };
}

async function uploadCandidatePhoto(file: File): Promise<string> {
  const extension = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() : "jpg";
  const relativeKey = `editor/lucia-${crypto.randomUUID()}.${extension ?? "jpg"}`;
  const finalized = await uploadFileToStorage({
    scope: "editor",
    relativeKey,
    contentType: file.type || "image/jpeg",
    file,
    errors: {
      presign: "Could not prepare portrait upload.",
      put: "Could not upload portrait to storage.",
      finalize: "Could not finalize portrait upload.",
    },
  });
  if (!finalized.url) throw new Error("Upload did not return a public URL.");
  return finalized.url;
}

export function LuciaCandidateFields({
  value,
  onChange,
  editorKey,
  idPrefix = "lucia",
}: {
  value: LuciaCandidateDraft;
  onChange: (patch: Partial<LuciaCandidateDraft>) => void;
  editorKey: string;
  idPrefix?: string;
}) {
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);

  async function handlePhotoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const url = await uploadCandidatePhoto(file);
      onChange({ imgUrl: url });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not upload photo.");
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-title`}>
          Candidate name / title
          <Input
            id={`${idPrefix}-title`}
            required
            maxLength={200}
            value={value.title}
            onChange={(event) => onChange({ title: event.target.value })}
          />
          <span className="admin-help">Shown on the public Lucia candidate page.</span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-slug`}>
          Slug
          <Input
            id={`${idPrefix}-slug`}
            required
            maxLength={100}
            placeholder="kandidat-1"
            value={value.slug}
            onChange={(event) => onChange({ slug: event.target.value })}
          />
          <span className="admin-help">
            Letters, digits, and hyphens only. Used in the page URL.
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-img`}>
          Portrait image URL
          <Input
            id={`${idPrefix}-img`}
            maxLength={500}
            placeholder="https://... or upload"
            value={value.imgUrl}
            onChange={(event) => onChange({ imgUrl: event.target.value })}
          />
        </label>
        <div className="flex flex-col justify-end">
          <label className="admin-secondary-button cursor-pointer justify-center">
            <Upload className="h-3.5 w-3.5" />
            {uploading ? "Uploading..." : "Upload portrait"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => void handlePhotoUpload(event)}
            />
          </label>
          {uploadError ? <span className="mt-1 text-xs text-red-600">{uploadError}</span> : null}
        </div>
        <label className="admin-label sm:col-span-2" htmlFor={`${idPrefix}-poll`}>
          Poll / voting URL (optional)
          <Input
            id={`${idPrefix}-poll`}
            maxLength={500}
            placeholder="https://..."
            value={value.pollUrl}
            onChange={(event) => onChange({ pollUrl: event.target.value })}
          />
        </label>
        <div className="sm:col-span-2">
          <CkeditorField
            key={editorKey}
            name={`${idPrefix}-content`}
            label="Presentation text"
            value={value.content}
            onChange={(content) => onChange({ content })}
            minHeight={180}
          />
        </div>
      </div>
      <fieldset className="space-y-4 rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">
          {translateAdminPhrase("Publishing")}
        </legend>
        <div className="flex flex-wrap items-end gap-3">
          <label className="admin-label min-w-[240px] flex-1" htmlFor={`${idPrefix}-published-at`}>
            {translateAdminPhrase("Publish date and time (Europe/Helsinki, optional)")}
            <DateTimePicker
              variant="admin"
              id={`${idPrefix}-published-at`}
              value={value.publishedAt}
              onChange={(publishedAt) =>
                onChange({
                  publishedAt,
                  ...(publishedAt.trim() ? { published: true } : {}),
                })
              }
            />
          </label>
          {value.publishedAt ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onChange({ publishedAt: "", published: false })}
            >
              {translateAdminPhrase("Clear")}
            </Button>
          ) : null}
        </div>
        {!value.publishedAt.trim() ? (
          <label className="flex items-start gap-2 text-sm text-stone-700">
            <input
              type="checkbox"
              checked={value.published}
              onChange={(event) => onChange({ published: event.target.checked })}
            />
            <span>
              Published immediately on `/lucia`
              <span className="admin-help block">
                Uncheck to save as draft, or pick a future Europe/Helsinki time above to schedule
                publishing.
              </span>
            </span>
          </label>
        ) : (
          <p className="admin-help">
            The candidate becomes visible on `/lucia` at the selected Europe/Helsinki time.
          </p>
        )}
      </fieldset>
    </div>
  );
}
