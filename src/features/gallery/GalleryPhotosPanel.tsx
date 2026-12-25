import { ImageOff, Images, Search, Upload } from "lucide-react";
import * as React from "react";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminNotice,
  AdminPagination,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { prepareGalleryImageUpload, runWithConcurrency } from "@/lib/image-processing";
import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";
import {
  addGalleryPhotoFn,
  deleteGalleryPhotoFn,
  listGalleryPhotosAdminPageFn,
  setGalleryAlbumCoverFn,
} from "./server-fns";

type PhotoPage = NonNullable<Awaited<ReturnType<typeof listGalleryPhotosAdminPageFn>>>;
type PhotoRecord = PhotoPage["items"][number];
type PanelNotice = { tone: "success" | "error"; message: string };

const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif";
const UPLOAD_CONCURRENCY = 3;

function fileName(storageKey: string): string {
  const parts = storageKey.split("/");
  return parts[parts.length - 1] ?? storageKey;
}

function PhotoThumbnail({
  photo,
  className,
}: {
  photo: Pick<PhotoRecord, "url" | "storageKey">;
  className: string;
}) {
  const [failed, setFailed] = React.useState(false);
  if (failed || !photo.url) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1 bg-stone-100 text-stone-400 ${className}`}
      >
        <ImageOff className="h-6 w-6" />
        <span className="max-w-full truncate px-2 text-[10px]">{fileName(photo.storageKey)}</span>
      </div>
    );
  }
  return (
    <img
      src={photo.url}
      alt={fileName(photo.storageKey)}
      loading="lazy"
      className={`object-cover ${className}`}
      onError={() => setFailed(true)}
    />
  );
}

export function GalleryPhotosPanel({
  albumId,
  albumSlug,
  albumYear,
  photoCount,
  canAddPhoto,
  canDeletePhoto,
  canChangeCover,
  onAlbumChanged,
  onNotice,
}: {
  albumId: string;
  albumSlug: string;
  albumYear: number;
  photoCount: number;
  canAddPhoto: boolean;
  canDeletePhoto: boolean;
  canChangeCover: boolean;
  onAlbumChanged: () => Promise<void>;
  onNotice: (notice: PanelNotice | null) => void;
}) {
  const [queryInput, setQueryInput] = React.useState("");
  const [appliedQuery, setAppliedQuery] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [refreshKey, setRefreshKey] = React.useState(0);
  const [data, setData] = React.useState<PhotoPage | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busyPhotoId, setBusyPhotoId] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState<{ completed: number; total: number } | null>(
    null,
  );

  React.useEffect(() => {
    let cancelled = false;
    const requestVersion = refreshKey;
    setLoading(true);
    setError(null);
    listGalleryPhotosAdminPageFn({
      data: {
        albumId,
        query: appliedQuery || undefined,
        page,
        pageSize: 24,
      },
    })
      .then((result) => {
        if (cancelled || requestVersion !== refreshKey) return;
        if (!result) {
          setData(null);
          setError("This album could not be found.");
          return;
        }
        setData(result);
        if (result.page !== page) setPage(result.page);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load photos.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [albumId, appliedQuery, page, refreshKey]);

  function refreshPhotos() {
    setRefreshKey((value) => value + 1);
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedQuery(queryInput.trim());
    setPage(1);
    refreshPhotos();
  }

  function clearSearch() {
    setQueryInput("");
    setAppliedQuery("");
    setPage(1);
  }

  async function upload(files: File[] | null) {
    if (!files || files.length === 0) return;
    setError(null);
    setUploading({ completed: 0, total: files.length });
    try {
      const results = await runWithConcurrency(files, UPLOAD_CONCURRENCY, async (file, index) => {
        try {
          const prepared = await prepareGalleryImageUpload(file);
          const photoUuid = crypto.randomUUID();
          const displayExt = sanitizeUploadExtension(prepared.displayFile.name, "jpg");
          const displayRelativeKey = `gallery/${albumYear}/${albumSlug}/${photoUuid}.${displayExt}`;
          const displayContentType = prepared.displayFile.type || "image/jpeg";
          const finalizedDisplay = await uploadFileToStorage({
            scope: "gallery",
            relativeKey: displayRelativeKey,
            contentType: displayContentType,
            file: prepared.displayFile,
            errors: {
              presign: "Could not prepare the photo upload.",
              put: "Could not upload the photo.",
              finalize: "Could not confirm the photo upload.",
            },
          });

          let thumbnailKey: string | null = null;
          if (prepared.thumbnailFile) {
            try {
              const finalizedThumb = await uploadFileToStorage({
                scope: "gallery",
                relativeKey: `gallery/${albumYear}/${albumSlug}/thumbs/${photoUuid}.jpg`,
                contentType: prepared.thumbnailFile.type || "image/jpeg",
                file: prepared.thumbnailFile,
                errors: {
                  presign: "Could not prepare the thumbnail upload.",
                  put: "Could not upload the thumbnail.",
                  finalize: "Could not confirm the thumbnail upload.",
                },
              });
              thumbnailKey = finalizedThumb.storageKey;
            } catch {
              // Display photo succeeded; continue without a separate thumbnail.
              thumbnailKey = null;
            }
          }

          await addGalleryPhotoFn({
            data: {
              albumId,
              storageKey: finalizedDisplay.storageKey,
              thumbnailKey,
              width: prepared.width ?? undefined,
              height: prepared.height ?? undefined,
              sortOrder: photoCount + index,
            },
          });
        } finally {
          setUploading((current) =>
            current ? { completed: current.completed + 1, total: current.total } : null,
          );
        }
      });

      const failedNames: string[] = [];
      let succeededCount = 0;
      for (const result of results) {
        if (result.status === "fulfilled") {
          succeededCount += 1;
        } else {
          failedNames.push(files[result.index]?.name ?? `Photo #${result.index + 1}`);
        }
      }

      if (succeededCount > 0) {
        if (appliedQuery) {
          setQueryInput("");
          setAppliedQuery("");
        }
        setPage(1);
        await onAlbumChanged();
        refreshPhotos();
      }

      if (failedNames.length > 0 && succeededCount > 0) {
        onNotice({
          tone: "success",
          message: `${succeededCount} of ${files.length} photos uploaded.`,
        });
        setError(
          `Skipped ${failedNames.length} ${failedNames.length === 1 ? "file" : "files"} that failed to upload: ${failedNames.join(", ")}`,
        );
      } else if (failedNames.length > 0) {
        setError(
          `Could not upload ${failedNames.length === 1 ? "the photo" : `${failedNames.length} photos`}: ${failedNames.join(", ")}`,
        );
      } else if (succeededCount > 0) {
        onNotice({
          tone: "success",
          message: `${succeededCount} ${succeededCount === 1 ? "photo" : "photos"} uploaded.`,
        });
      }
    } finally {
      setUploading(null);
    }
  }

  async function setCover(photo: PhotoRecord) {
    setBusyPhotoId(photo.id);
    setError(null);
    try {
      const result = await setGalleryAlbumCoverFn({ data: { albumId, photoId: photo.id } });
      if (!result.ok) {
        setError("Could not set the cover photo.");
        return;
      }
      await onAlbumChanged();
      refreshPhotos();
      onNotice({ tone: "success", message: "Cover photo updated." });
    } catch {
      setError("Could not set the cover photo.");
    } finally {
      setBusyPhotoId(null);
    }
  }

  async function removePhoto(photo: PhotoRecord) {
    setBusyPhotoId(photo.id);
    setError(null);
    try {
      const result = await deleteGalleryPhotoFn({ data: { albumId, photoId: photo.id } });
      if (!result.ok) {
        setError("Could not delete the photo.");
        return;
      }
      await onAlbumChanged();
      refreshPhotos();
      onNotice({ tone: "success", message: "Photo deleted." });
    } catch {
      setError("Could not delete the photo.");
    } finally {
      setBusyPhotoId(null);
    }
  }

  return (
    <section data-admin-tour="gallery-photos" className="admin-section overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
            <Images className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-stone-900">Photos ({photoCount})</h2>
            <p className="mt-0.5 text-xs text-stone-500">
              Upload photos, set the album cover, or remove photos.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-stone-300 bg-stone-50/60 px-4 py-3">
          <div>
            <p className="text-sm font-medium text-stone-800">Add photos</p>
            <p className="admin-help">
              JPG, PNG, WebP, GIF, or HEIC. You can upload several photos at once.
            </p>
          </div>
          {canAddPhoto ? (
            <label className="admin-primary-button cursor-pointer">
              <Upload className="h-4 w-4" />
              {uploading
                ? `Uploading ${uploading.completed} of ${uploading.total}...`
                : "Upload photos"}
              <input
                type="file"
                accept={PHOTO_ACCEPT}
                multiple
                className="sr-only"
                disabled={Boolean(uploading)}
                onChange={(event) => {
                  const files = event.target.files ? Array.from(event.target.files) : null;
                  event.target.value = "";
                  void upload(files);
                }}
              />
            </label>
          ) : (
            <span className="text-xs text-stone-500">You do not have upload permission.</span>
          )}
        </div>

        {error ? (
          <AdminNotice tone="error" onDismiss={() => setError(null)}>
            {error}
          </AdminNotice>
        ) : null}

        {photoCount > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={submitSearch}
              data-admin-search-form="true"
              className="flex min-w-0 flex-1 items-center gap-2"
            >
              <label className="sr-only" htmlFor="gallery-photo-search">
                Search photos
              </label>
              <div className="relative w-full max-w-sm">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
                <Input
                  id="gallery-photo-search"
                  value={queryInput}
                  onChange={(event) => setQueryInput(event.target.value)}
                  placeholder="Search by file name"
                  className="pl-8"
                />
              </div>
              <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0">
                Search
              </Button>
              {appliedQuery ? (
                <button
                  type="button"
                  className="h-9 rounded-lg px-2 text-xs font-semibold text-stone-500 underline underline-offset-2 hover:text-stone-900"
                  onClick={clearSearch}
                >
                  Clear search
                </button>
              ) : null}
            </form>
            <span className="ml-auto text-xs text-stone-500">
              {loading && !data
                ? "Loading photos..."
                : appliedQuery && data
                  ? `${data.totalCount} matching of ${photoCount} photos`
                  : `${photoCount} ${photoCount === 1 ? "photo" : "photos"}`}
            </span>
          </div>
        ) : null}

        {loading && !data ? (
          <p className="py-6 text-center text-sm text-stone-500">Loading photos...</p>
        ) : data?.items.length === 0 ? (
          <AdminEmptyState
            icon={<Images className="h-5 w-5" />}
            title={appliedQuery ? "No photos match this search" : "No photos yet"}
            description={
              appliedQuery
                ? "Try a different file name, or clear the search."
                : "Upload the first photos above so visitors can see this album."
            }
            action={
              appliedQuery ? (
                <Button type="button" size="sm" variant="outline" onClick={clearSearch}>
                  Clear search
                </Button>
              ) : null
            }
          />
        ) : data ? (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {data.items.map((photo) => (
                <article
                  key={photo.id}
                  className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)]"
                >
                  <div className="relative aspect-[4/3] bg-stone-100">
                    <PhotoThumbnail photo={photo} className="h-full w-full" />
                    {photo.isCover ? (
                      <span className="absolute top-2 left-2">
                        <AdminStatusBadge tone="warning">Cover</AdminStatusBadge>
                      </span>
                    ) : null}
                  </div>
                  <div className="space-y-2.5 p-3">
                    <div className="min-w-0">
                      <p
                        className="truncate font-mono text-xs font-medium text-stone-700"
                        title={photo.storageKey}
                      >
                        {fileName(photo.storageKey)}
                      </p>
                      {photo.width && photo.height ? (
                        <p className="mt-0.5 text-[11px] text-stone-400">
                          {photo.width} x {photo.height}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {canChangeCover && !photo.isCover ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyPhotoId === photo.id}
                          onClick={() => void setCover(photo)}
                        >
                          Set cover
                        </Button>
                      ) : null}
                      {canDeletePhoto ? (
                        <AdminDeleteAction
                          layout="inline"
                          label="Delete"
                          confirmLabel="Confirm"
                          prompt="Delete?"
                          disabled={busyPhotoId === photo.id}
                          onConfirm={() => removePhoto(photo)}
                        />
                      ) : null}
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <AdminPagination
              page={data.page}
              totalPages={data.totalPages}
              totalCount={data.totalCount}
              itemLabel="photos"
              embedded
              onPrevious={() => setPage((value) => Math.max(1, value - 1))}
              onNext={() => setPage((value) => Math.min(data.totalPages, value + 1))}
            />
          </>
        ) : null}
      </div>
    </section>
  );
}
